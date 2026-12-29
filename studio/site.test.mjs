// Level 4, part B: what a live website really sends. Replies are faked here so the
// tests stay offline. The real command makes two ordinary page requests and no more.
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkSite, siteMarkdown } from './site.mjs';

function fakeSite({ headers = {}, cookies = [], redirect = true, html = '<html></html>', status = 200 }) {
  const calls = [];
  const fetchFn = async (url, init) => {
    calls.push({ url, redirect: init?.redirect, method: init?.method ?? 'GET' });
    if (url.startsWith('http://'))
      return redirect
        ? { status: 301, ok: false, headers: new Headers({ location: url.replace('http://', 'https://') }), text: async () => '' }
        : { status: 200, ok: true, headers: new Headers(), text: async () => html };
    const h = new Headers(headers);
    h.getSetCookie = () => cookies;
    return { status, ok: status < 400, url, headers: h, text: async () => html };
  };
  return { fetchFn, calls };
}
const ids = (r) => r.findings.map((f) => f.id + ':' + f.level);

test('A site that sends no safety headers', async () => {
  const { fetchFn, calls } = fakeSite({});
  const r = await checkSite('https://shop.example.test', fetchFn);
  assert.deepEqual(ids(r), ['no_csp:medium', 'no_frame_guard:medium', 'no_sniff_guard:info', 'no_referrer_policy:info', 'no_https_only:info']);
  assert.equal(r.grade, 'Review');
  assert.equal(calls.length, 2);
  assert.ok(calls.every((c) => c.method === 'GET'));
});
test('A careful site has no findings', async () => {
  const { fetchFn } = fakeSite({
    headers: {
      'content-security-policy': "default-src 'self'; frame-ancestors 'none'",
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'strict-origin-when-cross-origin',
      'strict-transport-security': 'max-age=63072000',
    },
    cookies: ['session=abc; Path=/; Secure; HttpOnly; SameSite=Lax'],
  });
  const r = await checkSite('shop.example.test', fetchFn);
  assert.deepEqual(ids(r), []);
  assert.equal(r.address, 'https://shop.example.test/');
});
test('A site that answers on plain http without moving to https', async () => {
  const { fetchFn } = fakeSite({ redirect: false });
  const r = await checkSite('https://shop.example.test', fetchFn);
  assert.ok(ids(r).includes('no_https_redirect:medium'));
});
test('Cookies without protection are named, never their values', async () => {
  const { fetchFn } = fakeSite({ cookies: ['session=s3cr3tvalue; Path=/', 'theme=dark; Secure; SameSite=Lax'] });
  const r = await checkSite('https://shop.example.test', fetchFn);
  const cookie = r.findings.find((f) => f.id === 'loose_cookie');
  assert.equal(cookie.level, 'medium');
  assert.match(cookie.text, /session/);
  assert.ok(!JSON.stringify(r).includes('s3cr3tvalue'));
});
test('A policy inside the page counts, and a weak policy is noted', async () => {
  const { fetchFn } = fakeSite({ html: `<meta http-equiv="Content-Security-Policy" content="default-src * 'unsafe-inline'">` });
  const r = await checkSite('https://shop.example.test', fetchFn);
  assert.ok(!ids(r).includes('no_csp:medium'));
  assert.ok(ids(r).includes('loose_csp:info'));
});
test('Only web addresses are accepted, and an unreachable site is reported plainly', async () => {
  await assert.rejects(checkSite('ftp://shop.example.test', async () => ({})), /web address/);
  await assert.rejects(checkSite('https://shop.example.test', async () => { throw Error('getaddrinfo ENOTFOUND'); }), /could not be reached/);
});
test('The report says how little was done', async () => {
  const text = siteMarkdown(await checkSite('https://shop.example.test', fakeSite({}).fetchFn));
  assert.match(text, /two ordinary page requests/);
  assert.match(text, /shop\.example\.test/);
});
