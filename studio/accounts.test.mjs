// Two made-up accounts each get their own rows in every table. Then one tries to reach
// the other's rows. Staff-style lists are found by seeing whose access they explain.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { scanProject, scanMarkdown } from './scan.mjs';

const own = '(user_id = (select auth.uid()))';
const notes = `create table public.notes(id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id), body text);
  alter table public.notes enable row level security;`;
async function scan(sql, options) {
  const db = new PGlite();
  try {
    return await scanProject(db, sql, options);
  } finally {
    await db.close();
  }
}
const table = (r, name) => r.tables.find((t) => t.name === 'public.' + name);
const ids = (r, name) => table(r, name).findings.map((f) => f.id);

test('Owner-only rows stay apart', async () => {
  const r = await scan(notes + `create policy r on public.notes for select to authenticated using ${own};`);
  assert.deepEqual(ids(r, 'notes'), []);
  assert.deepEqual(r.accounts.tested, ['public.notes']);
});
test('A rule that passes for every row lets one account view another’s rows', async () => {
  const r = await scan(
    notes + `create policy r on public.notes for select to authenticated using (user_id is not null);`,
  );
  assert.deepEqual(ids(r, 'notes'), ['cross_account']);
  assert.match(table(r, 'notes').findings[0].text, /view/);
  assert.equal(table(r, 'notes').grade, 'Weak');
});
test('A hidden row can still be deleted by another account', async () => {
  const r = await scan(
    notes +
      `create policy r on public.notes for select to authenticated using ${own};
       create policy d on public.notes for delete to authenticated using (user_id is not null);`,
  );
  assert.deepEqual(ids(r, 'notes'), ['cross_account']);
  assert.match(table(r, 'notes').findings[0].text, /delete/);
  assert.doesNotMatch(table(r, 'notes').findings[0].text, /view/);
});
test('Rows owned through another table are tested too', async () => {
  const r = await scan(
    `create table public.customers(id uuid primary key default gen_random_uuid(), user_id uuid references auth.users(id));
     create table public.jobs(id uuid primary key default gen_random_uuid(), customer_id uuid not null references public.customers(id), title text);
     alter table public.customers enable row level security;
     alter table public.jobs enable row level security;
     create policy c on public.customers for select to authenticated using ${own};
     create policy j on public.jobs for select to authenticated using (customer_id is not null);`,
  );
  assert.deepEqual(ids(r, 'customers'), []);
  assert.deepEqual(ids(r, 'jobs'), ['cross_account']);
});
test('Signed-out visitors reaching account rows is reported', async () => {
  const r = await scan(notes + `create policy r on public.notes for select to anon using (user_id is not null);`);
  assert.deepEqual(ids(r, 'notes'), ['cross_account']);
  assert.match(table(r, 'notes').findings[0].text, /signed-out/i);
});
const staff = `create table public.staff(user_id uuid primary key references auth.users(id));
  alter table public.staff enable row level security;
  create policy s on public.staff for select to authenticated using ${own};
  create function public.is_staff() returns boolean language sql stable security definer set search_path = '' as $$
    select exists (select 1 from public.staff s where s.user_id = (select auth.uid())) $$;
  revoke all on function public.is_staff() from public, anon;
  grant execute on function public.is_staff() to authenticated;`;
const staffNotes =
  staff + notes + `create policy r on public.notes for select to authenticated using (${own} or (select public.is_staff()));`;
test('A staff list is found and asks for review', async () => {
  const r = await scan(staffNotes);
  assert.deepEqual(ids(r, 'notes'), []);
  assert.deepEqual(ids(r, 'staff'), ['wide_access']);
  assert.equal(table(r, 'staff').findings[0].level, 'medium');
  assert.match(table(r, 'staff').findings[0].text, /public\.notes/);
  assert.deepEqual(r.accounts.lists.map((l) => l.name), ['public.staff']);
});
test('A confirmed staff list becomes a note', async () => {
  const r = await scan(staffNotes, { staff: ['public.staff'] });
  assert.equal(table(r, 'staff').findings[0].level, 'info');
  assert.equal(table(r, 'staff').grade, 'No problems found');
});
test('A staff list that anyone can add themselves to is weak', async () => {
  const r = await scan(
    staffNotes + `create policy j on public.staff for insert to authenticated with check ${own};`,
    { staff: ['public.staff'] },
  );
  assert.ok(ids(r, 'staff').includes('self_join'));
  assert.equal(table(r, 'staff').grade, 'Weak');
});
test('Made-up rows satisfy common column rules', async () => {
  const r = await scan(
    `create type public.kind as enum ('roof', 'gutter');
     create table public.jobs(id bigint generated always as identity primary key,
       user_id uuid not null references auth.users(id), title varchar(3) not null,
       email text not null unique check (email = lower(email)),
       status text not null check (status in ('open', 'done')), kind public.kind not null,
       rating int not null check (rating between 3 and 5), due date not null, tags text[] not null, meta jsonb not null);
     alter table public.jobs enable row level security;
     create policy r on public.jobs for select to authenticated using ${own};`,
  );
  assert.deepEqual(r.accounts.skipped, []);
  assert.deepEqual(r.accounts.tested, ['public.jobs']);
});
test('A table that cannot be filled is skipped and named', async () => {
  const r = await scan(
    notes +
      `create policy r on public.notes for select to authenticated using ${own};
       create table public.codes(id uuid primary key default gen_random_uuid(), user_id uuid references auth.users(id),
         code text not null check (code ~ '^[A-Z]{3}-[0-9]{4}$'));
       alter table public.codes enable row level security;`,
  );
  assert.deepEqual(r.accounts.skipped.map((s) => s.table), ['public.codes']);
  assert.deepEqual(r.accounts.tested, ['public.notes']);
  assert.match(scanMarkdown(r), /public\.codes/);
});
test('The report explains the two-account test', async () => {
  const text = scanMarkdown(await scan(staffNotes));
  assert.match(text, /## Accounts kept apart/);
  assert.match(text, /public\.staff/);
});
