// 4.4: functions that skip row rules and need input. One made-up account calls each
// with the other account's IDs. A function that acts on them has not checked the caller.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { scanProject, scanMarkdown } from './scan.mjs';

async function scan(sql, options) {
  const db = new PGlite();
  try {
    return await scanProject(db, sql, options);
  } finally {
    await db.close();
  }
}
const own = '(user_id = (select auth.uid()))';
const base = `create table public.notes(id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id), body text);
  alter table public.notes enable row level security;
  create policy r on public.notes for select to authenticated using ${own};
  create table public.comments(id uuid primary key default gen_random_uuid(), note_id uuid not null references public.notes(id), body text);
  alter table public.comments enable row level security;`;
const fn = (head, body) =>
  `create function public.${head} language sql security definer set search_path = '' as $$ ${body} $$;
   revoke all on function public.${head.split(' returns')[0].replace(/\(.*/, '')} from public, anon;
   grant execute on function public.${head.split(' returns')[0].replace(/\(.*/, '')} to authenticated;`;
const found = (r, start) => r.functions.find((f) => f.name.startsWith('public.' + start))?.findings ?? [];
const acts = (r, start) => found(r, start).filter((f) => f.id === 'acts_on_other_account');

test('A function that edits whatever row it is handed', async () => {
  const r = await scan(base + fn('rename_note(p_note uuid, p_body text) returns void', 'update public.notes set body = p_body where id = p_note'));
  const [f] = acts(r, 'rename_note');
  assert.equal(f.level, 'high');
  assert.match(f.text, /changed another account’s row in public\.notes/);
  assert.ok(f.fix);
  assert.equal(r.ok, false);
});
test('The same function with an owner check is fine', async () => {
  const r = await scan(base + fn('rename_note(p_note uuid, p_body text) returns void', 'update public.notes set body = p_body where id = p_note and user_id = (select auth.uid())'));
  assert.deepEqual(acts(r, 'rename_note'), []);
  assert.deepEqual(r.accounts.calls.tried, ['public.rename_note(p_note uuid, p_body text)']);
});
test('A function that deletes whatever row it is handed', async () => {
  const r = await scan(base + fn('drop_note(note_id uuid) returns void', 'delete from public.notes where id = note_id'));
  assert.match(acts(r, 'drop_note')[0].text, /deleted another account’s row in public\.notes/);
});
test('A function that returns whatever row it is handed', async () => {
  const r = await scan(base + fn('get_note(p_id uuid) returns setof public.notes', 'select * from public.notes where id = p_id'));
  assert.match(acts(r, 'get_note')[0].text, /returned 1 row/);
  assert.equal(acts(r, 'get_note')[0].level, 'high');
});
test('A function that adds a row under another account asks for review', async () => {
  const r = await scan(base + fn('leave_comment(p_note uuid, p_text text) returns void', 'insert into public.comments (note_id, body) values (p_note, p_text)'));
  const [f] = acts(r, 'leave_comment');
  assert.equal(f.level, 'medium');
  assert.match(f.text, /added a row tied to another account in public\.comments/);
});
test('A function that refuses with an error is fine', async () => {
  const r = await scan(
    base +
      `create function public.touch_note(p_note uuid) returns void language plpgsql security definer set search_path = '' as $$
       begin
         if not exists (select 1 from public.notes n where n.id = p_note and n.user_id = (select auth.uid())) then raise exception 'not yours'; end if;
         update public.notes set body = 'seen' where id = p_note;
       end $$;
       revoke all on function public.touch_note(uuid) from public, anon; grant execute on function public.touch_note(uuid) to authenticated;`,
  );
  assert.deepEqual(acts(r, 'touch_note'), []);
});
test('The owner’s user ID as input is tried too', async () => {
  const r = await scan(base + fn('wipe_user(target uuid) returns void', 'delete from public.notes where user_id = target'));
  assert.match(acts(r, 'wipe_user')[0].text, /deleted/);
});
test('A function whose input cannot be made up is listed as not tried', async () => {
  const r = await scan(base + fn('by_address(p_ip inet) returns void', 'select 1'));
  assert.deepEqual(r.accounts.calls.skipped.map((s) => s.name), ['public.by_address(p_ip inet)']);
  assert.match(scanMarkdown(r), /by_address/);
});
