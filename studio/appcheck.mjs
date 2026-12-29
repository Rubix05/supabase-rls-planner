import { readLock } from './packages.mjs';
// Level 3: look through a project's files for leaked keys and loose sign-in settings.
// Works on file names and text handed to it, so it runs the same in the browser and the
// terminal, and never opens a network connection. A found key is never copied into the
// report: only its kind, file and line.
const skipFolders = new Set(['node_modules', '.git', 'vendor', '.venv', 'venv', 'coverage', '.cache', '.turbo', '.idea']);
const binary = /\.(png|jpe?g|gif|webp|avif|ico|svg|pdf|zip|gz|tgz|br|woff2?|ttf|otf|eot|mp[34]|mov|webm|wasm|data|lockb|bin|exe|dylib|so|psd|ai|sketch)$/i;
const builtFolder = /(^|\/)(dist|build|out|public|www|\.next\/static|\.output\/public)\//;
// Server-side build output holds settings on purpose and is not sent to visitors.
const serverBuild = /(^|\/)(\.next\/(?!static\/)|\.output\/(?!public\/)|\.vercel\/|\.netlify\/|\.svelte-kit\/)/;
const browserPrefix = /^(VITE|NEXT_PUBLIC|PUBLIC|REACT_APP|EXPO_PUBLIC|NUXT_PUBLIC|GATSBY)_/;
const secretName =
  /(?<![A-Z0-9_])(?:VITE|NEXT_PUBLIC|PUBLIC|REACT_APP|EXPO_PUBLIC|NUXT_PUBLIC|GATSBY)_[A-Z0-9_]*(?:SERVICE_ROLE|SECRET|PRIVATE_KEY|PASSWORD|DATABASE_URL|DB_URL)[A-Z0-9_]*/g;
const placeholder = /your|example|placeholder|change-?me|xxxx|[<>[\]]|\.\.\.|dummy|sample|redacted|\*\*\*/i;
const localHost = /^(localhost|127\.0\.0\.1|0\.0\.0\.0|db|postgres|host\.docker\.internal|supabase_db_[\w-]+)$/i;

export const wanted = (path, size = 0) =>
  !path.split('/').some((part) => skipFolders.has(part)) && !serverBuild.test(path) && !binary.test(path) && size <= 5_000_000;

