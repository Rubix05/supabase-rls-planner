// Level 1 project scan: every table in a project is checked for the common mistakes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { scanProject, scanMarkdown } from './scan.mjs';
import { evaluate } from './engine.mjs';

const own = '(user_id = (select auth.uid()))';
const make = (name) =>
  `create table public.${name}(id uuid primary key, user_id uuid references auth.users(id), body text);`;
async function scan(sql, options) {
  const db = new PGlite();
  try {
    return await scanProject(db, sql, options);
  } finally {
    await db.close();
  }
}
const ids = (report, name) =>
  report.tables.find((t) => t.name === 'public.' + name).findings.map((f) => f.id);
const table = (report, name) => report.tables.find((t) => t.name === 'public.' + name);

test('A table with row-level security off is weak', async () => {
  const r = await scan(make('notes'));
  assert.deepEqual(ids(r, 'notes'), ['rls_off']);
  assert.equal(table(r, 'notes').grade, 'Weak');
  assert.equal(r.summary.weak, 1);
});
test('Security off matters less when no app role has permission', async () => {
  const r = await scan(make('notes') + 'revoke all on public.notes from anon, authenticated;');
  assert.equal(table(r, 'notes').findings[0].level, 'medium');
  assert.equal(table(r, 'notes').grade, 'Review');
});
test('Security on with no rules is reported as locked, not weak', async () => {
  const r = await scan(make('notes') + 'alter table public.notes enable row level security;');
  assert.deepEqual(ids(r, 'notes'), ['no_rules']);
  assert.equal(table(r, 'notes').grade, 'No problems found');
});
test('Owner-only rules have no findings', async () => {
  const r = await scan(
    make('notes') +
      `alter table public.notes enable row level security;
       create policy r on public.notes for select to authenticated using ${own};
       create policy i on public.notes for insert to authenticated with check ${own};
       create policy u on public.notes for update to authenticated using ${own} with check ${own};
       create policy d on public.notes for delete to authenticated using ${own};`,
  );
  assert.deepEqual(ids(r, 'notes'), []);
  assert.equal(r.summary.clear, 1);
});
test('A rule that lets every visitor edit is weak', async () => {
  const r = await scan(
    make('notes') +
      `alter table public.notes enable row level security;
       create policy w on public.notes for update to anon using (true);`,
  );
  assert.deepEqual(ids(r, 'notes'), ['open_rule']);
  const f = table(r, 'notes').findings[0];
  assert.equal(f.level, 'high');
  assert.match(f.text, /signed-out/);
});
test('A rule that only checks "is signed in" counts as open', async () => {
  const r = await scan(
    make('notes') +
      `alter table public.notes enable row level security;
       create policy d on public.notes for delete to authenticated using (auth.uid() is not null);`,
  );
  assert.deepEqual(ids(r, 'notes'), ['open_rule']);
  assert.equal(table(r, 'notes').findings[0].level, 'high');
});
test('A read rule open to everyone asks for review', async () => {
  const r = await scan(
    make('notes') +
      `alter table public.notes enable row level security;
       create policy r on public.notes for select using (true);`,
  );
  assert.deepEqual(ids(r, 'notes'), ['open_rule']);
  assert.equal(table(r, 'notes').grade, 'Review');
});
test('A staff-only rule that uses a helper function is not called open', async () => {
  const r = await scan(
    `create table public.staff(user_id uuid primary key);
     alter table public.staff enable row level security;
     create function public.is_staff() returns boolean language sql stable security definer set search_path = '' as $$
       select exists (select 1 from public.staff s where s.user_id = (select auth.uid())) $$;` +
      make('notes') +
      `alter table public.notes enable row level security;
       create policy a on public.notes for all to authenticated using ((select public.is_staff())) with check ((select public.is_staff()));`,
  );
  assert.deepEqual(ids(r, 'notes'), []);
});
test('An edit rule that does not check the new values is weak', async () => {
  const r = await scan(
    make('notes') +
      `alter table public.notes enable row level security;
       create policy u on public.notes for update to authenticated using ${own} with check (true);`,
  );
  assert.deepEqual(ids(r, 'notes'), ['open_check']);
});
test('A rule without the matching permission is flagged', async () => {
  const r = await scan(
    make('notes') +
      `alter table public.notes enable row level security;
       revoke all on public.notes from anon, authenticated;
       grant select on public.notes to authenticated;
       create policy r on public.notes for select to authenticated using ${own};
       create policy u on public.notes for update to authenticated using ${own} with check ${own};`,
  );
  assert.deepEqual(ids(r, 'notes'), ['rule_without_permission']);
  assert.match(table(r, 'notes').findings[0].text, /edit/);
});
test('Permission on one column counts as permission', async () => {
  const r = await scan(
    make('notes') +
      `alter table public.notes enable row level security;
       revoke all on public.notes from anon, authenticated;
       grant update (body) on public.notes to authenticated;
       create policy u on public.notes for update to authenticated using ${own} with check ${own};`,
  );
  assert.deepEqual(ids(r, 'notes'), []);
});
test('Without Supabase defaults, tables start with no permissions', async () => {
  const r = await scan(make('notes'), { supabaseDefaults: false });
  assert.equal(table(r, 'notes').findings[0].level, 'medium');
});
test('Supabase-only SQL loads: storage, realtime and extensions', async () => {
  const r = await scan(
    `create extension if not exists "uuid-ossp" with schema extensions;` +
      make('notes') +
      `alter table public.notes enable row level security;
       insert into storage.buckets (id, name, public) values ('files', 'files', false);
       create policy f on storage.objects for select to authenticated using (bucket_id = 'files');
       alter publication supabase_realtime add table public.notes;`,
  );
  assert.equal(r.tables.length, 1);
  assert.equal(r.checked.storageRules, 1);
  assert.equal(r.notChecked.extensions, 1);
});
test('The report is plain text without SQL', async () => {
  const r = await scan(make('notes') + make('tasks') + 'alter table public.tasks enable row level security;');
  const text = scanMarkdown(r);
  assert.match(text, /2 tables/);
  assert.match(text, /public\.notes/);
  assert.match(text, /Weak/);
  assert.doesNotMatch(text, /create table/i);
});

