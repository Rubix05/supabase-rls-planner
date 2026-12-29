// A separate process per project keeps memory bounded across a suite.
import { readdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { markdown } from './review.mjs';

const folder = process.argv[2] ?? 'plans';
const runner = fileURLToPath(new URL('./check.mjs', import.meta.url));
try {
  const files = (await readdir(folder, { withFileTypes: true }))
    .filter((f) => f.isFile() && f.name.endsWith('.json'))
    .map((f) => f.name)
    .sort();
  if (!files.length)
    throw Error('No project JSON files found. Save a full project in the plans folder.');
  const reports = [];
  let exit = 0;
  for (const file of files) {
    const result = spawnSync(process.execPath, [runner, join(folder, file), '--format', 'json'], {
      encoding: 'utf8',
      timeout: 60000,
      killSignal: 'SIGKILL',
    });
    if (result.status !== 0 && result.status !== 1) {
      reports.push(
        '## Project ' +
          (reports.length + 1) +
          ' · setup failed or timed out\n\nReview the local test setup.\n',
      );
      console.error(file, result.error?.message || result.stderr || 'Setup failed');
      exit = 2;
      continue;
    }
    const parsed = JSON.parse(result.stdout);
    reports.push(markdown(parsed));
    if (!parsed.ok) exit = Math.max(exit, 1);
  }
  console.log('# Local access review\n\n' + files.length + ' projects\n\n' + reports.join('\n'));
  process.exitCode = exit;
} catch (e) {
  console.error(e.message);
  process.exitCode = 2;
}
