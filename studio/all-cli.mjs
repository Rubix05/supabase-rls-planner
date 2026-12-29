// One scorecard for a project folder: npm run all -- path/to/your-project
import { PGlite } from '@electric-sql/pglite';
import { stat, readFile } from 'node:fs/promises';
import { checkFiles, appMarkdown, finish, fingerprintsOf } from './appcheck.mjs';
import { readLock, lookupPackages } from './packages.mjs';
import { scanHistory } from './history.mjs';
import { scanProject, scanMarkdown } from './scan.mjs';
import { checkSite, siteMarkdown } from './site.mjs';
import { buildScorecard, scorecardMarkdown } from './scorecard.mjs';
import { readFolder, migrationsOf } from './walk.mjs';

try {
  const args = process.argv.slice(2);
  const flag = (name) => {
    const i = args.indexOf(name);
    if (i >= 0) args.splice(i, 1);
    return i >= 0;
  };
  const value = (name) => {
    const i = args.indexOf(name);
    return i >= 0 ? args.splice(i, 2)[1] : null;
  };
  const json = flag('--json'),
    online = flag('--online'),
    skipHistory = flag('--no-history');
  const address = value('--site');
  const staff = (value('--staff') ?? '').split(',').filter(Boolean);
  if (args.length !== 1 || args[0].startsWith('--'))
    throw Error('Usage: npm run all -- <project folder> [--staff public.staff] [--site https://your-site] [--online] [--no-history] [--json]');
  const root = args[0];
  if (!(await stat(root)).isDirectory()) throw Error('Choose a project folder.');
  const files = await readFolder(root);
  const app = checkFiles(files);
  if (!skipHistory) app.history = scanHistory(root, fingerprintsOf(files));
  if (online && app.packages.file) {
    app.packages.findings = await lookupPackages(readLock(files.find((f) => f.path === app.packages.file).text));
    app.packages.checked = true;
  }
  finish(app);
  const sql = migrationsOf(files);
  let scan = null,
    scanError = '';
  if (sql.length) {
    const db = new PGlite();
    try {
      scan = await scanProject(db, sql.map((f) => `-- ${f.path}\n${f.text}`).join('\n'), { staff, officialSql: await readFile(new URL('../third-party/splinter/splinter.sql', import.meta.url), 'utf8').catch(() => '') });
    } catch (e) {
      // The other areas are still worth reporting.
      scanError = (e.message || 'unknown reason').split('\n')[0].slice(0, 300);
    } finally {
      await db.close();
    }
  }
  const site = address ? await checkSite(address, (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(15000) })) : null;
  const scorecard = buildScorecard({ scan, app, site, scanError });
  if (json) process.stdout.write(JSON.stringify({ scorecard, scan, app, site }, null, 2) + '\n');
  else
    process.stdout.write(
      [scorecardMarkdown(scorecard), scan ? scanMarkdown(scan) : '', appMarkdown(app), site ? siteMarkdown(site) : ''].filter(Boolean).join('\n---\n\n'),
    );
  if (!scorecard.ok) process.exitCode = 1;
} catch (e) {
  console.error(e.message);
  process.exitCode = 2;
}