// The 16-check runner says when a block came from a missing permission instead of a rule.
const plan = {
  version: 1,
  table: 'public.notes',
  id: 'id',
  owner: 'user_id',
  field: 'body',
  extra: {},
  expect: {
    guest: [true, false, false, false],
    owner: [true, true, true, true],
    member: [false, false, false, false],
    admin: [false, false, false, false],
  },
};
test('A block caused by a missing permission says so', async () => {
  const db = new PGlite();
  try {
    const rows = await evaluate(
      db,
      plan,
      `create table public.notes(id uuid primary key, user_id uuid not null references auth.users(id), body text not null);
       alter table public.notes enable row level security;
       grant select, insert, update, delete on public.notes to authenticated;
       create policy pub on public.notes for select to anon using (true);
       create policy r on public.notes for select to authenticated using ${own};
       create policy i on public.notes for insert to authenticated with check ${own};
       create policy u on public.notes for update to authenticated using ${own} with check ${own};
       create policy d on public.notes for delete to authenticated using ${own};`,
    );
    const read = rows.find((r) => r.key === 'guest' && r.action === 'Read');
    assert.equal(read.status, 'mismatch');
    assert.equal(read.grant, false);
    assert.match(read.message, /permission/);
    assert.match(read.message, /rule exists/);
    const member = rows.find((r) => r.key === 'member' && r.action === 'Read');
    assert.equal(member.grant, undefined);
  } finally {
    await db.close();
  }
});

// Level 2: functions, views, file storage, and rules that trust the wrong things.
const secured = (name) => make(name) + `alter table public.${name} enable row level security;`;
const fn = (r, start) => r.functions.find((f) => f.name.startsWith('public.' + start));
const fids = (r, start) => fn(r, start).findings.map((f) => f.id);
const definer = (name, extra = `set search_path = ''`) =>
  `create function public.${name}() returns int language sql security definer ${extra} as $$ select 1 $$;`;

