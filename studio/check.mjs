import { PGlite } from '@electric-sql/pglite';
import { readFile, stat, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { evaluate } from './engine.mjs';
import { unpack, compare } from './project.mjs';
import { mergeSql, runPair, review, markdown, junit } from './review.mjs';

async function loadSql(path) {
  if (!(await stat(path)).isDirectory()) return readFile(path, 'utf8');
  const names = (await readdir(path)).filter((n) => n.endsWith('.sql'));
  return mergeSql(
    await Promise.all(
      names.map(async (name) => ({ name, text: await readFile(join(path, name), 'utf8') })),
    ),
  );
}
try {
  const args = process.argv.slice(2);
  function option(name, fallback) {
    const i = args.indexOf(name);
    if (i < 0) return fallback;
    if (!args[i + 1] || args[i + 1].startsWith('--')) throw Error('Missing value for ' + name);
    return args.splice(i, 2)[1];
  }
  const format = option('--format', 'text'),
    beforePath = option('--before', null);
  if (
    !['text', 'json', 'markdown', 'junit'].includes(format) ||
    args.length > 2 ||
    args.some((t) => t.startsWith('--'))
  )
    throw Error(
      'Usage: npm run check -- [project.json] [after.sql] [--before before.sql] [--format text|json|markdown|junit]',
    );
  const [path = 'examples/notes.json', sqlPath] = args;
  const contents = await readFile(path, 'utf8');
  const doc = JSON.parse(contents);
  const project = doc?.format ? unpack(contents) : { plan: doc };
  if (!sqlPath && !project.sql && path !== 'examples/notes.json')
    throw Error('Pass the matching local SQL file or directory after the plan.');
  const sql = sqlPath
    ? await loadSql(sqlPath)
    : (project.sql ?? (await loadSql('examples/notes.sql')));
  const baseline = beforePath ? await loadSql(beforePath) : project.baseline;
  const { rows, before } = await runPair(() => new PGlite(), evaluate, project.plan, sql, baseline);
  const r = review(project.plan.table, rows, before);
  if (format === 'markdown') process.stdout.write(markdown(r));
  else if (format === 'json') console.log(JSON.stringify(r, null, 2));
  else if (format === 'junit') process.stdout.write(junit(r));
  else {
    for (const row of rows)
      console.log(row.status.toUpperCase(), row.actor, row.action, '·', row.message);
    if (before) {
      for (const item of r.tests.filter((t) => t.change !== 'Unchanged'))
        console.log(item.change, item.actor, item.action, item.before, '→', item.observed);
    } else
      for (const line of compare(project.plan, rows, project.previous) ?? [])
        console.log('CHANGE', line);
    console.log(r.matched + '/' + r.total + ' matched');
  }
  if (!r.ok) process.exitCode = 1;
} catch (e) {
  console.error(e.message);
  process.exitCode = 2;
}
