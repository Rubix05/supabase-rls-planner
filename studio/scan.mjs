// Level 1 project scan. Loads a whole project's SQL into a new in-memory PostgreSQL
// instance and checks every table for the most common access mistakes. Nothing connects
// to a live database. A clean result means these checks passed, not that an app is secure.
import { boot, users } from './engine.mjs';
import { checkAccounts } from './accounts.mjs';
import { splitSql, bare } from './sqlsplit.mjs';

// Just enough of a Supabase project for typical migrations to load.
const platform = `
 create role service_role nologin bypassrls;
 create schema extensions;
 create schema storage;
 grant usage on schema public, storage to service_role;
 grant usage on schema storage, extensions to anon, authenticated;
 create table storage.buckets(id text primary key, name text, owner uuid, owner_id text,
   public boolean default false, avif_autodetection boolean default false, file_size_limit bigint,
   allowed_mime_types text[], type text default 'STANDARD', versioning_status text default 'DISABLED',
   created_at timestamptz default now(), updated_at timestamptz default now());
 create table storage.objects(id uuid primary key default gen_random_uuid(),
   bucket_id text references storage.buckets(id), name text, owner uuid, owner_id text,
   metadata jsonb, user_metadata jsonb, version text, archived_at timestamptz,
   is_delete_marker boolean default false, is_versioned boolean default false,
   path_tokens text[] generated always as (string_to_array(name, '/')) stored,
   created_at timestamptz default now(), updated_at timestamptz default now(), last_accessed_at timestamptz default now());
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
 do $$ declare r text; begin
   foreach r in array array['postgres','authenticator','supabase_admin','supabase_auth_admin','supabase_storage_admin','dashboard_user'] loop
     if not exists (select 1 from pg_roles where rolname = r) then execute format('create role %I nologin', r); end if;
   end loop; end $$;
 alter table auth.users add column raw_user_meta_data jsonb default '{}', add column created_at timestamptz default now(),
   add column updated_at timestamptz default now(), add column phone text, add column email_confirmed_at timestamptz,
   add column last_sign_in_at timestamptz, add column role text, add column aud text, add column is_anonymous boolean default false;
 create function extensions.uuid_generate_v4() returns uuid language sql as 'select gen_random_uuid()';
 create function extensions.moddatetime() returns trigger language plpgsql as 'begin return new; end';
 create domain extensions.citext as text;
 create schema cron;
 create function cron.schedule(text, text, text) returns bigint language sql as 'select 1::bigint';
 create function cron.schedule(text, text) returns bigint language sql as 'select 1::bigint';
 create function cron.unschedule(text) returns boolean language sql as 'select true';
 alter table auth.users enable row level security;
`;
// Supabase has granted new tables in public to these roles by default, so a project that
// never mentions grants is still reachable. Rules (RLS) are then the only protection.
const defaults = `
 alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
 alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
 alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
`;
// Lines that set up a session or name an owner. They do not change who can reach data.
const harmless =
  /^(SET\b|RESET\b|COMMENT ON\b|SELECT\s+pg_catalog\.set_config\b|CREATE\s+EXTENSION\b|ALTER\s+EXTENSION\b|(ALTER|CREATE)\s+PUBLICATION\b|ALTER\s+DEFAULT\s+PRIVILEGES\b|(ALTER|CREATE)\s+ROLE\b|CREATE\s+SCHEMA\b|(ALTER|CREATE)\s+EVENT\s+TRIGGER\b|ALTER\s+[A-Z ]+?\s+(ONLY\s+)?[^\s]+(\s*\([^)]*\))?\s+OWNER\s+TO\b)/i;
const platformSchema = /\b"?(auth|storage|extensions|graphql|graphql_public|vault|realtime|pgsodium|pgbouncer|net|supabase_functions|supabase_migrations|cron)"?\./i;
const head = (statement) => bare(statement).replace(/\s+/g, ' ').slice(0, 90);
function stamp(text) {
  let a = 5381,
    b = 52711;
  for (let i = 0; i < text.length; i++) {
    a = (a * 33) ^ text.charCodeAt(i);
    b = (b * 31) ^ text.charCodeAt(i);
  }
  return (a >>> 0).toString(16) + (b >>> 0).toString(16);
}
const ident = (name) => '"' + String(name).replaceAll('"', '""') + '"';
const ownerColumn = /(^|_)(user|owner|member|profile|author|creator|created_by|uid)(_id)?$/i;
const builtIn = new Set(['auth', 'storage', 'extensions', 'graphql', 'graphql_public', 'vault', 'realtime', 'pgsodium', 'pgbouncer', 'net', 'supabase_functions', 'supabase_migrations', 'cron']);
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

