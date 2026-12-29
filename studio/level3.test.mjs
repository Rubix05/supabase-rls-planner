// Rest of Level 3: website safety headers, add-on packages with known holes, and keys
// left in earlier versions. Network replies are faked here, so the tests stay offline.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkFiles, appMarkdown, finish } from './appcheck.mjs';
import { readLock, lookupPackages } from './packages.mjs';
import { scanHistory } from './history.mjs';

const check = (files) => checkFiles(Object.entries(files).map(([path, text]) => ({ path, text })));
const hids = (r) => r.headers.findings.map((f) => f.id + ':' + f.level);

test('A hosting file with no safety headers asks for review', () => {
  const r = check({ 'public/_headers': '/*\n  Cache-Control: public, max-age=600\n' });
  assert.deepEqual(hids(r), ['no_csp:medium', 'no_frame_guard:medium', 'no_sniff_guard:info', 'no_referrer_policy:info', 'no_https_only:info']);
  assert.deepEqual(r.headers.files, ['public/_headers']);
});
test('A hosting file with the main headers has no findings', () => {
  const r = check({
    'vercel.json': JSON.stringify({
      headers: [{ source: '/(.*)', headers: [
        { key: 'Content-Security-Policy', value: "default-src 'self'; frame-ancestors 'none'" },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        { key: 'Strict-Transport-Security', value: 'max-age=63072000' },
      ] }],
    }),
  });
  assert.deepEqual(hids(r), []);
});
test('A policy written into the page counts', () => {
  const r = check({ 'netlify.toml': '[build]\n publish = "dist"\n', 'index.html': '<meta http-equiv="Content-Security-Policy" content="default-src \'self\'">' });
  assert.ok(!hids(r).includes('no_csp:medium'));
  assert.ok(hids(r).includes('no_frame_guard:medium'));
});
test('Without a hosting file, headers are reported as not checked', () => {
  const r = check({ 'src/a.ts': 'export {}' });
  assert.deepEqual(r.headers, { files: [], findings: [] });
  assert.match(appMarkdown(r), /No hosting settings file/);
});

const lock = JSON.stringify({
  lockfileVersion: 3,
  packages: {
    '': { dependencies: { leftpad: '^1.0.0' }, devDependencies: { builder: '^2.0.0' } },
    'node_modules/leftpad': { version: '1.0.0' },
    'node_modules/builder': { version: '2.1.0', dev: true },
    'node_modules/deep': { version: '0.3.0' },
    'node_modules/@scope/pkg': { version: '4.0.0' },
    'node_modules/a/node_modules/deep': { version: '0.2.0' },
  },
});
test('A lock file is read into a package list without any network', () => {
  const list = readLock(lock);
  assert.deepEqual(list.map((p) => p.name + '@' + p.version + (p.direct ? ':direct' : '') + (p.dev ? ':dev' : '')), [
    '@scope/pkg@4.0.0', 'builder@2.1.0:direct:dev', 'deep@0.2.0', 'deep@0.3.0', 'leftpad@1.0.0:direct',
  ]);
  const r = check({ 'package-lock.json': lock });
  assert.equal(r.packages.count, 5);
  assert.equal(r.packages.checked, false);
  assert.match(appMarkdown(r), /--online/);
});
// A stand-in for the public vulnerability database.
function fakeDatabase(calls) {
  const details = {
    'GHSA-aaaa': { id: 'GHSA-aaaa', summary: 'Remote code execution in leftpad', database_specific: { severity: 'CRITICAL' },
      affected: [{ package: { name: 'leftpad', ecosystem: 'npm' }, ranges: [{ events: [{ introduced: '0' }, { fixed: '1.0.3' }] }] }] },
    'GHSA-bbbb': { id: 'GHSA-bbbb', summary: 'Slow pattern in deep', database_specific: { severity: 'MODERATE' },
      affected: [{ package: { name: 'deep', ecosystem: 'npm' }, ranges: [{ events: [{ introduced: '0' }, { fixed: '0.2.5' }] }] }] },
    'GHSA-cccc': { id: 'GHSA-cccc', summary: 'Build tool reads any file', database_specific: { severity: 'HIGH' },
      affected: [{ package: { name: 'builder', ecosystem: 'npm' }, ranges: [{ events: [{ introduced: '2.0.0' }, { fixed: '2.2.0' }] }] }] },
  };
  const known = { 'leftpad@1.0.0': ['GHSA-aaaa'], 'deep@0.2.0': ['GHSA-bbbb'], 'builder@2.1.0': ['GHSA-cccc'] };
  return async (url, init) => {
    calls.push({ url, body: init?.body ?? null });
    if (url.endsWith('/v1/querybatch')) {
      const { queries } = JSON.parse(init.body);
      return { ok: true, json: async () => ({ results: queries.map((q) => ({ vulns: (known[q.package.name + '@' + q.version] ?? []).map((id) => ({ id })) })) }) };
    }
    return { ok: true, json: async () => details[url.split('/').at(-1)] };
  };
}
test('Known holes are looked up, sending only package names and versions', async () => {
  const calls = [];
  const found = await lookupPackages(readLock(lock), fakeDatabase(calls));
  assert.deepEqual(found.map((f) => f.id + ':' + f.level), ['leftpad@1.0.0:high', 'builder@2.1.0:medium', 'deep@0.2.0:medium']);
  assert.match(found[0].text, /1\.0\.3/);
  assert.match(found[0].text, /Remote code execution/);
  const sent = JSON.parse(calls[0].body);
  assert.deepEqual(Object.keys(sent), ['queries']);
  assert.deepEqual(Object.keys(sent.queries[0]).sort(), ['package', 'version']);
  assert.ok(calls.every((c) => c.url.startsWith('https://api.osv.dev/v1/')));
});
test('Lookup results change the grade', async () => {
  const r = check({ 'package-lock.json': lock });
  r.packages.findings = await lookupPackages(readLock(lock), fakeDatabase([]));
  r.packages.checked = true;
  finish(r);
  assert.equal(r.grade, 'Weak');
  assert.match(appMarkdown(r), /leftpad 1\.0\.0/);
});
test('A database that cannot be reached is reported, not hidden', async () => {
  await assert.rejects(lookupPackages(readLock(lock), async () => ({ ok: false, status: 503 })), /could not be reached/);
});

test('A key removed from the files is still found in earlier versions', () => {
  const key = 'sk_' + 'live_' + 'a1B2c3D4e5F6g7H8i9J0k1L2';
  const dir = mkdtempSync(join(tmpdir(), 'planner-history-'));
  const git = (...args) => execFileSync('git', args, { cwd: dir, stdio: 'pipe', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid' } });
  try {
    git('init', '-q');
    writeFileSync(join(dir, 'pay.js'), `const k = "${key}";\n`);
    git('add', '-A');
    git('commit', '-q', '-m', 'first');
    writeFileSync(join(dir, 'pay.js'), 'const k = process.env.PAY_KEY;\n');
    git('add', '-A');
    git('commit', '-q', '-m', 'second');
    const h = scanHistory(dir, new Set());
    assert.equal(h.checked, true);
    assert.equal(h.commits, 2);
    assert.deepEqual(h.findings.map((f) => f.id + ':' + f.level + ':' + f.file), ['stripe_live_key:high:pay.js']);
    assert.match(h.findings[0].text, /earlier version/);
    assert.ok(!JSON.stringify(h).includes(key));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
test('A folder that is not a git project is reported as not checked', () => {
  const dir = mkdtempSync(join(tmpdir(), 'planner-plain-'));
  try {
    assert.equal(scanHistory(dir, new Set()).checked, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
