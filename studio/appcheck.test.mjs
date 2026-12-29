// Level 3: leaked keys and sign-in settings in a project's files. Every key here is built
// at run time from harmless pieces, so this file never contains anything key-shaped.
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkFiles, appMarkdown } from './appcheck.mjs';

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = (role) => [b64({ alg: 'HS256', typ: 'JWT' }), b64({ iss: 'supabase', ref: 'abcdefghijklmnopqrst', role }), 'q7Zk2mX9pL4vT1' + 'cB8nR5wY3hJ6dF0' + 'gS2aE7uK9iO4x'].join('.');
const serviceKey = jwt('service_role');
const anonKey = jwt('anon');
const stripe = 'sk_' + 'live_' + 'a1B2c3D4e5F6g7H8i9J0k1L2';
const newSecret = 'sb_' + 'secret_' + 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4';
const check = (files) => checkFiles(Object.entries(files).map(([path, text]) => ({ path, text })));
const kinds = (r) => r.secrets.map((s) => s.id + ':' + s.level + ':' + s.file);

test('A service role key in website code is weak, and the key is never printed', () => {
  const r = check({ 'src/lib/supabase.ts': `export const admin = createClient(url, "${serviceKey}")` });
  assert.deepEqual(kinds(r), ['service_role_key:high:src/lib/supabase.ts']);
  assert.equal(r.secrets[0].line, 1);
  assert.equal(r.ok, false);
  const text = appMarkdown(r) + JSON.stringify(r);
  assert.ok(!text.includes(serviceKey) && !text.includes(serviceKey.slice(20, 60)));
});
test('The public anon key is fine anywhere', () => {
  const r = check({ 'src/lib/supabase.ts': `createClient(url, "${anonKey}")`, '.env': `VITE_SUPABASE_ANON_KEY=${anonKey}` });
  assert.deepEqual(r.secrets, []);
  assert.equal(r.ok, true);
});
test('A secret in an env file that git ignores is only a note', () => {
  const r = check({ '.env.local': `SUPABASE_SERVICE_ROLE_KEY=${serviceKey}\n`, '.gitignore': 'node_modules\n.env*\n' });
  assert.deepEqual(kinds(r), ['service_role_key:info:.env.local']);
  assert.equal(r.ok, true);
});
test('A secret in an env file that git does not ignore is weak', () => {
  const r = check({ '.env': `STRIPE_SECRET_KEY=${stripe}\n`, '.gitignore': 'node_modules\n' });
  assert.deepEqual(kinds(r), ['stripe_live_key:high:.env']);
  assert.match(r.secrets[0].text, /gitignore/);
});
test('A secret under a browser-visible name is weak even when git ignores the file', () => {
  const r = check({ '.env': `VITE_SERVICE_KEY=${newSecret}\n`, '.gitignore': '.env\n' });
  assert.deepEqual(kinds(r), ['supabase_secret_key:high:.env']);
  assert.match(r.secrets[0].text, /VITE_/);
});
test('Code that reads a secret-sounding name through a browser prefix is weak', () => {
  const r = check({ 'src/admin.ts': 'const k = import.meta.env.' + 'VITE_' + 'SUPABASE_SERVICE_ROLE_KEY;\n' });
  assert.deepEqual(kinds(r), ['public_secret_name:high:src/admin.ts']);
});
test('A key inside the built website is weak', () => {
  const r = check({ 'dist/assets/index-abc.js': `var a="${stripe}";` });
  assert.deepEqual(kinds(r), ['stripe_live_key:high:dist/assets/index-abc.js']);
  assert.match(r.secrets[0].text, /visitors/);
});
test('Placeholders and examples are ignored', () => {
  const r = check({
    '.env.example': 'SUPABASE_SERVICE_ROLE_KEY=your-service-role-key\nDATABASE_URL=postgresql://postgres:[YOUR-PASSWORD]@db.example.supabase.co:5432/postgres\nSTRIPE_SECRET_KEY=' + 'sk_' + 'live_' + 'x'.repeat(24) + '\n',
  });
  assert.deepEqual(r.secrets, []);
});
test('A database address with a real password is weak, a local one is not', () => {
  const real = 'postgresql://postgres.abcdefgh:' + 'Qw7pZk29LmX4' + '@aws-0-us-east-1.pooler.supabase.com:6543/postgres';
  const r = check({ 'scripts/seed.js': `const url = "${real}";`, 'scripts/dev.js': 'const url = "postgresql://postgres:postgres@127.0.0.1:54322/postgres";' });
  assert.deepEqual(kinds(r), ['database_password:high:scripts/seed.js']);
});
test('Other well-known key shapes are found', () => {
  const r = check({
    'server/keys.js': [
      'const a = "' + 'AKIA' + 'IOSFODNN7EXAMPLQ' + '";',
      'const b = "' + 'ghp_' + 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8' + '";',
      'const c = `-----BEGIN ' + 'PRIVATE KEY-----`;',
    ].join('\n'),
  });
  assert.deepEqual(r.secrets.map((s) => s.id + ':' + s.line), ['aws_access_key:1', 'github_token:2', 'private_key:3']);
});
test('Dependency folders and binary files are skipped', () => {
  const r = check({ 'node_modules/x/index.js': `"${stripe}"`, '.git/config': `"${stripe}"`, 'logo.png': `"${stripe}"` });
  assert.deepEqual(r.secrets, []);
  assert.equal(r.scanned, 0);
});
const config = (auth) => `[api]\nschemas = ["public", "graphql_public"]\n\n[auth]\nsite_url = "https://app.example.test"\n${auth}`;
const sids = (r) => r.settings.map((s) => s.id + ':' + s.level);
test('Loose sign-in settings ask for review', () => {
  const r = check({
    'supabase/config.toml': config(
      'minimum_password_length = 6\nenable_anonymous_sign_ins = true\nadditional_redirect_urls = ["https://*"]\n\n[auth.email]\nenable_confirmations = false\notp_expiry = 86400\n',
    ),
  });
  assert.deepEqual(sids(r), ['short_password:medium', 'anonymous_sign_in:medium', 'wide_redirect:medium', 'no_email_confirmation:medium', 'long_code_life:medium', 'no_two_step:info', 'no_captcha:info']);
  assert.equal(r.grade, 'Review');
});
test('Careful sign-in settings have no findings', () => {
  const r = check({
    'supabase/config.toml': config(
      'minimum_password_length = 10\nenable_anonymous_sign_ins = false\n\n[auth.email]\nenable_confirmations = true\notp_expiry = 3600\n\n[auth.mfa.totp]\nenroll_enabled = true\nverify_enabled = true\n\n[auth.captcha]\nenabled = true\nprovider = "turnstile"\n',
    ),
  });
  assert.deepEqual(sids(r), []);
  assert.equal(r.grade, 'No problems found');
});
test('A missing settings file is reported as not checked', () => {
  const r = check({ 'src/a.ts': 'export {}' });
  assert.equal(r.settingsFile, null);
  assert.match(appMarkdown(r), /sign-in settings were not checked/i);
});
test('The report names files and lines, in plain words', () => {
  const text = appMarkdown(check({ 'src/a.ts': `\n\nconst k = "${stripe}"` }));
  assert.match(text, /src\/a\.ts, line 3/);
  assert.match(text, /Weak/);
});