export async function scanProject(db, sql, { supabaseDefaults, staff = [], fromExport = false, officialSql = '' } = {}) {
  if (typeof sql !== 'string' || !sql.trim()) throw Error('Add the project SQL first.');
  if (sql.length > 250000) throw Error('Use project SQL under 250,000 characters.');
  // An export made from a live database (pg_dump) already lists every permission it has.
  const looksExported =
    /^-- PostgreSQL database dump/m.test(sql) ||
    /pg_catalog\.set_config\('search_path'/.test(sql) ||
    (/^SET statement_timeout = 0;/m.test(sql) && /\bOWNER TO\b/.test(sql));
  const source = fromExport || looksExported ? 'export' : 'files';
  supabaseDefaults = supabaseDefaults ?? source !== 'export';
  if (source === 'export') supabaseDefaults = false;
  let extensions = 0;
  const leftOut = [];
  let stage = 'Prepare the local database';
  try {
    const path = ' set search_path = "$user", public, extensions;';
    await db.exec(boot + platform + (supabaseDefaults ? defaults : '') + path);
    stage = 'Load the project SQL';
    let skippedBuiltIn = 0;
    for (const statement of splitSql(sql)) {
      const first = bare(statement);
      if (/^CREATE\s+EXTENSION\b/i.test(first)) {
        extensions++;
        continue;
      }
      // Supabase's own areas (auth, storage and others) come with their own tables, functions and
      // triggers. The planner has stand-ins for those, so only rules and permissions are taken.
      const area = /"?([A-Za-z_][A-Za-z0-9_]*)"?\."?[A-Za-z_]/.exec(first.slice(0, 400))?.[1]?.toLowerCase();
      if (builtIn.has(area) && !/^(CREATE\s+POLICY|ALTER\s+POLICY|DROP\s+POLICY|GRANT|REVOKE|INSERT\s+INTO\s+"?storage"?\."?buckets)\b/i.test(first) && !/^ALTER\s+TABLE\b[^;]*ROW\s+LEVEL\s+SECURITY/i.test(first)) {
        skippedBuiltIn++;
        continue;
      }
      try {
        await db.exec(statement);
      } catch (e) {
        const missingRole = e.code === '42704' && /^(GRANT|REVOKE)\b/i.test(first) && /role "([^"]+)" does not exist/.exec(e.message);
        if (missingRole) leftOut.push(`A permission for the role ${missingRole[1]}, which the stand-in database does not have: ${head(statement)}`);
        else if (harmless.test(first.slice(0, 300))) continue;
        else if (builtIn.has(area) && /^CREATE\s+POLICY\b/i.test(first))
          leftOut.push(`A rule on a built-in Supabase table could not be loaded, so it was not tested: ${head(statement)} (${e.message.split('\n')[0].slice(0, 120)})`);
        else if (builtIn.has(area) && ['42P01', '42883', '3F000', '42704'].includes(e.code)) skippedBuiltIn++;
        else if (platformSchema.test(first.slice(0, 200)))
          leftOut.push(`A line about a built-in Supabase area: ${head(statement)}`);
        else throw Error(`${head(statement)} … failed: ${e.message.split('\n')[0].slice(0, 200)}`);
      }
    }
    // An export switches several session settings off. Put back what the checks rely on.
    await db.exec('reset all;' + path);
    stage = 'Read the tables';
    const found = (
      await db.query(`
        select c.oid::int as oid, n.oid::int as nsp, n.nspname || '.' || c.relname as name, quote_ident(n.nspname) || '.' || quote_ident(c.relname) as ref, c.relrowsecurity as rls
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where c.relkind in ('r','p') and n.nspname not like 'pg\\_%'
          and n.nspname not in ('information_schema','auth','storage','extensions','cron')
        order by 3`)
    ).rows;
    const claimsFor = (role) =>
      role === 'anon'
        ? { role }
        : {
            role,
            sub: users.member,
            email: 'member@example.invalid',
            aud: 'authenticated',
            app_metadata: { role: 'member' },
          };
    // Run something as a signed-out visitor or as a signed-in stranger, then undo it.
    const actAs = async (role, before, work) => {
      const claims = claimsFor(role);
      await db.exec('begin');
      try {
        if (before) await before();
        await db.exec('set local role ' + role);
        await db.query(
          "select set_config('request.jwt.claims',$1,true), set_config('request.jwt.claim.sub',$2,true)",
          [JSON.stringify(claims), claims.sub || ''],
        );
        return await work();
      } finally {
        await db.exec('rollback');
      }
    };
    // Does this rule say yes for a stranger, whatever the row holds? The expression is run
    // without a row: one that needs a column fails, and so depends on the row ('row').
    const cache = new Map();
    const probe = async (expr, role) => {
      if (expr === null) return 'yes';
      const key = role + '\n' + expr;
      if (cache.has(key)) return cache.get(key);
      let result;
      try {
        result = await actAs(role, null, async () =>
          (await db.query(`select (${expr})::boolean as yes`)).rows[0]?.yes === true ? 'yes' : 'no',
        );
      } catch {
        result = 'row';
      }
      cache.set(key, result);
      return result;
    };
    const open = async (expr, role) => (await probe(expr, role)) === 'yes';
    const grade = (findings) =>
      findings.some((f) => f.level === 'high')
        ? 'Weak'
        : findings.some((f) => f.level === 'medium')
          ? 'Review'
          : 'No problems found';
    const profileData = /user_metadata|raw_user_meta_data/i;
    const sensitive =
      /(^|_)(password|passwd|secret|token|api_?key|ssn|social_security|credit_?card|card_?number|cvv|private_?key)(_|$)/i;
    const privileged =
      /^(role|roles|is_admin|admin|is_staff|is_superuser|plan|tier|credits|balance|permissions|verified|is_verified)$/i;
    const detail = new Map();
    const ownerOf = (t) => detail.get(t.name)?.owner;
    // A rule to put in place of an open one. A starting point to review, not a final answer.
    const replacement = (t, p, owner) => {
      const who = owner ? ident(owner) : 'user_id';
      const mine = `(${who} = (select auth.uid()))`;
      const cmd = p.cmd === '*' ? 'all' : commands[p.cmd].toLowerCase();
      const to = p.roles.includes('public') ? '' : ` to ${p.roles.join(', ')}`;
      const body = cmd === 'insert' ? `with check ${mine}` : cmd === 'update' || cmd === 'all' ? `using ${mine} with check ${mine}` : `using ${mine}`;
      return (
        `-- Only if these rows should belong to one person each. Review before using.\n` +
        (owner ? '' : `-- Change user_id to the column that says who owns the row.\n`) +
        `drop policy ${ident(p.name)} on ${t.ref};\ncreate policy ${ident(p.name)} on ${t.ref} for ${cmd}${to} ${body};`
      );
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
        const inside = (await db.query(`select has_schema_privilege($1, $2::oid, 'USAGE') as ok`, [role, t.nsp])).rows[0].ok;
        grants[role] = inside ? Object.keys(verbs).filter((k) => row[k]) : [];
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
      const names = (
        await db.query(`select attname::text as name from pg_attribute where attrelid = $1::oid and attnum > 0 and not attisdropped order by attnum`, [t.oid])
      ).rows.map((r) => r.name);
      detail.set(t.name, { ref: t.ref, policies, owner: names.find((n) => ownerColumn.test(n)) });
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
                fix: `alter table ${t.ref} enable row level security;\n-- Then add rules for who may reach the rows. With none, the app cannot reach this table.`,
              }
            : {
                id: 'rls_off',
                level: 'medium',
                text: 'Row-level security is off. No app role has permission today, so nothing is exposed yet. Turn it on so a later permission change cannot open the table.',
                fix: `alter table ${t.ref} enable row level security;`,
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
          const writes = acts.some((a) => a === 'UPDATE' || a === 'DELETE');
          const adds = acts.includes('INSERT');
          const soft = acts.some(narrowed);
          findings.push({
            id: 'open_rule',
            acts: acts.map((a) => verbs[a]),
            level: writes && !soft ? 'high' : 'medium',
            text:
              `Rule "${p.name}" lets ${people(unique(wide.map((w) => w.role)))} ` +
              (acts.some((a) => a !== 'INSERT')
                ? `${list(acts.filter((a) => a !== 'INSERT').map((a) => verbs[a]))} every row${adds ? ' and add rows' : ''}.`
                : 'add rows.') +
              (writes
                ? ''
                : adds
                  ? ' Fine for something like a contact form, but they can fill it with anything.'
                  : ' Fine only if this table is meant to be public to them.') +
              (soft ? ' Another restrictive rule may narrow this.' : ''),
            fix: replacement(t, p, ownerOf(t)),
          });
        }
        if (unchecked.length)
          findings.push({
            id: 'open_check',
            level: 'high',
            text: `Rule "${p.name}" limits which rows ${people(unique(unchecked.map((w) => w.role)))} can edit, but not what they change them to. They could hand a row to someone else.`,
            fix: `alter policy ${ident(p.name)} on ${t.ref} with check (${p.using});`,
          });
        for (const m of missing)
          findings.push({
            id: 'rule_without_permission',
            level: 'medium',
            text: `Rule "${p.name}" covers ${list(m.cmds.map((c) => verbs[c]))} for the ${m.role} role, but that role has no table permission (grant) for it. The rule cannot take effect, and the action will look blocked for that reason.`,
            fix: `-- If the rule is meant to work:\ngrant ${m.cmds.join(', ').toLowerCase()} on ${t.ref} to ${m.role};\n-- If it is not, remove it instead: drop policy ${ident(p.name)} on ${t.ref};`,
          });
      }
      const columns = (
        await db.query(
          `select attname::text as name, has_column_privilege('authenticated', $1::oid, attname, 'UPDATE') as editable
           from pg_attribute where attrelid = $1::oid and attnum > 0 and not attisdropped order by attnum`,
          [t.oid],
        )
      ).rows;
      for (const p of t.rls ? policies : [])
        if (profileData.test((p.using || '') + ' ' + (p.check || '')))
          findings.push({
            id: 'trusts_profile',
            level: 'high',
            text: `Rule "${p.name}" trusts profile data that people can edit themselves (user metadata). Anyone could set it and pass the rule. Use app metadata or a table only staff can change.`,
            fix: `-- In rule ${ident(p.name)} on ${t.ref}, read app_metadata in place of user_metadata.\n-- Only your server can change app_metadata. People can change user_metadata themselves.`,
          });
      const guarded = (
        await db.query(
          `select exists(select 1 from pg_trigger where tgrelid = $1::oid and not tgisinternal and (tgtype & 16) > 0) as yes`,
          [t.oid],
        )
      ).rows[0].yes;
      const powers = columns.filter((c) => privileged.test(c.name) && c.editable).map((c) => c.name);
      if (t.rls && powers.length && !guarded) {
        let own = false;
        for (const p of policies.filter((x) => x.permissive && (x.cmd === 'w' || x.cmd === '*')))
          if (
            (p.roles.includes('public') || p.roles.includes('authenticated')) &&
            (await probe(p.using, 'authenticated')) === 'row'
          )
            own = true;
        if (own)
          findings.push({
            id: 'self_promotion',
            level: 'medium',
            text: `People who can edit their own row here can also change ${list(powers.map((c) => '"' + c + '"'))}. Check they cannot give themselves more access. Limit edit permission to safe columns, or guard the column with a trigger.`,
            fix:
              `revoke update on ${t.ref} from authenticated;\n` +
              (columns.some((c) => c.editable && !privileged.test(c.name))
                ? `-- Keep only the columns people should be able to edit:\ngrant update (${columns.filter((c) => c.editable && !privileged.test(c.name)).map((c) => ident(c.name)).join(', ')}) on ${t.ref} to authenticated;`
                : ''),
          });
      }
      tables.push({
        name: t.name,
        rls: t.rls,
        grants,
        rules: policies.map((p) => ({
          name: p.name,
          action: p.cmd === '*' ? 'ALL' : commands[p.cmd],
          roles: p.roles,
          // A stand-in for what the rule says, so a later version can be compared without keeping the SQL.
          print: stamp([p.cmd, p.permissive, p.roles.join(','), p.using, p.check].join('|')),
        })),
        findings,
        grade: grade(findings),
        secrets: columns.filter((c) => sensitive.test(c.name)).map((c) => c.name),
        readers: roles.filter((r) => grants[r].includes('SELECT')),
      });
    }
    const mine = `n.nspname not like 'pg\\_%' and n.nspname not in ('information_schema','auth','storage','extensions','cron')`;
    stage = 'Check the functions';
    const procs = (
      await db.query(`
        select n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' as name,
               quote_ident(n.nspname) || '.' || quote_ident(p.proname) || '(' || pg_get_function_identity_arguments(p.oid) || ')' as ref,
               case when p.prokind = 'p' then 'procedure' else 'function' end as kind,
               p.prosecdef as definer, p.prorettype = 'trigger'::regtype as trig,
               exists(select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%') as pinned,
               has_schema_privilege('anon', n.oid, 'USAGE') and has_function_privilege('anon', p.oid, 'EXECUTE') as anon,
               has_schema_privilege('authenticated', n.oid, 'USAGE') and has_function_privilege('authenticated', p.oid, 'EXECUTE') as signed
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where p.prokind in ('f','p') and ${mine} order by 1`)
    ).rows;
    const functions = [];
    for (const f of procs.filter((x) => x.definer)) {
      const findings = [];
      if (!f.trig && f.anon)
        findings.push({
          id: 'definer_anon',
          level: 'medium',
          text: 'Signed-out visitors can run this function. It runs with its owner’s powers and skips row rules, so its own checks are the only protection. Take the permission away unless visitors need it.',
          fix: `revoke execute on ${f.kind} ${f.ref} from public, anon;` + (f.signed ? `\n-- Signed-in people keep it:\ngrant execute on ${f.kind} ${f.ref} to authenticated;` : ''),
        });
      else if (!f.trig && f.signed)
        findings.push({
          id: 'definer_signed_in',
          level: 'info',
          text: 'Any signed-in person can run this function. It runs with its owner’s powers and skips row rules, so it must check who is calling.',
        });
      if (!f.pinned)
        findings.push({
          id: 'search_path',
          level: 'medium',
          text: 'Runs with its owner’s powers but has no fixed search path, which can let someone trick it into running other code. Add: set search_path = \'\'',
          fix: `alter ${f.kind} ${f.ref} set search_path = '';\n-- Then write table names with their schema inside it, such as public.notes.`,
        });
      if (findings.length) functions.push({ name: f.name, findings, grade: grade(findings) });
    }
    stage = 'Check the views';
    const rels = (
      await db.query(`
        with recursive deps(view, rel) as (
          select r.ev_class, d.refobjid from pg_rewrite r
            join pg_depend d on d.objid = r.oid and d.classid = 'pg_rewrite'::regclass and d.refclassid = 'pg_class'::regclass
            where d.refobjid <> r.ev_class
          union
          select deps.view, d.refobjid from deps join pg_rewrite r on r.ev_class = deps.rel
            join pg_depend d on d.objid = r.oid and d.classid = 'pg_rewrite'::regclass and d.refclassid = 'pg_class'::regclass
            where d.refobjid <> r.ev_class
        )
        select c.oid::int as oid, n.nspname || '.' || c.relname as name, quote_ident(n.nspname) || '.' || quote_ident(c.relname) as ref, c.relkind::text as kind,
               coalesce(c.reloptions::text, '') ~* 'security_invoker=(true|on|1|yes)' as invoker,
               has_schema_privilege('anon', n.oid, 'USAGE') and has_table_privilege('anon', c.oid, 'SELECT') as anon,
               has_schema_privilege('authenticated', n.oid, 'USAGE') and has_table_privilege('authenticated', c.oid, 'SELECT') as signed,
               exists(select 1 from deps join pg_class b on b.oid = deps.rel
                      where deps.view = c.oid and b.relkind in ('r','p') and b.relrowsecurity) as protected
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where c.relkind in ('v','m') and ${mine} order by 2`)
    ).rows;
    const views = [];
    for (const v of rels) {
      const who = [v.anon && 'anon', v.signed && 'authenticated'].filter(Boolean);
      const findings = [];
      const lead = people(who)[0].toUpperCase() + people(who).slice(1);
      if (who.length && v.kind === 'v' && !v.invoker && v.protected)
        findings.push({
          id: 'view_skips_rules',
          level: 'high',
          text: `${lead} can read this view, and it skips the row rules of the protected table underneath. Add: with (security_invoker = true)`,
          fix: `alter view ${v.ref} set (security_invoker = true);`,
        });
      else if (who.length && v.kind === 'm')
        findings.push({
          id: 'materialized_view',
          level: 'medium',
          text: `${lead} can read this saved view. Saved (materialized) views have no row rules, so they see every row in it.`,
          fix: `revoke all on ${v.ref} from public, anon, authenticated;\n-- Reach it through a function that checks who is calling.`,
        });
      if (findings.length) views.push({ name: v.name, findings, grade: grade(findings) });
    }
    stage = 'Check file storage';
    const filePolicies = (
      await db.query(
        `select polname as name, pg_get_expr(polqual, polrelid) as "using", pg_get_expr(polwithcheck, polrelid) as "check"
         from pg_policy where polrelid = 'storage.objects'::regclass order by 1`,
      )
    ).rows;
    const named = filePolicies.flatMap((p) =>
      [...((p.using || '') + ' ' + (p.check || '')).matchAll(/bucket_id\s*=\s*'([^']+)'/g)].map((m) => m[1]),
    );
    for (const id of unique(named))
      await db.query(
        'insert into storage.buckets (id, name) values ($1, $1) on conflict (id) do nothing',
        [id],
      );
    let buckets = (await db.query('select id, public from storage.buckets order by id')).rows;
    if (!buckets.length && filePolicies.length) {
      await db.query(`insert into storage.buckets (id, name) values ('any-bucket', 'any-bucket')`);
      buckets = [{ id: 'any-bucket', public: false, label: '(any bucket)' }];
    }
    const fileId = '10000000-0000-4000-8000-000000000020';
    const storage = [];
    for (const b of buckets) {
      // One fictional file in the owner's own folder. A stranger then tries to reach it.
      const seed = () =>
        db.query(
          'insert into storage.objects (id, bucket_id, name, owner, owner_id) values ($1,$2,$3,($4::text)::uuid,$4::text)',
          [fileId, b.id, users.owner + '/private.txt', users.owner],
        );
      const can = async (role, sql, args) => {
        try {
          return await actAs(role, seed, async () => {
            const r = await db.query(sql, args);
            return (r.rows.length || r.affectedRows || 0) > 0;
          });
        } catch {
          return false;
        }
      };
      const tries = {
        view: [['select 1 from storage.objects where id = $1', [fileId]]],
        'change another person’s files': [
          [`update storage.objects set metadata = '{}' where id = $1`, [fileId]],
          [`update storage.objects set metadata = '{}'`, []],
        ],
        'delete another person’s files': [
          ['delete from storage.objects where id = $1', [fileId]],
          ['delete from storage.objects', []],
        ],
        'add files to another person’s folder': (role) => [
          [
            'insert into storage.objects (bucket_id, name, owner, owner_id) values ($1,$2,($3::text)::uuid,$3::text)',
            [b.id, users.owner + '/planted.txt', role === 'anon' ? null : users.member],
          ],
        ],
      };
      const done = {};
      for (const [act, attempts] of Object.entries(tries))
        for (const role of roles)
          for (const [sql, args] of typeof attempts === 'function' ? attempts(role) : attempts)
            if (await can(role, sql, args)) {
              (done[act] ??= new Set()).add(role);
              break;
            }
      const findings = [];
      const writes = Object.keys(done).filter((a) => a !== 'view');
      if (writes.length)
        findings.push({
          id: 'storage_open_write',
          level: 'high',
          text: `${people(unique(writes.flatMap((a) => [...done[a]])))[0].toUpperCase() + people(unique(writes.flatMap((a) => [...done[a]]))).slice(1)} can ${list(writes)} in this bucket.`,
          fix: `-- Make each storage rule for this bucket check whose file it is, not only the bucket. For example:\n-- using (bucket_id = '${b.id}' and (storage.foldername(name))[1] = (select auth.uid())::text)\n-- This assumes each person's files sit in a folder named after their user ID.`,
        });
      if (done.view)
        findings.push({
          id: 'storage_open_read',
          level: 'medium',
          text: `${people([...done.view])[0].toUpperCase() + people([...done.view]).slice(1)} can view another person’s files in this bucket. Fine only if the files are meant to be shared.`,
          fix: `-- Make each storage rule for this bucket check whose file it is, not only the bucket. For example:\n-- using (bucket_id = '${b.id}' and (storage.foldername(name))[1] = (select auth.uid())::text)\n-- This assumes each person's files sit in a folder named after their user ID.`,
        });
      if (b.public)
        findings.push({
          id: 'public_bucket',
          level: 'medium',
          text: 'Public bucket. Anyone with a file’s link can open it, whatever the rules say. Fine for things like logos, not for private files.',
          fix: `-- Only if the files are private:\nupdate storage.buckets set public = false where id = '${String(b.id).replaceAll("'", "''")}';`,
        });
      storage.push({ name: b.label ?? b.id, findings, grade: grade(findings) });
    }
    for (const p of filePolicies)
      if (profileData.test((p.using || '') + ' ' + (p.check || '')))
        storage.push({
          name: 'rule "' + p.name + '"',
          findings: [
            {
              id: 'trusts_profile',
              level: 'high',
              text: 'This storage rule trusts profile data that people can edit themselves (user metadata).',
            },
          ],
          grade: 'Weak',
        });
    // Supabase's own checks, when the file was handed in. Their errors count; the rest is advice.
    stage = 'Run Supabase’s own checks';
    const official = { checked: false, findings: [], error: '' };
    if (officialSql) {
      await db.exec('begin');
      try {
        const out = await db.exec(officialSql);
        const rows = out.findLast((x) => x.fields?.some((f) => f.name === 'cache_key'))?.rows ?? [];
        official.checked = true;
        official.findings = rows
          .filter((x) => (x.categories ?? []).includes('SECURITY'))
          .map((x) => ({
            id: 'official_' + x.name,
            name: x.name,
            level: x.level === 'ERROR' ? 'high' : 'info',
            text: `${x.title}. ${String(x.detail).replaceAll('\\`', '`')}`,
            more: x.remediation ?? '',
          }))
          .sort((a, b) => (a.level === b.level ? (a.name < b.name ? -1 : 1) : a.level === 'high' ? -1 : 1));
      } catch (e) {
        official.error = (e.message || 'failed').split('\n')[0].slice(0, 200);
      } finally {
        await db.exec('rollback');
        await db.exec('reset all; set search_path = "$user", public, extensions;');
      }
    }
    // Last, because it leaves made-up rows behind in this throwaway database.
    stage = 'Test two made-up accounts';
    let accounts;
    try {
      accounts = await checkAccounts(db);
    } catch (e) {
      accounts = { tested: [], skipped: [], lists: [], leaks: [], error: (e.message || 'failed').split('\n')[0] };
    }
    const entry = (name) => tables.find((t) => t.name === name);
    const subject = { anon: 'Signed-out visitors', anyone: 'Any signed-in person', account: 'One signed-in account' };
    for (const leak of accounts.leaks) {
      const t = entry(leak.table);
      if (!t || !t.rls) continue;
      const known = t.findings.filter((f) => f.id === 'open_rule').flatMap((f) => f.acts);
      // An edit rule with an open check already explains handing a row to someone else.
      if (t.findings.some((f) => f.id === 'open_check')) known.push('create');
      // A rule that lets anyone edit any row already explains taking rows over or handing them on.
      if (known.includes('edit')) known.push('take over', 'create');
      const acts = leak.acts.filter((a) => !known.includes(a));
      if (!acts.length) continue;
      const hard = acts.filter((a) => a !== 'create');
      const d = detail.get(t.name);
      const kinds = { view: ['r'], edit: ['w'], 'take over': ['w'], delete: ['d'], create: ['a', 'w'] };
      const suspects = unique(
        (d?.policies ?? [])
          .filter((p) => p.permissive && acts.some((a) => p.cmd === '*' || kinds[a].includes(p.cmd)))
          .map((p) => ident(p.name)),
      );
      const advice =
        `-- Rules on ${d?.ref ?? t.name} that cover this: ${suspects.join(', ') || 'none found by name'}.\n` +
        `-- Make each one check who owns the row, for example: using (${d?.owner ? ident(d.owner) : 'user_id'} = (select auth.uid()))`;
      const tail = ' Found by giving made-up accounts a row here and trying it.';
      t.findings.push(
        leak.tied
          ? {
              id: 'cross_account',
              level: 'high',
              acts,
              fix: advice,
              text:
                `${subject[leak.who]} can ${list(acts)} rows that belong to ${leak.who === 'anon' ? 'an account' : leak.who === 'anyone' ? 'someone else’s account' : 'another account'}.` +
                tail,
            }
          : {
              id: 'open_table',
              level: hard.includes('edit') || hard.includes('delete') ? 'high' : 'medium',
              acts,
              fix: advice,
              text:
                (hard.length ? `${subject[leak.who]} can ${list(hard)} every row here.` : '') +
                (acts.includes('create') ? `${hard.length ? ' They can also add rows.' : subject[leak.who] + ' can add rows here.'}` : '') +
                (hard.includes('edit') || hard.includes('delete') ? '' : ' Fine only if this table is meant to be open to them.') +
                ' Found by filling the table with made-up rows and trying it.',
            },
      );
    }
    for (const f of accounts.functions ?? []) {
      let item = functions.find((x) => x.name === f.name);
      if (!item) functions.push((item = { name: f.name, findings: [], grade: '' }));
      item.findings.unshift({
        id: 'returns_rows',
        level: f.tied || f.who === 'anon' ? 'high' : 'medium',
        text: `${f.who === 'anon' ? 'A signed-out visitor' : 'A signed-in person with no data of their own'} ran this function and got ${f.rows} made-up ${f.rows === 1 ? 'row' : 'rows'} back. It skips row rules, so it must filter by who is calling.`,
        fix: `-- Inside ${f.name}, return only the caller's rows, for example by adding:\n--   where user_id = (select auth.uid())\n-- or make it security invoker so the row rules apply.`,
      });
      item.grade = grade(item.findings);
    }
    for (const f of accounts.acted ?? []) {
      let item = functions.find((x) => x.name === f.name);
      if (!item) functions.push((item = { name: f.name, findings: [], grade: '' }));
      item.findings.unshift({
        id: 'acts_on_other_account',
        level: f.level,
        text:
          `${f.who === 'anon' ? 'A signed-out visitor' : 'One signed-in account'} called this function with another account’s IDs and it ${list(f.effects)}. ` +
          (f.level === 'high'
            ? 'It skips row rules, so it must check that the caller owns what it is handed.'
            : 'Fine for something like sending a message to another person. Otherwise it must check that the caller owns what it is handed.'),
        fix: `-- Inside ${f.name}, check the caller before acting. For a row with an owner column:\n--   ... where id = the_id and user_id = (select auth.uid())\n-- or stop early:\n--   if not exists (select 1 from the_table where id = the_id and user_id = (select auth.uid())) then raise exception 'not allowed'; end if;`,
      });
      item.grade = grade(item.findings);
    }
    for (const c of (accounts.claims ?? []).filter((x) => x.parent === 'user_metadata'))
      for (const r of c.reach) {
        const t = entry(r.table);
        if (!t) continue;
        t.findings.push({
          id: 'profile_claim_works',
          level: 'high',
          text: `Tried it: an account that sets ${c.claim} on its own profile can then ${list(r.acts)} every account’s rows here. People can edit that data themselves.`,
          fix: `-- Read the claim from app_metadata in place of user_metadata. Only your server can change app_metadata.`,
        });
      }
    for (const l of accounts.lists) {
      const t = entry(l.name);
      if (!t) continue;
      const confirmed = staff.includes(l.name);
      const by = {};
      for (const r of l.reach) for (const a of r.acts) (by[a] ??= []).push(r.table);
      t.findings.push({
        id: 'wide_access',
        level: confirmed ? 'info' : 'medium',
        text:
          `Anyone listed in this table can ${Object.entries(by)
            .map(([a, names]) =>
              a === 'create' ? `add rows to any account in ${list(names)}` : `${a} every account’s rows in ${list(names)}`,
            )
            .join('; ')}. ` +
          (confirmed
            ? 'You marked this as a staff list.'
            : 'Fine if only your team is listed here. Name it as a staff list to confirm.'),
      });
      if (l.selfJoin)
        t.findings.push({
          id: 'self_join',
          level: 'high',
          text: 'Any signed-in person can add themselves to this table, and people listed here get the wide access described above.',
          fix:
            `-- Only your server or an existing staff member should add people here. Rules that let people add rows:\n` +
            ((detail.get(t.name)?.policies ?? []).filter((p) => p.permissive && (p.cmd === 'a' || p.cmd === '*')).map((p) => `drop policy ${ident(p.name)} on ${detail.get(t.name).ref};`).join('\n') || '-- (none found by name; check the table permissions)'),
        });
    }
    for (const t of tables) {
      const readable = t.findings.some(
        (f) => (f.id === 'rls_off' && f.level === 'high') || (f.acts ?? []).includes('view'),
      );
      if (readable && t.secrets.length && t.readers.length)
        t.findings.push({
          id: 'sensitive_open',
          level: 'high',
          text: `This table is readable as described above and has columns that look sensitive: ${list(t.secrets)}.`,
        });
      delete t.secrets;
      delete t.readers;
      t.grade = grade(t.findings);
    }
    const count = (g) => tables.filter((t) => t.grade === g).length;
    const others = [...functions, ...views, ...storage];
    return {
      source,
      leftOut,
      skippedBuiltIn,
      supabaseDefaults,
      summary: {
        tables: tables.length,
        weak: count('Weak'),
        review: count('Review'),
        clear: count('No problems found'),
        otherWeak: others.filter((x) => x.grade === 'Weak').length,
        otherReview: others.filter((x) => x.grade === 'Review').length,
      },
      ok: count('Weak') === 0 && !others.some((x) => x.grade === 'Weak') && !official.findings.some((f) => f.level === 'high'),
      tables,
      functions,
      views,
      storage,
      accounts,
      official,
      checked: {
        functions: procs.length,
        views: rels.length,
        storageRules: filePolicies.length,
        buckets: buckets.length,
      },
      notChecked: { extensions },
    };
  } catch (e) {
    throw Error(stage + ' — ' + e.message);
  }
}

