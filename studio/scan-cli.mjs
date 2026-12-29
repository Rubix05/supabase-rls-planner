// Check every table in a project: npm run scan -- path/to/supabase/migrations
import { PGlite } from '@electric-sql/pglite';
import { readFile, stat, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { mergeSql } from './review.mjs';
import { scanProject, scanMarkdown } from './scan.mjs';
import { compareScans, changesMarkdown } from './changes.mjs';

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
  const value = (name) => {
    const i = args.indexOf(name);
    return i >= 0 ? args.splice(i, 2)[1] : null;
  };
  const staff = (value('--staff') ?? '').split(',').filter(Boolean);
  const earlier = value('--before');
  if (args.length !== 1 || args[0].startsWith('--'))
    throw Error(
      'Usage: npm run scan -- <folder of .sql files or one .sql file> [--before <earlier version>] [--staff public.staff] [--export] [--json] [--no-supabase-defaults]',
    );
  const officialSql = flag('--no-official') ? '' : await readFile(new URL('../third-party/splinter/splinter.sql', import.meta.url), 'utf8').catch(() => '');
  async function load(path) {
    if (!(await stat(path)).isDirectory()) return readFile(path, 'utf8');
    const names = (await readdir(path)).filter((n) => n.endsWith('.sql'));
    if (!names.length) throw Error('No .sql files found in ' + path);
    return mergeSql(await Promise.all(names.map(async (name) => ({ name, text: await readFile(join(path, name), 'utf8') }))));
  }
  async function run(path) {
    const db = new PGlite();
    try {
      return await scanProject(db, await load(path), { supabaseDefaults: plain ? false : undefined, staff, fromExport, officialSql });
    } finally {
      await db.close();
    }
  }
  const report = await run(args[0]);
  const changes = earlier ? compareScans(await run(earlier), report) : null;
  if (json) process.stdout.write(JSON.stringify(changes ? { changes, report } : report, null, 2) + '\n');
  else process.stdout.write((changes ? changesMarkdown(changes) + '\n---\n\n' : '') + scanMarkdown(report));
  if (!report.ok) process.exitCode = 1;
} catch (e) {
  console.error(e.message);
  process.exitCode = 2;
}
