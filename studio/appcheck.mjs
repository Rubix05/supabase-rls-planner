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

function checkSettings(text) {
  const c = readToml(text);
  const found = [];
  const add = (id, level, message) => found.push({ id, level, text: message });
  const length = c['auth.minimum_password_length'];
  if (!(length >= 8))
    add('short_password', 'medium', `Passwords can be as short as ${typeof length === 'number' ? length : 6} characters. Ask for at least 8.`);
  if (c['auth.enable_anonymous_sign_ins'] === true)
    add('anonymous_sign_in', 'medium', 'Anonymous sign-ins are on. Each one counts as a signed-in person, so rules written "for signed-in people" also let them in.');
  const wide = (c['auth.additional_redirect_urls'] || []).filter((u) => {
    const host = (/^[a-z]+:\/\/([^/]*)/i.exec(u)?.[1] ?? u).replaceAll('*', '');
    return u.includes('*') && host.split('.').filter(Boolean).length < 2;
  });
  if (wide.length)
    add('wide_redirect', 'medium', `After sign-in, people can be sent to almost any address (${wide.join(', ')}). A fake site could use that to catch sign-in links. List your own addresses only.`);
  const site = c['auth.site_url'];
  if (typeof site === 'string' && /^http:\/\//.test(site) && !/^http:\/\/(localhost|127\.0\.0\.1)/.test(site))
    add('insecure_site_url', 'medium', 'The site address starts with http, not https, so sign-in links travel unprotected.');
  if (c['auth.jwt_expiry'] > 604800)
    add('long_token', 'medium', 'A sign-in stays valid for more than a week without being refreshed. A stolen one works that long.');
  if (c['auth.email.enable_confirmations'] === false)
    add('no_email_confirmation', 'medium', 'People can sign up without confirming their email, so anyone can sign up with an address they do not own.');
  if (c['auth.email.otp_expiry'] > 3600)
    add('long_code_life', 'medium', 'Emailed sign-in codes stay valid for more than an hour. Shorter is safer.');
  if (c['auth.mfa.totp.verify_enabled'] !== true)
    add('no_two_step', 'info', 'Two-step sign-in with an authenticator app is not turned on.');
  if (c['auth.captcha.enabled'] !== true)
    add('no_captcha', 'info', 'No bot check (CAPTCHA) on sign-up and sign-in.');
  const extra = (c['api.schemas'] || []).filter((s) => !['public', 'graphql_public', 'storage'].includes(s));
  if (extra.length) add('extra_schemas', 'info', `The data API also exposes: ${extra.join(', ')}. Tables there need the same care as public ones.`);
  return found;
}

const rank = { high: 0, medium: 1, info: 2 };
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
    const taken = [];
    let count = 0;
    for (const finder of finders) {
      for (const m of f.text.matchAll(finder.re)) {
        if (count >= 20) break;
        if (taken.some(([a, b]) => m.index < b && m.index + m[0].length > a)) continue;
        // Encoded tokens can contain any letters by chance, so only plain keys get the word test.
        if ((!finder.encoded && placeholder.test(m[0])) || /^(.)\1+$/.test(m[0].slice(-12))) continue;
        if (finder.keep && !finder.keep(m)) continue;
        taken.push([m.index, m.index + m[0].length]);
        count++;
        const line = lineOf(m.index);
        const name = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(lines[line - 1] ?? '')?.[1] ?? '';
        let level = finder.level ?? 'high';
        let where;
        if (isBuilt) where = 'It is inside the built website, which visitors download.';
        else if (isEnv && browserPrefix.test(name))
          where = `Its name starts with ${browserPrefix.exec(name)[0]}, which copies it into the website that visitors download.`;
        else if (isEnv && ignores(f.path)) {
          level = 'info';
          where = 'It is in a settings file that git is told to ignore, so it stays on this computer. Keep it that way.';
        } else if (isEnv)
          where = hasIgnoreFile
            ? 'This settings file is not listed in .gitignore, so it can be uploaded with the code.'
            : 'There is no .gitignore file, so this settings file can be uploaded with the code.';
        else where = 'It is written into the code. Anyone who can see the code can read it. Move it to a secret setting on the server.';
        secrets.push({
          id: finder.id,
          level,
          file: f.path,
          line,
          text: `${finder.label} in ${f.path}, line ${line}. ${finder.why} ${where}` + (level === 'high' ? ' Replace this key with a new one, because it may already have been copied.' : ''),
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
      });
    }
  }
  secrets.sort((a, b) => rank[a.level] - rank[b.level] || (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line));
  const settingsFile = usable.find((f) => /(^|\/)supabase\/config\.toml$/.test(f.path)) ?? null;
  const settings = settingsFile ? checkSettings(settingsFile.text) : [];
  const all = [...secrets, ...settings];
  const count = (level) => all.filter((x) => x.level === level).length;
  return {
    scanned: usable.length,
    secrets,
    settings,
    settingsFile: settingsFile?.path ?? null,
    summary: { weak: count('high'), review: count('medium'), notes: count('info') },
    grade: count('high') ? 'Weak' : count('medium') ? 'Review' : 'No problems found',
    ok: count('high') === 0,
  };
}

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
  if (r.secrets.length) for (const s of r.secrets) lines.push(`- **${label[s.level]}:** ${s.text}`);
  else lines.push('No secret keys were found.');
  lines.push('', '## Sign-in settings', '');
  if (!r.settingsFile) lines.push('No supabase/config.toml file was found, so sign-in settings were not checked.');
  else {
    if (r.settings.length) for (const s of r.settings) lines.push(`- **${label[s.level]}:** ${s.text}`);
    else lines.push('No problems found in ' + r.settingsFile + '.');
    lines.push('', 'These settings come from ' + r.settingsFile + ', which sets up the local copy of the project. The live project is set in the Supabase dashboard and can differ, so compare the two.');
  }
  lines.push(
    '',
    '## Not checked',
    '',
    'Add-on packages with known security holes (that needs an internet lookup), the live project’s own settings, leaked-password protection (set only in the dashboard), and website safety headers. Keys are found by their shape, so an unusual key can be missed and a look-alike can be flagged.',
    '',
    'Everything was read on this computer. Keys are never copied into this report. "No problems found" means these checks passed. It does not mean the app is secure.',
    '',
  );
  return lines.join('\n');
}
