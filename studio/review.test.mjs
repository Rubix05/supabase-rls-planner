import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { evaluate } from './engine.mjs';
import { unpack, pack } from './project.mjs';
import { runPair, mergeSql, review, markdown, junit } from './review.mjs';

const file = (path) => readFile(new URL('../' + path, import.meta.url), 'utf8');
const project = unpack(await file('plans/owner-only.json'));
test('two clean databases distinguish a deliberate removal from a mismatch', async () => {
  const { plan, baseline, sql } = project;
  const { before, rows } = await runPair(() => new PGlite(), evaluate, plan, sql, baseline);
  const r = review(plan.table, rows, before);
  assert.equal(r.ok, true);
  assert.deepEqual(r.comparison, { gained: 0, removed: 1, unchanged: 15, inconclusive: 0 });
  assert.equal(r.tests[12].change, 'Access removed');
  const reverse = review(plan.table, before, rows);
  assert.equal(reverse.comparison.gained, 1);
  assert.equal(reverse.ok, false);
  assert.match(junit(reverse), /failures="1"/);
  assert.match(markdown(r), /Admin \| Read \| Block \| Allow \| Block/);
  for (const report of [markdown(r), JSON.stringify(r), junit(r)]) {
    assert.doesNotMatch(report, /insert into|example.invalid|10000000-0000|Sample|user_id/i);
  }
  before[1] = { ...before[1], status: 'error', actual: undefined };
  const err = review(plan.table, rows, before);
  assert.equal(err.ok, false);
  assert.equal(err.comparison.inconclusive, 1);
  assert.match(junit(err), /errors="1"/);
});
test('preserves both versions and rejects a malformed comparison', () => {
  const { plan, sql, baseline } = project;
  const v = unpack(pack(plan, sql, null, baseline));
  assert.equal(v.baseline, baseline);
  assert.equal(v.sql, sql);
  assert.throws(() => unpack(JSON.stringify({ ...v, baseline: '' })));
  assert.equal(unpack(pack(plan, sql, null)).format, 'policy-studio-1');
});
test('SQL parts use stable filename order and reject duplicate names', () => {
  const a = { name: '02_rules.sql', text: 'second' },
    b = { name: '01_table.sql', text: 'first' };
  assert.match(mergeSql([a, b]), /first[\s\S]+second/);
  assert.throws(() => mergeSql([a, a]));
  assert.throws(() => mergeSql([]));
});
test('both temporary databases close after a setup error', async () => {
  let closed = 0;
  await assert.rejects(
    runPair(
      () => ({
        close() {
          closed++;
        },
      }),
      async (db, p, text) => {
        if (text === 'bad') throw Error('Invalid');
      },
      null,
      'bad',
      'ok',
    ),
    /After.*Invalid/,
  );
  assert.equal(closed, 2);
});
