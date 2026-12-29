// Check every table in a project: npm run scan -- path/to/supabase/migrations
import { PGlite } from '@electric-sql/pglite';
import { readFile, stat, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { mergeSql } from './review.mjs';
import { scanProject, scanMarkdown } from './scan.mjs';

try {
  const args = process.argv.slice(2);
  const flag = (name) => {
    const i = args.indexOf(name);
    if (i >= 0) args.splice(i, 1);
    return i >= 0;
  };
  const json = flag('--json'),
    plain = flag('--no-supabase-defaults'),
    fromExport = flag('--export');
  const at = args.indexOf('--staff');
  const staff = at >= 0 ? (args.splice(at, 2)[1] ?? '').split(',').filter(Boolean) : [];
  if (args.length !== 1 || args[0].startsWith('--'))
    throw Error(
      'Usage: npm run scan -- <folder of .sql files or one .sql file> [--staff public.staff] [--export] [--json] [--no-supabase-defaults]',
    );
  const path = args[0];
  let sql;
  if ((await stat(path)).isDirectory()) {
    const names = (await readdir(path)).filter((n) => n.endsWith('.sql'));
    if (!names.length) throw Error('No .sql files found in that folder.');
    sql = mergeSql(
      await Promise.all(
        names.map(async (name) => ({ name, text: await readFile(join(path, name), 'utf8') })),
      ),
    );
  } else sql = await readFile(path, 'utf8');
  const db = new PGlite();
  let report;
  try {
    report = await scanProject(db, sql, { supabaseDefaults: plain ? false : undefined, staff, fromExport });
  } finally {
    await db.close();
  }
  process.stdout.write(json ? JSON.stringify(report, null, 2) + '\n' : scanMarkdown(report));
  if (!report.ok) process.exitCode = 1;
} catch (e) {
  console.error(e.message);
  process.exitCode = 2;
}
