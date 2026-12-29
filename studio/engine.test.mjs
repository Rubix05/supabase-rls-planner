import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { evaluate, buildCases } from './engine.mjs';
import { pack, unpack, compare, snapshot } from './project.mjs';

const load = async (name) => readFile(new URL('../examples/' + name, import.meta.url), 'utf8');
const notes = JSON.parse(await load('notes.json')),
  sql = await load('notes.sql');
const tasks = JSON.parse(await load('tasks.json'));
async function execute(plan, setup) {
  const db = new PGlite();
  try {
    return await evaluate(db, plan, setup);
  } finally {
    await db.close();
  }
}
test('Builds one independent expectation per role and operation', () => {
  const cases = buildCases(notes).items;
  assert.equal(cases.length, 16);
  assert.equal(new Set(cases.map((r) => r.actor + r.action)).size, 16);
  assert.equal(cases.filter((r) => r.expected).length, 5);
});
test('Requires simple distinct column names and complete boolean rows', () => {
  for (const change of [
    { id: 'body' },
    { owner: 'wrong column' },
    { table: 'notes' },
    { expect: { ...notes.expect, guest: [false] } },
    { extra: { id: 42 } },
  ]) {
    assert.throws(() => buildCases({ ...notes, ...change }));
  }
});
test('Private notes match the database, including explicit denials and filtered writes', async () => {
  const results = await execute(notes, sql);
  assert.ok(results.every((r) => r.status === 'pass'));
  assert.ok(results.some((r) => r.detail === '0 rows changed'));
  assert.ok(results.some((r) => r.detail === 'Permission denied (42501)'));
  const previous = snapshot(notes, results);
  const roundTrip = unpack(pack(notes, sql, previous));
  assert.deepEqual(roundTrip, { format: 'policy-studio-1', plan: notes, sql, previous });
  assert.deepEqual(compare(notes, results, roundTrip.previous), []);
  assert.equal(compare(tasks, results, previous), null);
  const modified = structuredClone(results);
  modified[0].actual = true;
  assert.match(compare(notes, modified, previous)[0], /Observed access block → allow/);
});
test('A changed plan does not change the SQL result', async () => {
  const plan = structuredClone(notes);
  plan.expect.admin[0] = false;
  const rows = await execute(plan, sql);
  assert.deepEqual(
    rows.filter((r) => r.status === 'mismatch').map((r) => r.actor + r.action),
    ['AdminRead'],
  );
  const changed = structuredClone(rows);
  changed[12].expected = true;
  assert.equal(
    compare(notes, changed, snapshot(plan, rows))[0],
    'Admin · Read — Expected access block → allow',
  );
});
test('Custom schema and extra required column', async () => {
  const rows = await execute(tasks, await load('tasks.sql'));
  assert.equal(rows.filter((r) => r.status === 'pass').length, 16);
});
test('A failed setup does not produce a passing report', async () => {
  await assert.rejects(execute({ ...notes, table: 'public.missing' }, sql), /does not exist/);
});
test('Malformed comparison data is rejected', () => {
  const obj = JSON.parse(pack(notes, sql, null));
  obj.previous = { target: '', checks: [] };
  assert.throws(() => unpack(JSON.stringify(obj)), /invalid/);
});
