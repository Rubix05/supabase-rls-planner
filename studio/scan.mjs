// Level 1 project scan. Loads a whole project's SQL into a new in-memory PostgreSQL
// instance and checks every table for the most common access mistakes. Nothing connects
// to a live database. A clean result means these checks passed, not that an app is secure.
import { boot, users } from './engine.mjs';

// Just enough of a Supabase project for typical migrations to load.
const platform = `
 create role service_role nologin bypassrls;
 create schema extensions;
 create schema storage;
 grant usage on schema public, storage to service_role;
 grant usage on schema storage, extensions to anon, authenticated;
 create table storage.buckets(id text primary key, name text, owner uuid, owner_id text,
   public boolean default false, file_size_limit bigint, allowed_mime_types text[],
   created_at timestamptz default now(), updated_at timestamptz default now());
 create table storage.objects(id uuid primary key default gen_random_uuid(),
   bucket_id text references storage.buckets(id), name text, owner uuid, owner_id text,
   metadata jsonb, user_metadata jsonb, created_at timestamptz default now(),
   updated_at timestamptz default now(), last_accessed_at timestamptz default now());
 alter table storage.buckets enable row level security;
 alter table storage.objects enable row level security;
 grant all on storage.buckets, storage.objects to anon, authenticated, service_role;
 create function storage.foldername(name text) returns text[] language sql immutable as $$
   select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
 create function storage.filename(name text) returns text language sql immutable as $$
   select (string_to_array(name, '/'))[array_length(string_to_array(name, '/'), 1)] $$;
 create function storage.extension(name text) returns text language sql immutable as $$
   select reverse(split_part(reverse(name), '.', 1)) $$;
 create publication supabase_realtime;
`;
// Supabase has granted new tables in public to these roles by default, so a project that
// never mentions grants is still reachable. Rules (RLS) are then the only protection.
const defaults = `
 alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
 alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
 alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
`;
const roles = ['anon', 'authenticated'];
const commands = { r: 'SELECT', a: 'INSERT', w: 'UPDATE', d: 'DELETE' };
const verbs = { SELECT: 'view', INSERT: 'create', UPDATE: 'edit', DELETE: 'delete' };
const list = (items) =>
  items.length < 2 ? items.join('') : items.slice(0, -1).join(', ') + ' and ' + items.at(-1);
const people = (who) =>
  who.includes('anon')
    ? who.includes('authenticated')
      ? 'anyone, including signed-out visitors,'
      : 'signed-out visitors'
    : 'any signed-in person';
const unique = (items) => [...new Set(items)];