// Stress cases.
test('Server-side build output is not treated as the public website', () => {
  const r = check({ '.next/server/app/page.js': `var a="${stripe}";`, '.next/static/chunks/main.js': `var a="${stripe}";` });
  assert.deepEqual(kinds(r), ['stripe_live_key:high:.next/static/chunks/main.js']);
});
test('Look-alike text inside longer words is not a key', () => {
  const r = check({ 'src/a.css': '.task-' + 'a1B2c3D4e5F6g7H8i9J0k1L2M3n4O5p6Q7' + '{color:red} .disk-' + 'a1B2c3D4e5F6g7H8i9J0k1L2M3n4O5p6Q7' + '{}' });
  assert.deepEqual(r.secrets, []);
});
test('A redirect list written over several lines is read', () => {
  const r = check({ 'supabase/config.toml': '[auth]\nminimum_password_length = 12\nadditional_redirect_urls = [\n  "https://app.example.test/**",\n  "https://*",\n]\n\n[auth.email]\nenable_confirmations = true\n' });
  assert.ok(r.settings.some((s) => s.id === 'wide_redirect'));
});
test('A specific preview-site pattern is not called wide', () => {
  const r = check({ 'supabase/config.toml': '[auth]\nminimum_password_length = 12\nadditional_redirect_urls = ["https://*-myteam.vercel.app/**"]\n' });
  assert.ok(!r.settings.some((s) => s.id === 'wide_redirect'));
});
test('A secret-sounding browser name in an example env file is still weak', () => {
  const r = check({ '.env.example': 'NEXT_PUBLIC_' + 'STRIPE_SECRET_KEY=\n' });
  assert.deepEqual(r.secrets.map((s) => s.id), ['public_secret_name']);
});

// Newer versions of the Supabase tool write the settings as supabase/config.jsonc.
test('Sign-in settings are read from the newer config.jsonc format', () => {
  const r = check({
    'supabase/config.jsonc': `{
  // comments and trailing commas are allowed here
  "api": { "schemas": ["public", "graphql_public"], },
  "auth": {
    "site_url": "http://127.0.0.1:3000", /* local */
    "minimum_password_length": 6,
    "additional_redirect_urls": ["https://*"],
    "email": { "enable_confirmations": false, "otp_expiry": 3600 },
    "mfa": { "totp": { "enroll_enabled": true, "verify_enabled": true } },
    "captcha": { "enabled": true, "note": "a // inside text is not a comment" },
  },
}`,
  });
  assert.equal(r.settingsFile, 'supabase/config.jsonc');
  assert.deepEqual(sids(r), ['short_password:medium', 'wide_redirect:medium', 'no_email_confirmation:medium']);
  assert.match(r.settings[0].fix, /config\.jsonc/);
  assert.match(r.settings[0].fix, /"minimum_password_length": 8/);
});
test('A settings file that cannot be read is reported, not ignored', () => {
  const r = check({ 'supabase/config.jsonc': '{ "auth": { "minimum_password_length": ' });
  assert.deepEqual(sids(r), ['unreadable_settings:medium']);
});
