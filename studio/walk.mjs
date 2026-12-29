// Read the text files of a project folder, skipping what the checks never look at.
import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { wanted } from './appcheck.mjs';

export async function readFolder(root) {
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
  return files;
}
// The database files of a project: its migrations in name order.
export const migrationsOf = (files) =>
  files.filter((f) => /(^|\/)supabase\/migrations\/[^/]+\.sql$/.test(f.path)).sort((a, b) => (a.path < b.path ? -1 : 1));
