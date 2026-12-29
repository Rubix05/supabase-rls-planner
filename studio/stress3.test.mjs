// Third stress round (4.6): cases that 4.1 to 4.5 got wrong or missed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { scanProject } from './scan.mjs';
import { compareScans, changesMarkdown } from './changes.mjs';

async function scan(sql, options) {
  const db = new PGlite();
  try {
    return await scanProject(db, sql, options);
  } finally {
    await db.close();
  }
}
const own = '(user_id = (select auth.uid()))';
const notes = `create table public.notes(id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id), role text, body text);
  alter table public.notes enable row level security;
  create policy r on public.notes for select to authenticated using ${own};`;
const fn = (head, body, lang = 'sql') =>
  `create function public.${head} language ${lang} security definer set search_path = '' as $$ ${body} $$;
   revoke all on function public.${head.split(' returns')[0].replace(/\(.*/, '')} from public, anon;
   grant execute on function public.${head.split(' returns')[0].replace(/\(.*/, '')} to authenticated;`;
const acts = (r, start) => (r.functions.find((f) => f.name.startsWith('public.' + start))?.findings ?? []).filter((f) => f.id === 'acts_on_other_account');
const tableIds = (r, name = 'public.notes') => r.tables.find((t) => t.name === name).findings.map((f) => f.id);

test('The self-promotion fix also covers permission given column by column', async () => {
  const sql = notes + `create policy u on public.notes for update to authenticated using ${own} with check ${own};
    revoke all on public.notes from anon, authenticated; grant select, update (role, body) on public.notes to authenticated;`;
  const before = await scan(sql);
  const f = before.tables[0].findings.find((x) => x.id === 'self_promotion');
  assert.ok(f);
  assert.ok(!tableIds(await scan(sql + '\n' + f.fix)).includes('self_promotion'));
});
test('A function handed a list of IDs', async () => {
  const r = await scan(notes + fn('drop_notes(p_ids uuid[]) returns void', 'delete from public.notes where id = any (p_ids)'));
  assert.match(acts(r, 'drop_notes')[0].text, /deleted/);
});
test('A function handed an ID as text', async () => {
  const r = await scan(notes + fn('rename_note(note_id text, new_body text) returns void', 'update public.notes set body = new_body where id = note_id::uuid'));
  assert.match(acts(r, 'rename_note')[0].text, /changed/);
});
test('A function that returns one value about another account', async () => {
  const r = await scan(notes + fn('note_owner(p_note uuid) returns text', 'select user_id::text from public.notes where id = p_note'));
  const [f] = acts(r, 'note_owner');
  assert.equal(f.level, 'medium');
  assert.match(f.text, /returned a value that depends on another account’s data/);
});
test('A function whose answer is the same for any ID is not flagged', async () => {
  const r = await scan(notes + fn('greeting(p_note uuid) returns text', `select 'hello'::text`));
  assert.deepEqual(acts(r, 'greeting'), []);
});
const claimNotes = (rule) => `create table public.notes(id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id), body text);
  alter table public.notes enable row level security;
  create policy r on public.notes for select to authenticated using (user_id = (select auth.uid()) or ${rule});`;
test('A claim kept as a list of roles is found', async () => {
  const r = await scan(claimNotes(`(auth.jwt() -> 'app_metadata' -> 'roles') ? 'admin'`));
  assert.deepEqual(r.accounts.claims.map((c) => c.claim), ['app_metadata.roles contains admin']);
});
test('A claim read by path is found', async () => {
  const r = await scan(claimNotes(`(auth.jwt() #>> '{app_metadata,role}') = 'admin'`));
  assert.deepEqual(r.accounts.claims.map((c) => c.claim), ['app_metadata.role = admin']);
});
test('A second open rule on the same table counts as a new problem', async () => {
  const one = notes + `create policy a on public.notes for delete to authenticated using (true);`;
  const c = compareScans(await scan(one), await scan(one + `create policy b on public.notes for update to authenticated using (true);`));
  assert.deepEqual(c.problems.map((p) => p.id), ['open_rule']);
});
test('A rule that keeps its name but changes what it allows is reported', async () => {
  const c = compareScans(await scan(notes), await scan(notes.replace(`using ${own}`, `using (${own} or body is null)`)));
  assert.match(changesMarkdown(c), /public\.notes: rule "r" was changed/);
});
test('The scorecard still covers other areas when the database files cannot be loaded', () => {
  const dir = mkdtempSync(join(tmpdir(), 'planner-card-'));
  try {
    mkdirSync(join(dir, 'supabase', 'migrations'), { recursive: true });
    writeFileSync(join(dir, 'supabase', 'migrations', '001.sql'), 'create table public.t (id uuid, shape nonexistent_type);\n');
    writeFileSync(join(dir, 'supabase', 'config.toml'), '[auth]\nminimum_password_length = 6\n');
    const run = spawnSync(process.execPath, [fileURLToPath(new URL('./all-cli.mjs', import.meta.url)), dir, '--no-history'], { encoding: 'utf8', timeout: 120000 });
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /\| Database: tables and rules \| Not checked \|/);
    assert.match(run.stdout, /could not be loaded/);
    assert.match(run.stdout, /\| Sign-in settings \| Review \|/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
