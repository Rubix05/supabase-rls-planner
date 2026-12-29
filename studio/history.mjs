// Keys left in earlier versions. Terminal only: it asks the local git program for the
// project's history and reads it on this computer. Nothing is sent anywhere.
import { spawnSync } from 'node:child_process';
import { findKeys, fingerprint, wanted } from './appcheck.mjs';

export function scanHistory(dir, current) {
  const none = { checked: false, commits: 0, findings: [] };
  const inside = spawnSync('git', ['rev-parse', '--is-inside-work-tree'], { cwd: dir, encoding: 'utf8' });
  if (inside.status !== 0 || inside.stdout.trim() !== 'true') return none;
  const log = spawnSync(
    'git',
    ['log', '-p', '--all', '--no-color', '-U0', '--no-ext-diff', '--no-textconv', '--format=commit %H', '--', '.'],
    { cwd: dir, encoding: 'utf8', maxBuffer: 400_000_000, timeout: 120_000 },
  );
  if (log.status !== 0 || typeof log.stdout !== 'string') return none;
  const seen = new Set(current);
  const findings = [];
  let commit = '',
    file = '',
    commits = 0;
  for (const line of log.stdout.split('\n')) {
    if (line.startsWith('commit ')) {
      commit = line.slice(7, 14);
      commits++;
    } else if (line.startsWith('+++ ')) file = line.startsWith('+++ b/') ? line.slice(6) : '';
    else if (line.startsWith('+') && file && findings.length < 50 && wanted(file, line.length)) {
      for (const k of findKeys(line.slice(1))) {
        const print = fingerprint(k.match);
        if (seen.has(print)) continue;
        seen.add(print);
        findings.push({
          id: k.id,
          level: k.level,
          file,
          commit,
          text: `${k.label} was in ${file} in an earlier version (${commit}). ${k.why} Deleting it from the files does not remove it from the history. Replace this key with a new one.`,
          fix: '1. Make a new key where this one was issued, and switch the app to it.\n2. Delete the old key there. Once it no longer works, its copy in the history is harmless.',
          fixKind: 'text',
        });
      }
    }
  }
  return { checked: true, commits, findings };
}
