// Regression tests for 3.3. A write that names a row also needs permission to see it,
// so a test limited to filtered writes can call an over-broad write policy "blocked".
import test from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { evaluate } from './engine.mjs';

const own = '(user_id = (select auth.uid()))';
const plan = {
  version: 1,
  table: 'public.notes',
  id: 'id',
  owner: 'user_id',
  field: 'body',
  extra: {},
  expect: {
    guest: [false, false, false, false],
    owner: [true, true, true, true],
    member: [false, false, false, false],
    admin: [false, false, false, false],
  },
};
const table = `
  create table public.notes(id uuid primary key, user_id uuid not null references auth.users(id), body text not null);
  alter table public.notes enable row level security;
  grant select, insert, update, delete on public.notes to authenticated;
  create policy r on public.notes for select to authenticated using ${own};
  create policy i on public.notes for insert to authenticated with check ${own};
`;
const update = (using, check = using) =>
  `create policy u on public.notes for update to authenticated using ${using} with check ${check};`;
const remove = (using) =>
  `create policy d on public.notes for delete to authenticated using ${using};`;
async function run(setup) {
  const db = new PGlite();
  try {
    const rows = await evaluate(db, plan, setup);
    const problems = rows
      .filter((r) => r.status !== 'pass')
      .map((r) => r.key + ' ' + r.action + ' ' + r.status);
    return { rows, problems };
  } finally {
    await db.close();
  }
}

test('Owner-only rules still match all 16 expectations', async () => {
  assert.deepEqual((await run(table + update(own) + remove(own))).problems, []);
});
test('An update policy open to every signed-in user is reported', async () => {
  const { rows, problems } = await run(table + update('(true)') + remove(own));
  assert.deepEqual(problems, ['member Edit mismatch', 'admin Edit mismatch']);
  const edit = rows.find((r) => r.key === 'member' && r.action === 'Edit');
  assert.equal(edit.actual, true);
  assert.match(edit.detail, /without naming a row/);
  assert.doesNotMatch(edit.sql, /where/i);
});
test('A delete policy open to every signed-in user is reported', async () => {
  const { problems } = await run(table + update(own) + remove('(true)'));
  assert.deepEqual(problems, ['member Delete mismatch', 'admin Delete mismatch']);
});
test('Taking ownership of another person’s row is reported', async () => {
  const { rows, problems } = await run(table + update('(true)', own) + remove(own));
  assert.deepEqual(problems, ['member Edit mismatch', 'admin Edit mismatch']);
  assert.match(rows.find((r) => r.key === 'member' && r.action === 'Edit').detail, /ownership/);
});
test('Write access without any read access is reported', async () => {
  const setup = (table + update('(true)') + remove(own)).replace(
    'grant select, insert, update, delete',
    'grant insert, update, delete',
  );
  const { problems } = await run(setup);
  assert.ok(problems.includes('member Edit mismatch'));
});
test('A trigger that protects the owner column counts as a block', async () => {
  const guard = `
    create function public.keep_owner() returns trigger language plpgsql as $$
      begin if new.user_id <> old.user_id then raise exception 'Owner is fixed'; end if; return new; end $$;
    create trigger keep_owner before update on public.notes for each row execute function public.keep_owner();`;
  assert.deepEqual((await run(table + update('(true)', own) + remove(own) + guard)).problems, []);
});