// A fix as an indented block under its finding.
export const fixBlock = (f, kind = 'sql') =>
  f.fix ? ['', '  Fix:', '', '  ```' + (f.fixKind ?? kind), ...f.fix.split('\n').map((l) => '  ' + l), '  ```', ''] : [];

export function scanMarkdown(r) {
  const s = r.summary;
  const plural = (n, word) => n + ' ' + word + (n === 1 ? '' : 's');
  const lines = [
    '# Supabase RLS Planner · project check',
    '',
    `${plural(s.tables, 'table')} · ${s.weak} weak · ${s.review} to review · ${s.clear} with no problems found`,
    '',
    `Functions, views and file storage · ${s.otherWeak} weak · ${s.otherReview} to review`,
    '',
    r.source === 'export'
      ? 'Read as an export of a live database. Only the permissions written in the export count.'
      : r.supabaseDefaults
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
      lines.push('- **' + label[f.level] + ':** ' + f.text.replaceAll('|', '/'), ...fixBlock(f));
    lines.push('');
  }
  const section = (title, items) => {
    if (!items.length) return;
    lines.push('## ' + title, '');
    for (const x of items) {
      if (!x.findings.length) lines.push('- **' + x.name + '** · ' + x.grade);
      for (const f of [...x.findings].sort((a, b) => order[a.level] - order[b.level]))
        lines.push('- **' + x.name + '** · ' + label[f.level] + ': ' + f.text.replaceAll('|', '/'), ...fixBlock(f));
    }
    lines.push('');
  };
  const quiet = (f) => f.findings.length === 1 && f.findings[0].id === 'definer_signed_in';
  section('Functions', r.functions.filter((f) => !quiet(f)));
  const callable = r.functions.filter(quiet);
  if (callable.length)
    lines.push(
      (r.functions.length === callable.length ? '## Functions\n\n' : '') +
        `**Note:** ${plural(callable.length, 'function')} can be run by any signed-in person and ${callable.length === 1 ? 'skips' : 'skip'} row rules, so each must check who is calling: ${callable.map((f) => f.name.replace(/\(.*/, '')).join(', ')}.`,
      '',
    );
  section('Views', r.views);
  section('File storage', r.storage);
  const off = r.official;
  if (off?.checked || off?.error) {
    lines.push('## Supabase’s own checks', '');
    if (off.error) lines.push('These could not be run: ' + off.error, '');
    else if (!off.findings.length) lines.push('No security findings.', '');
    else {
      for (const f of off.findings) lines.push(`- **${f.level === 'high' ? 'Weak' : 'Note'}:** ${f.name}: ${f.text.replaceAll('|', '/')}` + (f.more ? ` More: ${f.more}` : ''));
      lines.push('');
    }
    lines.push(
      'A second opinion from Splinter, the checks behind Supabase’s Security Advisor, run here against the stand-in database. Their errors count as Weak. Their warnings are shown as notes, because the planner’s own checks above already try those cases out. Splinter is Copyright (c) 2024, Supabase, used under the PostgreSQL License. This project is not affiliated with Supabase.',
      '',
    );
  }
  const acc = r.accounts;
  if (acc) {
    lines.push('## Accounts kept apart', '');
    if (acc.error) lines.push('This test could not run: ' + acc.error, '');
    else {
      lines.push(
        acc.tested.length
          ? `Two made-up accounts were each given their own row in ${plural(acc.tested.length, 'table')}. One account then tried to view, edit, delete, take over and add to the other’s rows. A signed-out visitor and a signed-in person with no rows tried the same on every filled table. ` +
              (acc.leaks.length
                ? 'Some rows were reached. See the tables marked Weak above.'
                : 'Neither could reach the other account’s rows.') +
              ` As a control, an ordinary account could view its own row in ${acc.ownVisible} of ${acc.tested.length - acc.lists.filter((l) => acc.tested.includes(l.name)).length} tables.`
          : 'No table is tied to a user account, so there was nothing to test.',
        '',
      );
      if (acc.lists.length)
        lines.push(
          'Staff-style lists found: ' + acc.lists.map((l) => l.name).join(', ') + '. People listed there can reach every account’s rows in some tables, so the test was repeated without that membership.',
          '',
        );
      for (const c of acc.claims ?? []) {
        const by = {};
        for (const r of c.reach) for (const act of r.acts) (by[act] ??= []).push(r.table);
        lines.push(
          `Sign-in claim ${c.claim}: an account carrying it can ${Object.entries(by).map(([act, names]) => `${act === 'create' ? 'add rows to any account in' : act + ' every account’s rows in'} ${list(names)}`).join('; ')}. ` +
            (c.parent === 'user_metadata'
              ? 'People can set this themselves. See the tables marked Weak.'
              : c.parent === 'app_metadata'
                ? 'Only your server can set app_metadata, so this is fine if you give it to the right people on purpose.'
                : 'A claim like this is added by your own sign-in code. Make sure only that code can set it.'),
          '',
        );
      }
      const tried = acc.calls?.tried.length ?? 0;
      const untried = acc.calls?.skipped ?? [];
      if (tried || untried.length)
        lines.push(
          `Functions that skip row rules and need input: ${tried} ${tried === 1 ? 'was' : 'were'} called by one account with the other account’s IDs.` +
            (untried.length ? ' Not tried: ' + untried.map((x) => `${x.name} (${x.reason})`).join('; ') + '.' : ''),
          '',
        );
      if (acc.skipped.length)
        lines.push(
          'Could not be tested: ' + acc.skipped.map((x) => `${x.table} (${x.reason.replaceAll('|', '/')})`).join('; ') + '.',
          '',
        );
    }
  }
  if (r.source === 'export' && !r.checked.storageRules)
    lines.push('## File storage', '', 'This export has no file storage rules, so storage was not checked. Storage rules live in the storage schema. Include it in the export to check them.', '');
  if (r.skippedBuiltIn)
    lines.push(`${plural(r.skippedBuiltIn, 'line')} about Supabase’s built-in areas (such as auth and storage) ${r.skippedBuiltIn === 1 ? 'was' : 'were'} skipped. The planner uses its own stand-ins for those, and keeps only the rules and permissions you set on them.`, '');
  if (r.leftOut?.length) {
    lines.push('## Left out', '', 'These lines could not be used, so the result does not reflect them:', '');
    for (const x of r.leftOut.slice(0, 40)) lines.push('- ' + x.replaceAll('|', '/'));
    lines.push('');
  }
  const c = r.checked;
  lines.push(
    '## What was checked',
    '',
    `${plural(s.tables, 'table')}, ${plural(c.functions, 'function')}, ${plural(c.views, 'view')}, ${plural(c.buckets, 'storage bucket')} and ${plural(c.storageRules, 'storage rule')}.` +
      (r.notChecked.extensions
        ? ' ' + plural(r.notChecked.extensions, 'extension') + ' left out so the SQL could load.'
        : ''),
    '',
    'Tables: settings, permissions, rules open to everyone, rules that trust editable profile data, sensitive-looking columns and self-promotion. Functions: who can run the ones that skip row rules, and their search path. The code inside a function is not judged. Views: whether they skip row rules. File storage: a signed-out visitor and a signed-in stranger try to reach one fictional file in each bucket.',
    '',
    'Not covered: rules that depend on values the made-up rows do not have, access granted by sign-in claims, functions that need input, sign-in settings, keys and app code.',
    '',
    'Local PostgreSQL simulation. "No problems found" means these checks passed. It does not mean the app is secure.',
    '',
  );
  return lines.join('\n');
}
