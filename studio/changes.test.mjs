// 4.3: what changed between two versions of a whole project.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { scanProject } from './scan.mjs';
import { compareScans, changesMarkdown } from './changes.mjs';

async function scan(sql) {
  const db = new PGlite();
  try {
    return await scanProject(db, sql);
  } finally {
    await db.close();
  }
}
const own = '(user_id = (select auth.uid()))';
const base = `create table public.notes(id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id), body text);
  alter table public.notes enable row level security;
  create policy "read own" on public.notes for select to authenticated using ${own};
  create table public.tags(id uuid primary key default gen_random_uuid(), label text);
  alter table public.tags enable row level security;`;
const changed = base + `
  create policy "tidy" on public.notes for delete to authenticated using (user_id is not null);
  alter table public.tags disable row level security;
  create table public.extra(id uuid primary key default gen_random_uuid(), user_id uuid references auth.users(id));
  alter table public.extra enable row level security;
  revoke delete on public.notes from anon;`;

test('Two identical versions show no change', async () => {
  const c = compareScans(await scan(base), await scan(base));
  assert.equal(c.summary.newWeak + c.summary.newReview + c.summary.fixed + c.summary.access, 0);
  assert.match(changesMarkdown(c), /No change in who can reach what/);
});
test('New problems, access changes and added tables are listed', async () => {
  const c = compareScans(await scan(base), await scan(changed));
  assert.deepEqual(c.added, ['public.extra']);
  assert.deepEqual(c.problems.map((p) => p.on + ':' + p.id + ':' + p.level), ['public.notes:cross_account:high', 'public.tags:rls_off:high']);
  assert.equal(c.ok, false);
  const text = changesMarkdown(c);
  assert.match(text, /## New problems/);
  assert.match(text, /public\.notes: rule "tidy" was added \(delete\)/);
  assert.match(text, /public\.tags: row-level security was turned off/);
  assert.match(text, /public\.notes: signed-out visitors lost permission to delete/);
  assert.match(text, /public\.notes: another signed-in person can now delete rows that belong to someone else/);
});
test('Going the other way lists the same items as fixed', async () => {
  const c = compareScans(await scan(changed), await scan(base));
  assert.deepEqual(c.removed, ['public.extra']);
  assert.deepEqual(c.fixed.map((p) => p.on + ':' + p.id), ['public.notes:cross_account', 'public.tags:rls_off']);
  assert.equal(c.ok, true);
  assert.match(changesMarkdown(c), /## Fixed/);
});
