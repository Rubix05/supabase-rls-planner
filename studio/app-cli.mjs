// Look through a project's files for leaked keys and loose sign-in settings:
//   npm run app -- path/to/your-project
import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { checkFiles, appMarkdown, wanted } from './appcheck.mjs';

try {
  const args = process.argv.slice(2);
  const at = args.indexOf('--json');
  if (at >= 0) args.splice(at, 1);
  if (args.length !== 1 || args[0].startsWith('--')) throw Error('Usage: npm run app -- <project folder> [--json]');
  const root = args[0];
  if (!(await stat(root)).isDirectory()) throw Error('Choose a project folder.');
  const files = [];
  async function walk(dir, prefix) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = prefix ? prefix + '/' + entry.name : entry.name;
      if (entry.isSymbolicLink() || !wanted(path + (entry.isDirectory() ? '/x' : ''))) continue;
      if (entry.isDirectory()) await walk(join(dir, entry.name), path);
      else if (entry.isFile() && (await stat(join(dir, entry.name))).size <= 5_000_000) {
        const text = await readFile(join(dir, entry.name), 'utf8');
        if (!text.includes('\u0000')) files.push({ path, text });
      }
    }
  }
  await walk(root, '');
  const report = checkFiles(files);
  process.stdout.write(at >= 0 ? JSON.stringify(report, null, 2) + '\n' : appMarkdown(report));
  if (!report.ok) process.exitCode = 1;
} catch (e) {
  console.error(e.message);
  process.exitCode = 2;
}