export async function scanProject(db, sql, { supabaseDefaults = true } = {}) {
  if (typeof sql !== 'string' || !sql.trim()) throw Error('Add the project SQL first.');
  if (sql.length > 250000) throw Error('Use project SQL under 250,000 characters.');
  let extensions = 0;
  const text = sql.replace(/create\s+extension\b[^;]*;/gi, () => (extensions++, ''));
  let stage = 'Prepare the local database';
  try {
    await db.exec(boot + platform + (supabaseDefaults ? defaults : ''));
    stage = 'Load the project SQL';
    await db.exec(text);
    stage = 'Read the tables';
    const found = (
      await db.query(`
        select c.oid::int as oid, n.nspname || '.' || c.relname as name, c.relrowsecurity as rls
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where c.relkind in ('r','p') and n.nspname not like 'pg\\_%'
          and n.nspname not in ('information_schema','auth','storage','extensions')
        order by 2`)
    ).rows;
    // Does this rule say yes for a stranger, whatever the row holds? The expression is run
    // without a row: one that needs a column fails, and so depends on the row.
    const cache = new Map();
    const open = async (expr, role) => {
      if (expr === null) return true;
      const key = role + '\n' + expr;
      if (cache.has(key)) return cache.get(key);
      const claims =
        role === 'anon'
          ? { role }
          : {
              role,
              sub: users.member,
              email: 'member@example.invalid',
              aud: 'authenticated',
              app_metadata: { role: 'member' },
            };
      let result = false;
      await db.exec('begin');
      try {
        await db.exec('set local role ' + role);
        await db.query(
          "select set_config('request.jwt.claims',$1,true), set_config('request.jwt.claim.sub',$2,true)",
          [JSON.stringify(claims), claims.sub || ''],
        );
        result = (await db.query(`select (${expr})::boolean as yes`)).rows[0]?.yes === true;
      } catch {
        result = false;
      } finally {
        await db.exec('rollback');
      }
      cache.set(key, result);
      return result;
    };
    const tables = [];
    for (const t of found) {
      const grants = {};
      for (const role of roles) {
        const row = (
          await db.query(
            `select has_table_privilege($1,$2::oid,'SELECT') or has_any_column_privilege($1,$2::oid,'SELECT') as "SELECT",
                    has_table_privilege($1,$2::oid,'INSERT') or has_any_column_privilege($1,$2::oid,'INSERT') as "INSERT",
                    has_table_privilege($1,$2::oid,'UPDATE') or has_any_column_privilege($1,$2::oid,'UPDATE') as "UPDATE",
                    has_table_privilege($1,$2::oid,'DELETE') as "DELETE"`,
            [role, t.oid],
          )
        ).rows[0];
        grants[role] = Object.keys(verbs).filter((k) => row[k]);
      }
      const policies = (
        await db.query(
          `select polname as name, polcmd as cmd, polpermissive as permissive,
                  pg_get_expr(polqual, polrelid) as "using", pg_get_expr(polwithcheck, polrelid) as "check",
                  array(select case when r = 0 then 'public' else (select rolname::text from pg_roles where oid = r) end
                        from unnest(polroles) r) as roles
           from pg_policy where polrelid = $1::oid order by polname`,
          [t.oid],
        )
      ).rows;
      const findings = [];
      const reach = roles.filter((r) => grants[r].length);
      if (!t.rls) {
        const acts = unique(reach.flatMap((r) => grants[r]));
        findings.push(
          reach.length
            ? {
                id: 'rls_off',
                level: 'high',
                text: `Row-level security is off. ${people(reach)[0].toUpperCase() + people(reach).slice(1)} can ${list(acts.map((a) => verbs[a]))} every row.`,
              }
            : {
                id: 'rls_off',
                level: 'medium',
                text: 'Row-level security is off. No app role has permission today, so nothing is exposed yet. Turn it on so a later permission change cannot open the table.',
              },
        );
      } else if (!policies.length) {
        findings.push({
          id: 'no_rules',
          level: 'info',
          text: 'Locked. Row-level security is on and there are no rules, so the app cannot reach this table directly. Fine if that is on purpose.',
        });
      }
      const narrowed = (cmd) =>
        policies.some((p) => !p.permissive && (p.cmd === '*' || commands[p.cmd] === cmd));
      for (const p of t.rls ? policies.filter((x) => x.permissive) : []) {
        const cmds = p.cmd === '*' ? Object.values(commands) : [commands[p.cmd]];
        const targets = p.roles.includes('public') ? roles : roles.filter((r) => p.roles.includes(r));
        const wide = [];
        const unchecked = [];
        const missing = [];
        for (const role of targets) {
          const usable = cmds.filter((c) => grants[role].includes(c));
          if (p.cmd === '*' ? !usable.length : usable.length < cmds.length)
            missing.push({ role, cmds: cmds.filter((c) => !usable.includes(c)) });
          for (const cmd of usable) {
            const check = cmd === 'INSERT' ? p.check : (p.check ?? p.using);
            if (cmd === 'INSERT' ? await open(p.check, role) : await open(p.using, role))
              wide.push({ role, cmd });
            else if (cmd === 'UPDATE' && (await open(check, role))) unchecked.push({ role, cmd });
          }
        }
        if (wide.length) {
          const acts = unique(wide.map((w) => w.cmd));
          const writes = acts.some((a) => a !== 'SELECT');
          const soft = acts.some(narrowed);
          findings.push({
            id: 'open_rule',
            level: writes && !soft ? 'high' : 'medium',
            text:
              `Rule "${p.name}" lets ${people(unique(wide.map((w) => w.role)))} ${list(acts.map((a) => verbs[a]))} every row.` +
              (writes ? '' : ' Fine only if this table is meant to be public to them.') +
              (soft ? ' Another restrictive rule may narrow this.' : ''),
          });
        }
        if (unchecked.length)
          findings.push({
            id: 'open_check',
            level: 'high',
            text: `Rule "${p.name}" limits which rows ${people(unique(unchecked.map((w) => w.role)))} can edit, but not what they change them to. They could hand a row to someone else.`,
          });
        for (const m of missing)
          findings.push({
            id: 'rule_without_permission',
            level: 'medium',
            text: `Rule "${p.name}" covers ${list(m.cmds.map((c) => verbs[c]))} for the ${m.role} role, but that role has no table permission (grant) for it. The rule cannot take effect, and the action will look blocked for that reason.`,
          });
      }
      const grade = findings.some((f) => f.level === 'high')
        ? 'Weak'
        : findings.some((f) => f.level === 'medium')
          ? 'Review'
          : 'No problems found';
      tables.push({
        name: t.name,
        rls: t.rls,
        grants,
        rules: policies.map((p) => ({
          name: p.name,
          action: p.cmd === '*' ? 'ALL' : commands[p.cmd],
          roles: p.roles,
        })),
        findings,
        grade,
      });
    }
    stage = 'Count what was not checked';
    const other = (
      await db.query(`
        select (select count(*) from pg_policy p join pg_class c on c.oid = p.polrelid
                join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'storage')::int as storage,
               (select count(*) from pg_proc f join pg_namespace n on n.oid = f.pronamespace
                where n.nspname not like 'pg\\_%' and n.nspname not in ('information_schema','auth','storage','extensions'))::int as functions,
               (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
                where c.relkind in ('v','m') and n.nspname not like 'pg\\_%'
                  and n.nspname not in ('information_schema','auth','storage','extensions'))::int as views`)
    ).rows[0];
    const count = (grade) => tables.filter((t) => t.grade === grade).length;
    return {
      supabaseDefaults,
      summary: {
        tables: tables.length,
        weak: count('Weak'),
        review: count('Review'),
        clear: count('No problems found'),
      },
      ok: count('Weak') === 0,
      tables,
      notChecked: {
        storageRules: other.storage,
        functions: other.functions,
        views: other.views,
        extensions,
      },
    };
  } catch (e) {
    throw Error(stage + ' — ' + e.message);
  }
}

