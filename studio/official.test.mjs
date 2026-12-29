// 4.7: Supabase's own checks (Splinter) run offline against the stand-in database, as a
// second opinion next to the planner's results.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { scanProject, scanMarkdown } from './scan.mjs';

const officialSql = readFileSync(new URL('../third-party/splinter/splinter.sql', import.meta.url), 'utf8');
const example = readFileSync(new URL('../examples/project-check.sql', import.meta.url), 'utf8');
async function scan(sql, options) {
  const db = new PGlite();
  try {
    return await scanProject(db, sql, options);
  } finally {
    await db.close();
  }
}
test('Supabase’s own checks run and their errors count as weak', async () => {
  const r = await scan(example, { officialSql });
  assert.equal(r.official.checked, true);
  const by = Object.fromEntries(r.official.findings.map((f) => [f.name, f.level]));
  assert.equal(by.security_definer_view, 'high');
  assert.equal(by.rls_policy_always_true, 'info');
  assert.ok(r.official.findings.every((f) => f.text && f.name));
  assert.match(scanMarkdown(r), /## Supabase’s own checks/);
  assert.match(scanMarkdown(r), /PostgreSQL License/);
});
test('They catch a table with row-level security off, and miss what needs trying', async () => {
  const r = await scan(example + 'create table public.open_table(id uuid primary key);', { officialSql });
  assert.ok(r.official.findings.some((f) => f.name === 'rls_disabled_in_public' && f.level === 'high'));
  // The planted cross-account delete is found by the planner's own two-account test only.
  assert.ok(!r.official.findings.some((f) => /invoices/.test(f.text) && f.level === 'high'));
  assert.ok(r.tables.find((t) => t.name === 'public.invoices').findings.some((f) => f.id === 'cross_account'));
});
test('Without the file, the section says it was not run and nothing else changes', async () => {
  const r = await scan(example);
  assert.equal(r.official.checked, false);
  assert.equal(r.official.findings.length, 0);
});
test('Performance advice from those checks is left out', async () => {
  const r = await scan(example, { officialSql });
  assert.ok(!r.official.findings.some((f) => f.name === 'unindexed_foreign_keys'));
});
