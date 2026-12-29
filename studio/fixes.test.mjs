// 4.1: findings carry a fix that can be pasted. Where the fix is exact SQL, the test
// applies it and checks that the finding really goes away.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { scanProject, scanMarkdown } from './scan.mjs';
import { checkFiles, appMarkdown } from './appcheck.mjs';

async function scan(sql, options) {
  const db = new PGlite();
  try {
    return await scanProject(db, sql, options);
  } finally {
    await db.close();
  }
}
const everything = (r) => [...r.tables, ...r.functions, ...r.views, ...r.storage].flatMap((x) => x.findings.map((f) => ({ ...f, on: x.name })));
const own = '(user_id = (select auth.uid()))';
const notes = `create table public.notes(id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id), role text, body text);`;
const secured = notes + `alter table public.notes enable row level security; create policy r on public.notes for select to authenticated using ${own};`;

// Scan, apply the fix for one kind of finding, scan again.
async function fixes(sql, id) {
  const before = everything(await scan(sql)).filter((f) => f.id === id);
  assert.ok(before.length, 'expected a ' + id + ' finding first');
  assert.ok(before.every((f) => typeof f.fix === 'string' && f.fix.trim()), id + ' needs a fix');
  const after = everything(await scan(sql + '\n' + before.map((f) => f.fix).join('\n')));
  return after.filter((f) => f.id === id).length;
}

test('Turning row-level security on', async () => assert.equal(await fixes(notes, 'rls_off'), 0));
test('Adding the missing check to an edit rule', async () =>
  assert.equal(await fixes(secured + `create policy u on public.notes for update to authenticated using ${own} with check (true);`, 'open_check'), 0));
test('Granting the permission a rule needs', async () =>
  assert.equal(
    await fixes(secured + `revoke all on public.notes from anon, authenticated; grant select on public.notes to authenticated;
      create policy d on public.notes for delete to authenticated using ${own};`, 'rule_without_permission'),
    0,
  ));
test('Limiting edits to safe columns', async () =>
  assert.equal(await fixes(secured + `create policy u on public.notes for update to authenticated using ${own} with check ${own};`, 'self_promotion'), 0));
const wipe = (extra) => `create function public.wipe(n int default 1) returns int language sql security definer ${extra} as $$ select 1 $$;`;
test('Taking a powerful function away from visitors', async () => assert.equal(await fixes(secured + wipe(`set search_path = ''`), 'definer_anon'), 0));
test('Pinning a function’s search path', async () => assert.equal(await fixes(secured + wipe(''), 'search_path'), 0));
test('Making a view keep the row rules', async () =>
  assert.equal(await fixes(secured + `create view public.all_notes as select * from public.notes;`, 'view_skips_rules'), 0));
test('Closing a saved view', async () =>
  assert.equal(await fixes(secured + `create materialized view public.note_count as select count(*) from public.notes;`, 'materialized_view'), 0));
test('An open rule comes with a replacement to review, naming the rule', async () => {
  const f = everything(await scan(secured + `create policy d on public.notes for delete to authenticated using (true);`)).find((x) => x.id === 'open_rule');
  assert.match(f.fix, /drop policy "d" on public\.notes/);
  assert.match(f.fix, /user_id/);
});
test('A cross-account finding names the rules to look at', async () => {
  const f = everything(await scan(secured + `create policy "tidy up" on public.notes for delete to authenticated using (user_id is not null);`)).find((x) => x.id === 'cross_account');
  assert.match(f.fix, /tidy up/);
});
test('The report shows each fix in a block', async () => {
  const text = scanMarkdown(await scan(notes));
  assert.match(text, /Fix:\n\n  ```sql\n  alter table public\.notes enable row level security;/);
});
test('App file findings carry fixes too', () => {
  const key = 'sk_' + 'live_' + 'a1B2c3D4e5F6g7H8i9J0k1L2';
  const r = checkFiles([
    { path: '.env', text: `STRIPE_SECRET_KEY=${key}\n` },
    { path: 'supabase/config.toml', text: '[auth]\nminimum_password_length = 6\n[auth.email]\nenable_confirmations = false\n' },
    { path: '_headers', text: '/*\n  Cache-Control: no-store\n' },
  ]);
  assert.match(r.secrets[0].fix, /\.gitignore/);
  assert.match(r.settings.find((s) => s.id === 'short_password').fix, /minimum_password_length = 8/);
  assert.match(r.settings.find((s) => s.id === 'no_email_confirmation').fix, /enable_confirmations = true/);
  assert.match(r.headers.findings.find((s) => s.id === 'no_frame_guard').fix, /X-Frame-Options: DENY/);
  assert.match(appMarkdown(r), /Fix:/);
  assert.ok(!appMarkdown(r).includes(key));
});