export function scanMarkdown(r) {
  const s = r.summary;
  const plural = (n, word) => n + ' ' + word + (n === 1 ? '' : 's');
  const lines = [
    '# Supabase RLS Planner · project check',
    '',
    `${plural(s.tables, 'table')} · ${s.weak} weak · ${s.review} to review · ${s.clear} with no problems found`,
    '',
    r.supabaseDefaults
      ? 'Checked the way Supabase has set up new tables by default: the app roles start with full table permission unless your SQL takes it away.'
      : 'Checked with only the table permissions your SQL grants.',
    '',
    '| Table | Result | Row-level security | Rules |',
    '| --- | --- | --- | --- |',
    ...r.tables.map(
      (t) => `| ${t.name} | ${t.grade} | ${t.rls ? 'On' : 'Off'} | ${t.rules.length} |`,
    ),
    '',
  ];
  const order = { high: 0, medium: 1, info: 2 };
  const label = { high: 'Weak', medium: 'Review', info: 'Note' };
  for (const t of r.tables.filter((x) => x.findings.length)) {
    lines.push('## ' + t.name + ' · ' + t.grade, '');
    for (const f of [...t.findings].sort((a, b) => order[a.level] - order[b.level]))
      lines.push('- **' + label[f.level] + ':** ' + f.text.replaceAll('|', '/'));
    lines.push('');
  }
  const n = r.notChecked;
  const skipped = [
    n.functions && plural(n.functions, 'database function'),
    n.storageRules && plural(n.storageRules, 'file storage rule'),
    n.views && plural(n.views, 'view'),
    n.extensions && plural(n.extensions, 'extension') + ' (left out so the SQL could load)',
  ].filter(Boolean);
  lines.push(
    '## Not checked',
    '',
    (skipped.length ? 'Found but not checked: ' + skipped.join(', ') + '. ' : '') +
      'This check covers table settings, permissions and rules that are open to everyone. It does not try each rule as different people, and it does not look at sign-in settings, keys or app code.',
    '',
    'Local PostgreSQL simulation. "No problems found" means these checks passed. It does not mean the app is secure.',
    '',
  );
  return lines.join('\n');
}
