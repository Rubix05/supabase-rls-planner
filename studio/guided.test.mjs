import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { runPair } from './review.mjs';
import { evaluate } from './engine.mjs';
import { example, unpack, readGuide, compareGuide, parseReply, request } from './guided-model.mjs';
const fixtures = {};
for (const id of ['notes', 'tasks', 'review']) {
  const read = (ext) =>
    readFileSync(new URL('../examples/' + id + '.' + ext, import.meta.url), 'utf8');
  fixtures[id] = { plan: JSON.parse(read('json')), setup: read('sql') };
}
for (const id of ['portal', 'tasks', 'journal'])
  test(id + ' checks both versions independently', async () => {
    const p = example(id, fixtures);
    const { rows, before } = await runPair(
      () => new PGlite(),
      evaluate,
      p.plan,
      p.setup,
      p.baseline,
    );
    assert.deepEqual(unpack(rows), p.plan.expect);
    const diff = compareGuide(p.plan.expect, unpack(rows), unpack(before));
    assert.deepEqual(
      diff.filter((r) => r.changed).map((r) => [r.label, r.verb, r.seen]),
      [['Admin', id === 'journal' ? 'View' : 'Delete', id === 'tasks']],
    );
    p.plan.expect.member[0] = !p.plan.expect.member[0];
    assert.equal(
      compareGuide(p.plan.expect, unpack(rows)).filter((r) => r.status === 'Different').length,
      1,
    );
  });
test('Builder review keeps uncertainty visible and rejects unrelated or incomplete replies', () => {
  const block = request('invoice', 'PS-123').split('\n').slice(-6).join('\n');
  const answer = block.replace('UNKNOWN', 'YES').replace('UNKNOWN', 'NO');
  assert.deepEqual(parseReply(answer, 'PS-123').guest, [true, false, null, null]);
  const results = compareGuide(fixtures.review.plan.expect, parseReply(answer, 'PS-123'));
  assert.equal(results.filter((r) => r.status === 'Unknown').length, 14);
  assert.throws(() => parseReply(answer, 'PS-124'));
  for (const bad of [
    answer.replace('NO |', 'false |'),
    answer.replace('Owner', 'Admin'),
    answer + '\nextra',
    answer.split('\n').slice(0, 5).join('\n'),
  ])
    assert.throws(() => parseReply(bad, 'PS-123'));
});
test('Local guided plans must have a label and all 16 answers', () => {
  const data = {
    format: 'guided-1',
    record: 'invoice',
    id: 'custom',
    expect: fixtures.review.plan.expect,
  };
  assert.deepEqual(readGuide(JSON.stringify(data)), data);
  for (const other of [{ record: '<b>' }, { expect: {} }, { format: 'other' }, { id: 'unknown' }])
    assert.throws(() => readGuide(JSON.stringify({ ...data, ...other })));
});

test('Pasted Markdown and spreadsheet tables preserve all 16 answers', () => {
  const plain = request('invoice', 'PS-79').split('\n').slice(-6);
  plain[2] = 'Visitor | YES | NO | NO | UNKNOWN';
  const expected = parseReply(plain.join('\n'), 'PS-79');
  const table = plain.map((row,i) => i === 0 ? row : '| ' + row + ' |');
  table.splice(2, 0, '| :--- | ---: | :---: | --- | --- |');
  assert.deepEqual(parseReply(table.join('\r\n'), 'PS-79'),expected);
  assert.deepEqual(parseReply(plain.join('\n').replaceAll(' | ', '\t'), 'PS-79'),expected);
  assert.throws(() => parseReply(table.join('\n').replace(':---:', 'YES'), 'PS-79'));
  assert.throws(() => parseReply(table.join('\n'), 'PS-99'));
});
test('Copying a guided plan takes only its four validated rows and label', () => {
  const doc = {format:'guided-1',id:'custom',record:'invoice',expect:fixtures.review.plan.expect};
  const extended = {...doc,sql:'unused',extra:'unused',expect:{...doc.expect,extra:'unused'}};
  assert.deepEqual(readGuide(JSON.stringify(extended)),doc);
});
