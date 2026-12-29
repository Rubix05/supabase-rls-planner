// 4.2: one scorecard for a whole project folder.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildScorecard, scorecardMarkdown } from './scorecard.mjs';

const finding = (level) => ({ id: 'x', level, text: 'Something.' });
const scan = (tableLevels, otherLevels = []) => ({
  tables: [{ name: 'public.a', findings: tableLevels.map(finding) }],
  functions: [{ name: 'public.f()', findings: otherLevels.map(finding) }],
  views: [],
  storage: [],
});
const app = (over = {}) => ({
  secrets: [], history: { checked: false, commits: 0, findings: [] }, settings: [], settingsFile: null,
  headers: { files: [], findings: [] }, packages: { file: null, count: 0, checked: false, findings: [] }, ...over,
});
const by = (card) => Object.fromEntries(card.areas.map((a) => [a.id, a.grade]));

test('Each area gets its own grade and the overall grade is the worst', () => {
  const card = buildScorecard({ scan: scan(['high'], ['medium']), app: app({ settingsFile: 'supabase/config.toml', settings: [finding('info')] }) });
  assert.deepEqual(by(card), { tables: 'Weak', other: 'Review', keys: 'No problems found', signin: 'No problems found', headers: 'Not checked', packages: 'Not checked' });
  assert.equal(card.grade, 'Weak');
  assert.equal(card.ok, false);
  assert.equal(card.notChecked, 2);
});
test('Areas that were not checked never count as passing', () => {
  const card = buildScorecard({ app: app() });
  assert.equal(by(card).tables, 'Not checked');
  assert.equal(card.grade, 'No problems found');
  assert.match(scorecardMarkdown(card), /5 of 6 areas were not checked/);
});
test('A live site check fills the headers area', () => {
  const card = buildScorecard({ app: app(), site: { address: 'https://x.example.test/', findings: [finding('medium')] } });
  assert.equal(by(card).headers, 'Review');
});
test('The command checks the made-up project end to end', () => {
  const run = spawnSync(process.execPath, [fileURLToPath(new URL('./all-cli.mjs', import.meta.url)), fileURLToPath(new URL('../examples/project', import.meta.url)), '--no-history'], { encoding: 'utf8', timeout: 120000 });
  assert.equal(run.status, 1, run.stderr);
  assert.match(run.stdout, /\| Database: tables and rules \| Weak \|/);
  assert.match(run.stdout, /\| Secret keys \| Weak \|/);
  assert.match(run.stdout, /\| Sign-in settings \| Review \|/);
  assert.match(run.stdout, /\| Website safety headers \| Review \|/);
  assert.match(run.stdout, /\| Add-on packages \| Not checked \|/);
  assert.match(run.stdout, /Overall: Weak/);
  assert.match(run.stdout, /Fix:/);
});
test('A folder with no database files still gets the other areas', () => {
  const run = spawnSync(process.execPath, [fileURLToPath(new URL('./all-cli.mjs', import.meta.url)), fileURLToPath(new URL('../examples/project/src', import.meta.url)), '--no-history', '--json'], { encoding: 'utf8', timeout: 120000 });
  const card = JSON.parse(run.stdout).scorecard;
  assert.equal(card.areas.find((a) => a.id === 'tables').grade, 'Not checked');
  assert.equal(card.areas.find((a) => a.id === 'keys').grade, 'Weak');
});
