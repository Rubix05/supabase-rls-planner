// Stress tests for 3.7. Each case is a mistake that an earlier version reported as
// "No problems found", or a false alarm it raised.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { scanProject } from './scan.mjs';

async function scan(sql, options) {
  const db = new PGlite();
  try {
    return await scanProject(db, sql, options);
  } finally {
    await db.close();
  }
}
const table = (r, name) => r.tables.find((t) => t.name === name);
const ids = (r, name) => table(r, name).findings.map((f) => f.id);
const texts = (r, name) => table(r, name).findings.map((f) => f.text).join(' ');
const notes = `create table public.notes(id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id), body text);
  alter table public.notes enable row level security;
  create policy r on public.notes for select to authenticated using (user_id = (select auth.uid()));`;
const orders = `create table public.orders(id uuid primary key default gen_random_uuid(), email text, total int);
  alter table public.orders enable row level security;`;

test('A table with no user column and a rule that passes for every row', async () => {
  const r = await scan(orders + `create policy r on public.orders for select to authenticated using (id is not null);`);
  assert.deepEqual(ids(r, 'public.orders'), ['open_table']);
  assert.equal(table(r, 'public.orders').grade, 'Review');
  assert.match(texts(r, 'public.orders'), /Any signed-in person can view/);
});
test('The same table with an open delete rule is weak', async () => {
  const r = await scan(orders + `create policy d on public.orders for delete to anon using (total is not null or total is null);`);
  assert.deepEqual(ids(r, 'public.orders'), ['open_table']);
  assert.equal(table(r, 'public.orders').grade, 'Weak');
  assert.match(texts(r, 'public.orders'), /Signed-out visitors can delete/);
});
test('An add-only rule for visitors, like a contact form, asks for review', async () => {
  const r = await scan(orders + `create policy i on public.orders for insert to anon with check (true);`);
  assert.deepEqual(ids(r, 'public.orders'), ['open_rule']);
  assert.equal(table(r, 'public.orders').grade, 'Review');
});
test('An owner column with an unusual name is recognised from the rules', async () => {
  const r = await scan(
    `create table public.docs(id uuid primary key default gen_random_uuid(), holder uuid not null, body text);
     alter table public.docs enable row level security;
     create policy r on public.docs for select to authenticated using (holder = auth.uid());
     create policy d on public.docs for delete to authenticated using (holder is not null);`,
  );
  assert.equal(r.accounts.ownVisible, 1);
  assert.deepEqual(ids(r, 'public.docs'), ['cross_account']);
  assert.match(texts(r, 'public.docs'), /delete/);
});
test('Rows tied to an account by email are tested', async () => {
  const r = await scan(
    `create table public.invites(id uuid primary key default gen_random_uuid(), email text not null, note text);
     alter table public.invites enable row level security;
     create policy r on public.invites for select to authenticated using (email = auth.email());
     create policy u on public.invites for update to authenticated using (email is not null);`,
  );
  assert.equal(r.accounts.ownVisible, 1);
  assert.deepEqual(ids(r, 'public.invites'), ['cross_account']);
  assert.match(texts(r, 'public.invites'), /edit/);
});
test('Rows tied to accounts by a list of members are tested', async () => {
  const r = await scan(
    `create table public.rooms(id uuid primary key default gen_random_uuid(), member_ids uuid[] not null, topic text);
     alter table public.rooms enable row level security;
     create policy r on public.rooms for select to authenticated using (auth.uid() = any (member_ids));`,
  );
  assert.equal(r.accounts.ownVisible, 1);
  assert.deepEqual(ids(r, 'public.rooms'), []);
});
test('Creating a row inside another account is caught', async () => {
  const r = await scan(notes + `create policy i on public.notes for insert to authenticated with check (user_id is not null);`);
  assert.deepEqual(ids(r, 'public.notes'), ['cross_account']);
  assert.match(texts(r, 'public.notes'), /create/);
});
test('Creating rows in your own account is fine', async () => {
  const r = await scan(notes + `create policy i on public.notes for insert to authenticated with check (user_id = auth.uid());`);
  assert.deepEqual(ids(r, 'public.notes'), []);
});
test('A view stacked on a hidden view still skips the rules', async () => {
  const r = await scan(
    notes +
      `create view public.inner_notes as select * from public.notes;
       revoke all on public.inner_notes from anon, authenticated;
       create view public.outer_notes as select * from public.inner_notes;`,
  );
  assert.deepEqual(r.views.map((v) => v.name), ['public.outer_notes']);
  assert.equal(r.views[0].grade, 'Weak');
});
test('A view over the sign-in user list is weak', async () => {
  const r = await scan(notes + `create view public.people as select id, email from auth.users;`);
  assert.deepEqual(r.views.map((v) => v.findings[0].id), ['view_skips_rules']);
});
test('A storage rule that names no bucket is still tested', async () => {
  const r = await scan(notes + `create policy d on storage.objects for delete to authenticated using (name is not null);`);
  assert.equal(r.storage.length, 1);
  assert.deepEqual(r.storage[0].findings.map((f) => f.id), ['storage_open_write']);
});
test('A public bucket asks for review', async () => {
  const r = await scan(notes + `insert into storage.buckets (id, name, public) values ('pics', 'pics', true);`);
  assert.equal(r.storage[0].grade, 'Review');
});
const allNotes = `create function public.all_notes() returns setof public.notes language sql security definer set search_path = '' as $$ select * from public.notes $$;`;
test('A function that hands every row to any signed-in person', async () => {
  const r = await scan(notes + allNotes + `revoke all on function public.all_notes() from public, anon; grant execute on function public.all_notes() to authenticated;`);
  const f = r.functions.find((x) => x.name === 'public.all_notes()');
  assert.ok(f.findings.some((x) => x.id === 'returns_rows'));
  assert.equal(f.grade, 'Weak');
});
test('A function that filters by caller returns nothing to a stranger', async () => {
  const r = await scan(
    notes +
      `create function public.my_notes() returns setof public.notes language sql security definer set search_path = '' as $$
         select * from public.notes where user_id = (select auth.uid()) $$;
       revoke all on function public.my_notes() from public, anon; grant execute on function public.my_notes() to authenticated;`,
  );
  const f = r.functions.find((x) => x.name === 'public.my_notes()');
  assert.deepEqual(f.findings.map((x) => x.id), ['definer_signed_in']);
});
test('Table permission without schema access is not counted as exposed', async () => {
  const r = await scan(
    `create schema private;
     create table private.keys(id uuid primary key, api_key text);
     grant select on private.keys to anon, authenticated;`,
  );
  assert.equal(table(r, 'private.keys').findings[0].level, 'medium');
});
test('A powerful procedure is listed like a function', async () => {
  const r = await scan(notes + `create procedure public.purge() language sql security definer as $$ delete from public.notes $$;`);
  assert.ok(r.functions.some((f) => f.name === 'public.purge()'));
});
test('Sensitive columns are named when the open access is found by trying it', async () => {
  const r = await scan(
    `create table public.accounts(id uuid primary key default gen_random_uuid(), api_key text);
     alter table public.accounts enable row level security;
     create policy r on public.accounts for select to authenticated using (id is not null);`,
  );
  assert.deepEqual(ids(r, 'public.accounts'), ['open_table', 'sensitive_open']);
  assert.equal(table(r, 'public.accounts').grade, 'Weak');
});

