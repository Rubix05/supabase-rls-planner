import { readFile, mkdir, writeFile, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { scenarios, people } from './cases.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = (file) => readFile(join(root, file), 'utf8');
const quote = (text) => "'" + text.replaceAll("'", "''") + "'";
const checks = [];
const sql = [
  'begin;',
  'set local standard_conforming_strings = on;',
  await read('sql/fixture.sql'),
  await read('sql/policies.sql'),
  await read('tests/check.sql'),
];

for (const { title, actor, setup, checks: items } of scenarios) {
  if (!Object.hasOwn(people, actor)) throw Error('Unknown actor ' + actor);
  if (setup) sql.push(setup);
  const role = actor === 'Guest' ? 'anon' : 'authenticated';
  sql.push(
    'set local role ' + role + ';',
    'set local request.jwt.claim.sub = ' + quote(people[actor]) + ';',
  );
  for (const [name, statement, expected] of items) {
    const label = [title, actor, name].join(' / ');
    const result =
      expected === null ? 'null::text[]' : 'array[' + expected.map(quote).join(',') + ']::text[]';
    sql.push(`select checks.expect(${quote(label)}, ${quote(statement)}, ${result}) as passed;`);
    checks.push({ title, actor, name, label, statement, expected });
  }
  sql.push('reset role;');
}
sql.push('rollback;');
if (!checks.length || new Set(checks.map((c) => c.label)).size !== checks.length)
  throw Error('Missing or duplicate test cases');

if (process.argv[2] === '--sql') {
  console.log(sql.join('\n'));
} else {
  const { PGlite } = await import('@electric-sql/pglite');
  const db = new PGlite();
  const out = join(root, 'reports');
  try {
    await mkdir(out, { recursive: true });
    await rm(join(out, 'index.html'), { force: true });
    const version = (await db.query('show server_version')).rows[0].server_version;
    let n = 0;
    for (const step of sql) {
      const results = await db.exec(step);
      for (const result of results) {
        if (result.fields?.[0]?.name !== 'passed') continue;
        const label = result.rows[0]?.passed;
        if (label !== checks[n]?.label) throw Error('Unexpected test result: ' + label);
        console.log('ok', ++n, label);
      }
    }
    if (n !== checks.length) throw Error('Missing results');
    const { report } = await import('./report.mjs');
    await writeFile(join(out, 'index.html'), report(checks, version));
    console.log(`\n${n}/${checks.length} passed · PostgreSQL ${version} · reports/index.html`);
  } catch (error) {
    console.error('FAIL:', error.message, error.where ?? '');
    process.exitCode = 1;
  } finally {
    await db.close();
  }
}