function tokenRole(token) {
  try {
    const part = token.split('.')[1].replaceAll('-', '+').replaceAll('_', '/');
    return JSON.parse(atob(part.padEnd(Math.ceil(part.length / 4) * 4, '='))).role ?? null;
  } catch {
    return null;
  }
}
// Each finder returns the label to report, or nothing when the match is harmless.
const finders = [
  {
    id: 'service_role_key',
    label: 'Supabase service role key',
    re: /eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
    keep: (m) => ['service_role', 'supabase_admin'].includes(tokenRole(m[0])),
    encoded: true,
    why: 'This key skips every row rule.',
  },
  { id: 'supabase_secret_key', label: 'Supabase secret key', re: /(?<![A-Za-z0-9_-])sb_secret_[A-Za-z0-9_-]{20,}/g, why: 'This key skips every row rule.' },
  {
    id: 'database_password',
    label: 'Database address with its password',
    re: /postgres(?:ql)?:\/\/([^:\s"'`@/]+):([^@\s"'`]+)@([^\s"'`/:?]+)/g,
    keep: (m) => !localHost.test(m[3]) && !placeholder.test(m[2]),
    why: 'Anyone with it can connect straight to the database.',
  },
  { id: 'stripe_live_key', label: 'Stripe live secret key', re: /(?<![A-Za-z0-9_-])[sr]k_live_[0-9A-Za-z]{16,}/g, why: 'It can move real money.' },
  { id: 'anthropic_key', label: 'Anthropic API key', re: /(?<![A-Za-z0-9_-])sk-ant-[A-Za-z0-9_-]{20,}/g, why: 'Others could run up charges on the account.' },
  { id: 'openai_key', label: 'OpenAI API key', re: /(?<![A-Za-z0-9_-])sk-(?:proj-)?[A-Za-z0-9_-]{32,}/g, why: 'Others could run up charges on the account.' },
  { id: 'aws_access_key', label: 'AWS access key', re: /(?<![A-Z0-9])AKIA[0-9A-Z]{16}(?![A-Z0-9])/g, why: 'It identifies a cloud account, and is usually stored next to its secret.' },
  { id: 'github_token', label: 'GitHub token', re: /(?<![A-Za-z0-9_-])(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})/g, why: 'It can read or change code on GitHub.' },
  { id: 'private_key', label: 'Private key', re: /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/g, why: 'It proves identity to other systems.' },
  { id: 'sendgrid_key', label: 'SendGrid API key', re: /(?<![A-Za-z0-9_-])SG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}/g, why: 'It can send email as you.' },
  { id: 'slack_token', label: 'Slack token', re: /(?<![A-Za-z0-9_-])xox[baprs]-[A-Za-z0-9-]{10,}/g, why: 'It can read or post in a Slack workspace.' },
  {
    id: 'google_api_key',
    label: 'Google API key',
    re: /(?<![A-Za-z0-9_-])AIza[0-9A-Za-z_-]{35}/g,
    level: 'medium',
    why: 'Some Google keys are meant for the browser. Make sure this one is limited to your site and to the services it needs.',
  },
];

// Every key-shaped match in a piece of text. The match itself must never reach a report.
export function findKeys(text) {
  const out = [];
  const taken = [];
  for (const finder of finders)
    for (const m of text.matchAll(finder.re)) {
      if (taken.some(([a, b]) => m.index < b && m.index + m[0].length > a)) continue;
      // Encoded tokens can contain any letters by chance, so only plain keys get the word test.
      if ((!finder.encoded && placeholder.test(m[0])) || /^(.)\1+$/.test(m[0].slice(-12))) continue;
      if (finder.keep && !finder.keep(m)) continue;
      taken.push([m.index, m.index + m[0].length]);
      out.push({ id: finder.id, label: finder.label, why: finder.why, level: finder.level ?? 'high', index: m.index, match: m[0] });
    }
  return out;
}
// A short stand-in for a key, so two sightings can be compared without keeping the key.
export function fingerprint(text) {
  let a = 5381,
    b = 52711;
  for (let i = 0; i < text.length; i++) {
    a = (a * 33) ^ text.charCodeAt(i);
    b = (b * 33) ^ text.charCodeAt(i);
  }
  return (a >>> 0).toString(16) + (b >>> 0).toString(16) + text.length;
}
export const fingerprintsOf = (files) =>
  new Set(files.filter((f) => wanted(f.path, f.text.length)).flatMap((f) => findKeys(f.text).map((k) => fingerprint(k.match))));

function gitIgnores(text) {
  const rules = (text || '')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'))
    .map((line) => {
      const negate = line.startsWith('!');
      const body = (negate ? line.slice(1) : line).replace(/^\//, '').replace(/\/$/, '');
      const source = body
        .replace(/[.+^${}()|\\]/g, '\\$&')
        .replaceAll('**', '\u0000')
        .replaceAll('*', '[^/]*')
        .replaceAll('?', '.')
        .replaceAll('\u0000', '.*');
      return { negate, whole: body.includes('/'), re: new RegExp('^' + source + '$') };
    });
  return (path) => {
    let ignored = false;
    const parts = path.split('/');
    for (const r of rules) {
      const hit = r.whole ? r.re.test(path) || parts.some((_, i) => r.re.test(parts.slice(0, i + 1).join('/'))) : parts.some((p) => r.re.test(p));
      if (hit) ignored = !r.negate;
    }
    return ignored;
  };
}

function readToml(text) {
  const out = {};
  let section = '';
  const rows = text.split('\n');
  for (let i = 0; i < rows.length; i++) {
    let line = rows[i].trim();
    // A list can run over several lines.
    if (/=\s*\[/.test(line) && !line.includes(']'))
      while (i + 1 < rows.length && !line.includes(']')) line += ' ' + rows[++i].trim();
    if (!line || line.startsWith('#')) continue;
    const head = /^\[([^\]]+)\]$/.exec(line);
    if (head) {
      section = head[1].trim();
      continue;
    }
    const pair = /^([A-Za-z0-9_.-]+)\s*=\s*(.+)$/.exec(line);
    if (!pair) continue;
    let value = pair[2].replace(/\s+#.*$/, '').trim();
    if (value === 'true' || value === 'false') value = value === 'true';
    else if (/^-?\d+(\.\d+)?$/.test(value)) value = Number(value);
    else if (value.startsWith('[')) value = [...value.matchAll(/"([^"]*)"|'([^']*)'/g)].map((m) => m[1] ?? m[2]);
    else value = value.replace(/^["']|["']$/g, '');
    out[(section ? section + '.' : '') + pair[1]] = value;
  }
  return out;
}

// The newer settings format: JSON with comments and trailing commas, nested by section.
function readJsonc(text) {
  let out = '',
    i = 0,
    inText = false;
  while (i < text.length) {
    const c = text[i];
    if (inText) {
      out += c;
      if (c === '\\') out += text[++i] ?? '';
      else if (c === '"') inText = false;
      i++;
    } else if (c === '"') {
      inText = true;
      out += c;
      i++;
    } else if (text.startsWith('//', i)) {
      const end = text.indexOf('\n', i);
      i = end < 0 ? text.length : end;
    } else if (text.startsWith('/*', i)) {
      const end = text.indexOf('*/', i + 2);
      i = end < 0 ? text.length : end + 2;
    } else {
      out += c;
      i++;
    }
  }
  const flat = {};
  const walk = (value, path) => {
    if (value && typeof value === 'object' && !Array.isArray(value)) for (const [k, v] of Object.entries(value)) walk(v, path ? path + '.' + k : k);
    else flat[path] = value;
  };
  walk(JSON.parse(out.replace(/,(\s*[}\]])/g, '$1')), '');
  return flat;
}
// The same fix, written for the newer format.
function asJsonc(fix) {
  const lines = fix.split('\n');
  const section = /^\[(.+)\]$/.exec(lines[0])?.[1] ?? '';
  const rest = lines.slice(1).map((l) => l.replace(/^([A-Za-z0-9_]+) = (.*)$/, '"$1": $2,'));
  return `// in supabase/config.jsonc, inside ${section.split('.').map((x) => '"' + x + '"').join(' > ')}\n${rest.join('\n')}\n// then set the same in the Supabase dashboard`;
}

function checkSettings(text, path) {
  const modern = /\.jsonc?$/.test(path);
  let c;
  try {
    c = modern ? readJsonc(text) : readToml(text);
  } catch {
    return [{ id: 'unreadable_settings', level: 'medium', text: `${path} could not be read, so sign-in settings were not checked. Check the file for a typing mistake.` }];
  }
  const found = [];
  const add = (id, level, message, fix) =>
    found.push({ id, level, text: message, fix: modern ? asJsonc(fix) : '# in supabase/config.toml, then set the same in the Supabase dashboard\n' + fix, fixKind: modern ? 'jsonc' : 'toml' });
  const length = c['auth.minimum_password_length'];
  if (!(length >= 8))
    add('short_password', 'medium', `Passwords can be as short as ${typeof length === 'number' ? length : 6} characters. Ask for at least 8.`, '[auth]\nminimum_password_length = 8');
  if (c['auth.enable_anonymous_sign_ins'] === true)
    add('anonymous_sign_in', 'medium', 'Anonymous sign-ins are on. Each one counts as a signed-in person, so rules written "for signed-in people" also let them in.', '[auth]\nenable_anonymous_sign_ins = false');
  const wide = (c['auth.additional_redirect_urls'] || []).filter((u) => {
    const host = (/^[a-z]+:\/\/([^/]*)/i.exec(u)?.[1] ?? u).replaceAll('*', '');
    return u.includes('*') && host.split('.').filter(Boolean).length < 2;
  });
  if (wide.length)
    add('wide_redirect', 'medium', `After sign-in, people can be sent to almost any address (${wide.join(', ')}). A fake site could use that to catch sign-in links. List your own addresses only.`, '[auth]\nadditional_redirect_urls = ["https://your-site.example/**"]');
  const site = c['auth.site_url'];
  if (typeof site === 'string' && /^http:\/\//.test(site) && !/^http:\/\/(localhost|127\.0\.0\.1)/.test(site))
    add('insecure_site_url', 'medium', 'The site address starts with http, not https, so sign-in links travel unprotected.', '[auth]\nsite_url = "https://your-site.example"');
  if (c['auth.jwt_expiry'] > 604800)
    add('long_token', 'medium', 'A sign-in stays valid for more than a week without being refreshed. A stolen one works that long.', '[auth]\njwt_expiry = 3600');
  if (c['auth.email.enable_confirmations'] === false)
    add('no_email_confirmation', 'medium', 'People can sign up without confirming their email, so anyone can sign up with an address they do not own.', '[auth.email]\nenable_confirmations = true');
  if (c['auth.email.otp_expiry'] > 3600)
    add('long_code_life', 'medium', 'Emailed sign-in codes stay valid for more than an hour. Shorter is safer.', '[auth.email]\notp_expiry = 3600');
  if (c['auth.mfa.totp.verify_enabled'] !== true)
    add('no_two_step', 'info', 'Two-step sign-in with an authenticator app is not turned on.', '[auth.mfa.totp]\nenroll_enabled = true\nverify_enabled = true');
  if (c['auth.captcha.enabled'] !== true)
    add('no_captcha', 'info', 'No bot check (CAPTCHA) on sign-up and sign-in.', '[auth.captcha]\nenabled = true\nprovider = "turnstile"\nsecret = "env(CAPTCHA_SECRET)"');
  const extra = (c['api.schemas'] || []).filter((s) => !['public', 'graphql_public', 'storage'].includes(s));
  if (extra.length) add('extra_schemas', 'info', `The data API also exposes: ${extra.join(', ')}. Tables there need the same care as public ones.`, '[api]\nschemas = ["public", "graphql_public"]');
  return found;
}

// What the project's hosting files ask the host to send with every page.
const hostFile = /(^|\/)(_headers|netlify\.toml|vercel\.json|firebase\.json|staticwebapp\.config\.json|next\.config\.(js|mjs|ts|cjs)|nuxt\.config\.(js|ts)|svelte\.config\.js|wrangler\.(toml|jsonc?))$/;
// Shared by the file check and the live site check. `has(name)` says whether a header is set.
export function headerFindings(has, policy) {
  const findings = [];
  const add = (id, level, message, line) =>
    findings.push({ id, level, text: message, fix: '# In a _headers file (Netlify, Cloudflare Pages). Other hosts set the same header in their own settings file.\n/*\n  ' + line, fixKind: 'text' });
  if (!policy)
    add('no_csp', 'medium', 'No content security policy. That is the browser’s main defence if a harmful script ever gets onto a page.', "Content-Security-Policy: default-src 'self'\n# Start strict like this, then allow only what the site needs. Test before going live: a policy that is too strict breaks pages.");
  if (!has('x-frame-options') && !has('frame-ancestors'))
    add('no_frame_guard', 'medium', 'Other sites can show this site inside a frame, a trick used to get people to click things they cannot see. Add X-Frame-Options or frame-ancestors.', 'X-Frame-Options: DENY');
  if (!has('x-content-type-options')) add('no_sniff_guard', 'info', 'X-Content-Type-Options is not set. It stops browsers from guessing a file’s type.', 'X-Content-Type-Options: nosniff');
  if (!has('referrer-policy')) add('no_referrer_policy', 'info', 'Referrer-Policy is not set, so full page addresses can be passed to other sites.', 'Referrer-Policy: strict-origin-when-cross-origin');
  if (!has('strict-transport-security')) add('no_https_only', 'info', 'Strict-Transport-Security is not set here. Many hosts add it themselves.', 'Strict-Transport-Security: max-age=31536000');
  return findings;
}
function checkHeaders(files) {
  const hosts = files.filter((f) => hostFile.test(f.path) && !builtFolder.test(f.path.replace(/^public\//, '')));
  if (!hosts.length) return { files: [], findings: [] };
  const text = hosts.map((f) => f.text).join('\n');
  const pages = files.filter((f) => /(^|\/)index\.html$/.test(f.path)).map((f) => f.text).join('\n');
  const has = (name) => new RegExp(name, 'i').test(text);
  const policy = has('content-security-policy') || /http-equiv=["']?content-security-policy/i.test(pages);
  const findings = headerFindings(has, policy);
  return { files: hosts.map((f) => f.path).sort(), findings };
}

const rank = { high: 0, medium: 1, info: 2 };
// Totals and the overall result, recounted after any section is filled in later.
export function finish(r) {
  const all = [...r.secrets, ...r.history.findings, ...r.settings, ...r.headers.findings, ...r.packages.findings];
  const count = (level) => all.filter((x) => x.level === level).length;
  r.summary = { weak: count('high'), review: count('medium'), notes: count('info') };
  r.grade = count('high') ? 'Weak' : count('medium') ? 'Review' : 'No problems found';
  r.ok = count('high') === 0;
  return r;
}
export function checkFiles(files) {
  const usable = files.filter((f) => wanted(f.path, f.text.length));
  const ignores = gitIgnores(usable.find((f) => f.path === '.gitignore')?.text);
  const hasIgnoreFile = usable.some((f) => f.path === '.gitignore');
  const secrets = [];
  for (const f of usable) {
    const base = f.path.split('/').at(-1);
    const isEnv = /^\.env(\..+)?$/.test(base) || /\.env$/.test(base);
    const isBuilt = builtFolder.test(f.path);
    const lines = f.text.split('\n');
    const lineOf = (index) => f.text.slice(0, index).split('\n').length;
    for (const m of findKeys(f.text).slice(0, 20)) {
      {
        const finder = m;
        const line = lineOf(m.index);
        const name = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(lines[line - 1] ?? '')?.[1] ?? '';
        let level = finder.level;
        let where;
        let fix = '1. Make a new key where this one was issued, and switch the app to it.\n2. Delete the old key there, so the copied one stops working.\n';
        if (isBuilt) {
          where = 'It is inside the built website, which visitors download.';
          fix += '3. Find where the code uses it and move that work to the server, then build the website again.';
        }
        else if (isEnv && browserPrefix.test(name)) {
          where = `Its name starts with ${browserPrefix.exec(name)[0]}, which copies it into the website that visitors download.`;
          fix += `3. Rename it without the ${browserPrefix.exec(name)[0]} prefix and use it only in server code.`;
        }
        else if (isEnv && ignores(f.path)) {
          level = 'info';
          where = 'It is in a settings file that git is told to ignore, so it stays on this computer. Keep it that way.';
          fix = '';
        } else if (isEnv) {
          where = hasIgnoreFile
            ? 'This settings file is not listed in .gitignore, so it can be uploaded with the code.'
            : 'There is no .gitignore file, so this settings file can be uploaded with the code.';
          fix += '3. Add this line to the .gitignore file so settings files are never uploaded:\n.env*';
        } else {
          where = 'It is written into the code. Anyone who can see the code can read it. Move it to a secret setting on the server.';
          fix += '3. Put the new key in a server setting (an environment variable) and have the code read it from there.';
        }
        secrets.push({
          id: finder.id,
          level,
          file: f.path,
          line,
          text: `${finder.label} in ${f.path}, line ${line}. ${finder.why} ${where}` + (level === 'high' ? ' Replace this key with a new one, because it may already have been copied.' : ''),
          ...(fix ? { fix, fixKind: 'text' } : {}),
        });
      }
    }
    const named = new Set();
    for (const m of f.text.matchAll(secretName)) {
      const line = lineOf(m.index);
      if (named.has(m[0]) || secrets.some((s) => s.file === f.path && s.line === line)) continue;
      named.add(m[0]);
      secrets.push({
        id: 'public_secret_name',
        level: 'high',
        file: f.path,
        line,
        text: `${m[0]} in ${f.path}, line ${line}. The name sounds like a secret, but its prefix copies the value into the website that visitors download. Keep secrets on the server, under a name without that prefix.`,
        fix: `1. Rename ${m[0]} to ${m[0].replace(browserPrefix, '')} everywhere.\n2. Use it only in server code.\n3. If the old name ever held a real key, replace that key with a new one.`,
        fixKind: 'text',
      });
    }
  }
  secrets.sort((a, b) => rank[a.level] - rank[b.level] || (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line));
  const settingsFile = usable.find((f) => /(^|\/)supabase\/config\.(toml|jsonc|json)$/.test(f.path)) ?? null;
  const settings = settingsFile ? checkSettings(settingsFile.text, settingsFile.path) : [];
  const lockFile = usable.filter((f) => /(^|\/)package-lock\.json$/.test(f.path)).sort((a, b) => a.path.length - b.path.length)[0];
  let count = 0;
  try {
    count = lockFile ? readLock(lockFile.text).length : 0;
  } catch {
    count = 0;
  }
  return finish({
    scanned: usable.length,
    secrets,
    history: { checked: false, commits: 0, findings: [] },
    settings,
    settingsFile: settingsFile?.path ?? null,
    headers: checkHeaders(usable),
    packages: { file: lockFile?.path ?? null, count, checked: false, findings: [] },
  });
}

const fixLines = (f) =>
  f.fix ? ['', '  Fix:', '', '  ```' + (f.fixKind ?? 'text'), ...f.fix.split('\n').map((l) => '  ' + l), '  ```', ''] : [];

export function appMarkdown(r) {
  const label = { high: 'Weak', medium: 'Review', info: 'Note' };
  const lines = [
    '# Supabase RLS Planner · app files check',
    '',
    `${r.grade} · ${r.scanned} ${r.scanned === 1 ? 'file' : 'files'} read · ${r.summary.weak} weak · ${r.summary.review} to review · ${r.summary.notes} ${r.summary.notes === 1 ? 'note' : 'notes'}`,
    '',
    '## Secret keys',
    '',
  ];
  if (r.secrets.length) for (const s of r.secrets) lines.push(`- **${label[s.level]}:** ${s.text}`, ...fixLines(s));
  else lines.push('No secret keys were found.');
  lines.push('', '## Keys in earlier versions', '');
  if (!r.history.checked)
    lines.push('Not checked. The terminal command reads the project’s saved history when the folder is a git project.');
  else if (r.history.findings.length) for (const s of r.history.findings) lines.push(`- **${label[s.level]}:** ${s.text}`, ...fixLines(s));
  else lines.push(`No other keys were found in ${r.history.commits} earlier ${r.history.commits === 1 ? 'version' : 'versions'}.`);
  lines.push('', '## Sign-in settings', '');
  if (!r.settingsFile) lines.push('No supabase/config.toml or config.jsonc file was found, so sign-in settings were not checked.');
  else {
    if (r.settings.length) for (const s of r.settings) lines.push(`- **${label[s.level]}:** ${s.text}`, ...fixLines(s));
    else lines.push('No problems found in ' + r.settingsFile + '.');
    lines.push('', 'These settings come from ' + r.settingsFile + ', which sets up the local copy of the project. The live project is set in the Supabase dashboard and can differ, so compare the two.');
  }
  lines.push('', '## Website safety headers', '');
  if (!r.headers.files.length)
    lines.push('No hosting settings file was found (such as _headers, vercel.json or netlify.toml), so headers were not checked. Some hosts add a few by themselves.');
  else {
    if (r.headers.findings.length) for (const s of r.headers.findings) lines.push(`- **${label[s.level]}:** ${s.text}`, ...fixLines(s));
    else lines.push('The main safety headers are set.');
    lines.push('', 'Read from ' + r.headers.files.join(', ') + '. This is what the files ask the host to send. The live site can differ.');
  }
  lines.push('', '## Add-on packages', '');
  if (!r.packages.file) lines.push('No package-lock.json file was found, so add-on packages were not checked.');
  else if (!r.packages.checked)
    lines.push(
      `${r.packages.count} add-on ${r.packages.count === 1 ? 'package is' : 'packages are'} listed in ${r.packages.file}. Checking them for known security holes needs an internet lookup. Run the terminal command with --online to do it. That sends only package names and versions to the public OSV database (osv.dev), nothing else.`,
    );
  else if (r.packages.findings.length) for (const s of r.packages.findings) lines.push(`- **${label[s.level]}:** ${s.text}`, ...fixLines(s));
  else lines.push(`No known security holes in ${r.packages.count} add-on packages, according to the OSV database.`);
  lines.push(
    '',
    '## Not checked',
    '',
    'The live project’s own settings, leaked-password protection (set only in the dashboard), and what the live website really sends. Keys are found by their shape, so an unusual key can be missed and a look-alike can be flagged.',
    '',
    (r.packages.checked ? 'Files were read on this computer. Only package names and versions were sent, to osv.dev.' : 'Everything was read on this computer.') + ' Keys are never copied into this report. "No problems found" means these checks passed. It does not mean the app is secure.',
    '',
  );
  return lines.join('\n');
}