test('A powerful function that visitors can run asks for review', async () => {
  const r = await scan(secured('notes') + definer('wipe'));
  assert.deepEqual(fids(r, 'wipe'), ['definer_anon']);
  assert.equal(fn(r, 'wipe').grade, 'Review');
});
test('A powerful function limited to signed-in people is only a note', async () => {
  const r = await scan(
    secured('notes') +
      definer('wipe') +
      `revoke all on function public.wipe() from public, anon;
       grant execute on function public.wipe() to authenticated;`,
  );
  assert.deepEqual(fids(r, 'wipe'), ['definer_signed_in']);
  assert.equal(fn(r, 'wipe').grade, 'No problems found');
});
test('A powerful function without a fixed search path asks for review', async () => {
  const r = await scan(
    secured('notes') + definer('wipe', '') + `revoke all on function public.wipe() from public, anon, authenticated;`,
  );
  assert.deepEqual(fids(r, 'wipe'), ['search_path']);
});
test('An ordinary function is not listed', async () => {
  const r = await scan(secured('notes') + `create function public.plain() returns int language sql as $$ select 1 $$;`);
  assert.equal(r.functions.length, 0);
  assert.equal(r.checked.functions, 1);
});
test('A view that skips the rules of a protected table is weak', async () => {
  const r = await scan(secured('notes') + `create view public.all_notes as select * from public.notes;`);
  const v = r.views.find((x) => x.name === 'public.all_notes');
  assert.deepEqual(v.findings.map((f) => f.id), ['view_skips_rules']);
  assert.equal(v.grade, 'Weak');
  assert.equal(r.ok, false);
});
test('A view that keeps the rules is fine', async () => {
  const r = await scan(
    secured('notes') + `create view public.all_notes with (security_invoker = true) as select * from public.notes;`,
  );
  assert.equal(r.views.length, 0);
  assert.equal(r.checked.views, 1);
});
const bucket = `insert into storage.buckets (id, name, public) values ('files', 'files', false);`;
const store = (r) => r.storage.find((b) => b.name === 'files');
test('A storage rule that only checks the bucket lets strangers at other people’s files', async () => {
  const r = await scan(
    secured('notes') +
      bucket +
      `create policy r on storage.objects for select to authenticated using (bucket_id = 'files');
       create policy d on storage.objects for delete to authenticated using (bucket_id = 'files');`,
  );
  assert.deepEqual(store(r).findings.map((f) => f.id), ['storage_open_write', 'storage_open_read']);
  assert.match(store(r).findings[0].text, /delete/);
  assert.equal(store(r).grade, 'Weak');
});
test('Storage rules that check the owner’s folder are fine', async () => {
  const mine = `(bucket_id = 'files' and (storage.foldername(name))[1] = (select auth.uid())::text)`;
  const r = await scan(
    secured('notes') +
      bucket +
      `create policy r on storage.objects for select to authenticated using ${mine};
       create policy i on storage.objects for insert to authenticated with check ${mine};
       create policy d on storage.objects for delete to authenticated using ${mine};`,
  );
  assert.deepEqual(store(r).findings, []);
});
test('A bucket named only in a rule is still tested', async () => {
  const r = await scan(
    secured('notes') + `create policy i on storage.objects for insert to anon with check (bucket_id = 'files');`,
  );
  assert.deepEqual(store(r).findings.map((f) => f.id), ['storage_open_write']);
  assert.match(store(r).findings[0].text, /signed-out/i);
});
test('A rule that trusts editable profile data is weak', async () => {
  const r = await scan(
    secured('notes') +
      `create policy a on public.notes for select to authenticated
         using ((auth.jwt() -> 'user_metadata' ->> 'role') = 'admin');`,
  );
  // Since 4.5 the claim is also tried with a made-up account, which adds proof.
  assert.deepEqual(ids(r, 'notes'), ['trusts_profile', 'profile_claim_works']);
  assert.equal(table(r, 'notes').grade, 'Weak');
});
test('An open table with sensitive-looking columns is called out', async () => {
  const r = await scan(`create table public.accounts(id uuid primary key, api_key text, name text);`);
  assert.deepEqual(ids(r, 'accounts'), ['rls_off', 'sensitive_open']);
  assert.match(table(r, 'accounts').findings[1].text, /api_key/);
});
test('A protected table with sensitive-looking columns is not called out', async () => {
  const r = await scan(
    `create table public.accounts(id uuid primary key, user_id uuid, api_key text);
     alter table public.accounts enable row level security;
     create policy r on public.accounts for select to authenticated using ${own};`,
  );
  assert.deepEqual(ids(r, 'accounts'), []);
});
const profiles = `create table public.profiles(id uuid primary key, user_id uuid, role text, bio text);
  alter table public.profiles enable row level security;
  create policy u on public.profiles for update to authenticated using ${own} with check ${own};`;
test('People who can edit their own row and its role column are flagged', async () => {
  const r = await scan(profiles);
  assert.deepEqual(ids(r, 'profiles'), ['self_promotion']);
  assert.match(table(r, 'profiles').findings[0].text, /role/);
  assert.equal(table(r, 'profiles').grade, 'Review');
});
test('Limiting edit permission to safe columns clears the flag', async () => {
  const r = await scan(
    profiles +
      `revoke all on public.profiles from anon, authenticated;
       grant select, update (bio) on public.profiles to authenticated;`,
  );
  assert.deepEqual(ids(r, 'profiles'), []);
});
test('The report lists functions, views and storage', async () => {
  const text = scanMarkdown(
    await scan(secured('notes') + definer('wipe') + bucket + `create view public.all_notes as select * from public.notes;`),
  );
  assert.match(text, /## Functions/);
  assert.match(text, /## Views/);
  assert.match(text, /## File storage/);
  assert.match(text, /public\.wipe\(\)/);
});
