// 4.5: access granted by a sign-in claim instead of a table. The planner reads which
// claims the rules look for, gives one made-up account that claim, and sees what opens up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { scanProject, scanMarkdown } from './scan.mjs';

async function scan(sql) {
  const db = new PGlite();
  try {
    return await scanProject(db, sql);
  } finally {
    await db.close();
  }
}
const notes = (rule) => `create table public.notes(id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id), body text);
  alter table public.notes enable row level security;
  create policy r on public.notes for select to authenticated using (user_id = (select auth.uid()) or ${rule});`;
const ids = (r) => r.tables[0].findings.map((f) => f.id);

test('An admin claim in server-only data is mapped and reported as a note', async () => {
  const r = await scan(notes(`(auth.jwt() -> 'app_metadata' ->> 'role') = 'admin'`));
  assert.deepEqual(ids(r), []);
  assert.deepEqual(r.accounts.claims.map((c) => c.claim), ['app_metadata.role = admin']);
  assert.deepEqual(r.accounts.claims[0].reach, [{ table: 'public.notes', acts: ['view'] }]);
  assert.match(scanMarkdown(r), /app_metadata\.role = admin/);
  assert.equal(r.ok, true);
});
test('The same claim in data people can edit is weak, with proof', async () => {
  const r = await scan(notes(`(auth.jwt() -> 'user_metadata' ->> 'role') = 'admin'`));
  assert.deepEqual(ids(r), ['trusts_profile', 'profile_claim_works']);
  assert.match(r.tables[0].findings[1].text, /view/);
  assert.equal(r.ok, false);
});
test('A yes-or-no claim is found', async () => {
  const r = await scan(notes(`((auth.jwt() -> 'app_metadata' ->> 'is_admin')::boolean)`));
  assert.deepEqual(r.accounts.claims.map((c) => c.claim), ['app_metadata.is_admin = true']);
});
test('A claim read inside a helper function is found', async () => {
  const r = await scan(
    `create function public.is_admin() returns boolean language sql stable as $$ select coalesce((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin', false) $$;` +
      notes(`(select public.is_admin())`),
  );
  assert.deepEqual(r.accounts.claims.map((c) => c.claim), ['app_metadata.role = admin']);
});
test('A custom top-level claim is found', async () => {
  const r = await scan(notes(`(auth.jwt() ->> 'user_role') = 'manager'`));
  assert.deepEqual(r.accounts.claims.map((c) => c.claim), ['user_role = manager']);
});
test('Rules with no claims report none, and the database role claim is ignored', async () => {
  const r = await scan(notes(`(auth.jwt() ->> 'role') = 'service_role'`));
  assert.deepEqual(r.accounts.claims, []);
});
