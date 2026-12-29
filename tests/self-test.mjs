// The harness must distinguish an empty result from an error and fail closed.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
try {
  for (const file of ['../sql/fixture.sql', '../sql/policies.sql', 'check.sql']) {
    await db.exec(await readFile(new URL(file, import.meta.url), 'utf8'));
  }
  await assert.rejects(
    db.query("select checks.expect('owner', 'select 1', array['1'])"),
    /Unsafe test role/,
  );
  await db.exec('set role anon');
  const probe = (query, expectation) =>
    db.query("select checks.expect('probe', $1, $2::text[])", [query, expectation]);
  await assert.rejects(probe('select id from demo.notes', ['n1']), /expected.*received/);
  await assert.rejects(probe('select id from demo.notes', null), /permission denial/);
  await assert.rejects(probe('delete from demo.notes returning id', []), /unexpected denial/);
  await assert.rejects(probe('select nonexistent_column from demo.notes', null), { code: '42703' });
  console.log('OK: 5 harness checks, including a deliberately wrong expectation');
} finally {
  await db.close();
}
