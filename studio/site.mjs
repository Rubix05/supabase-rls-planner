// Level 4, part B: the safety headers a live website really sends. It makes two ordinary
// page requests, the same as a visitor's browser would, and reads the replies. It does not
// crawl, sign in, send data or try anything. Use it on a site you own or may test.
import { headerFindings } from './appcheck.mjs';

export async function checkSite(input, fetchFn = fetch) {
  let url;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(input) ? input : 'https://' + input);
  } catch {
    throw Error('Enter a web address, such as https://example.com');
  }
  if (!/^https?:$/.test(url.protocol)) throw Error('Enter a web address that starts with https://');
  url.protocol = 'https:';
  url.hash = '';
  const agent = { 'user-agent': 'supabase-rls-planner site check' };
  let reply;
  try {
    reply = await fetchFn(url.href, { method: 'GET', redirect: 'follow', headers: agent });
  } catch (e) {
    throw Error('The site could not be reached. ' + (e.message || '').split('\n')[0].slice(0, 120));
  }
  const page = await reply.text().catch(() => '');
  const header = (name) => reply.headers.get(name) ?? '';
  const policyText = header('content-security-policy') || /http-equiv=["']?content-security-policy["']?[^>]*content=["']([^"']*)/i.exec(page)?.[1] || '';
  const has = (name) => (name === 'frame-ancestors' ? /frame-ancestors/i.test(policyText) : !!header(name));
  const findings = headerFindings(has, !!policyText);
  const add = (id, level, text) => findings.push({ id, level, text });
  if (policyText && /'unsafe-inline'|(^|[\s;])(default-src|script-src)[^;]*\s\*(\s|;|$)/i.test(policyText))
    add('loose_csp', 'info', 'The content security policy allows inline scripts or scripts from anywhere, which weakens it.');
  // The same address on plain http should send visitors to https.
  try {
    const plain = new URL(url.href);
    plain.protocol = 'http:';
    const first = await fetchFn(plain.href, { method: 'GET', redirect: 'manual', headers: agent });
    const to = first.headers?.get?.('location') ?? '';
    if (!(first.status >= 300 && first.status < 400 && /^https:/i.test(to)))
      add('no_https_redirect', 'medium', 'The plain http address does not send visitors on to https, so a first visit can travel unprotected.');
  } catch {
    // No answer on plain http at all is fine.
  }
  const cookies = reply.headers.getSetCookie?.() ?? [];
  const loose = cookies
    .map((c) => ({ name: c.split('=')[0].trim().slice(0, 40), secure: /;\s*secure/i.test(c), hidden: /;\s*httponly/i.test(c) }))
    .filter((c) => !c.secure || !c.hidden);
  if (loose.some((c) => !c.secure))
    add('loose_cookie', 'medium', `Cookies sent without the Secure flag: ${loose.filter((c) => !c.secure).map((c) => c.name).join(', ')}. They can travel over an unprotected connection.`);
  else if (loose.length)
    add('script_cookie', 'info', `Cookies that page scripts can read (no HttpOnly): ${loose.map((c) => c.name).join(', ')}. Fine for settings, not for sign-in cookies.`);
  const made = [header('server'), header('x-powered-by')].filter((v) => /\d/.test(v));
  if (made.length) add('software_version', 'info', 'The site announces the software version it runs, which helps someone look up known holes.');
  const rank = { medium: 0, info: 1 };
  findings.sort((a, b) => rank[a.level] - rank[b.level]);
  const review = findings.filter((f) => f.level === 'medium').length;
  return {
    address: url.href,
    status: reply.status,
    findings,
    grade: review ? 'Review' : 'No problems found',
    ok: true,
  };
}

export function siteMarkdown(r) {
  const label = { medium: 'Review', info: 'Note' };
  const lines = ['# Supabase RLS Planner · live site check', '', `${r.grade} · ${r.address} · reply ${r.status}`, ''];
  if (r.findings.length) for (const f of r.findings) lines.push(`- **${label[f.level]}:** ${f.text}`, ...(f.fix ? ['', '  Fix:', '', '  ```text', ...f.fix.split('\n').map((l) => '  ' + l), '  ```', ''] : []));
  else lines.push('The main safety headers are sent.');
  lines.push(
    '',
    'This made two ordinary page requests to the address above, the same as a visitor’s browser, and read the replies. Nothing was sent, signed in to or tried. Other pages on the site can send different headers.',
    '',
    '"No problems found" means these checks passed. It does not mean the site is secure.',
    '',
  );
  return lines.join('\n');
}