// Second round.
test('Taking over another account’s hidden row is caught', async () => {
  const r = await scan(
    notes + `create policy u on public.notes for update to authenticated using (user_id is not null) with check (user_id = auth.uid());`,
  );
  assert.deepEqual(ids(r, 'public.notes'), ['cross_account']);
  assert.match(texts(r, 'public.notes'), /take over/);
});
test('Moving your own row into another account is caught', async () => {
  const r = await scan(
    notes + `create policy u on public.notes for update to authenticated using (user_id = auth.uid()) with check (user_id is not null);`,
  );
  assert.deepEqual(ids(r, 'public.notes'), ['cross_account']);
  assert.match(texts(r, 'public.notes'), /create/);
});
test('Owner-only edit rules pass both of those', async () => {
  const r = await scan(
    notes + `create policy u on public.notes for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());`,
  );
  assert.deepEqual(ids(r, 'public.notes'), []);
});
test('Common Supabase extras load without a live project', async () => {
  const r = await scan(
    `create extension if not exists "uuid-ossp" with schema extensions;
     create extension if not exists moddatetime schema extensions;
     create table public.items(id uuid primary key default uuid_generate_v4(), owner uuid references auth.users(id) on delete cascade,
       label extensions.citext, updated_at timestamptz default now());
     alter table public.items enable row level security;
     create policy own on public.items for select to authenticated using (owner = auth.uid());
     create trigger touch before update on public.items for each row execute function extensions.moddatetime(updated_at);
     grant all on table public.items to postgres, service_role, supabase_auth_admin, authenticator;
     create function public.on_signup() returns trigger language plpgsql security definer set search_path = '' as $$
       begin insert into public.items (owner, label) values (new.id, new.raw_user_meta_data ->> 'name'); return new; end $$;
     create trigger on_signup after insert on auth.users for each row execute function public.on_signup();
     select cron.schedule('nightly', '0 3 * * *', $$ delete from public.items $$);`,
  );
  assert.deepEqual(r.tables.map((t) => t.name), ['public.items']);
  assert.deepEqual(ids(r, 'public.items'), []);
  assert.equal(r.accounts.ownVisible, 1);
});
