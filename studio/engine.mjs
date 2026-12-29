// All SQL executes in a new in-memory PostgreSQL instance, never a remote URL.
export const actors = { guest: 'Guest', owner: 'Owner', member: 'Other member', admin: 'Admin' };
export const actions = ['Read', 'Create', 'Edit', 'Delete'];
const uuid = (n) => '10000000-0000-4000-8000-' + String(n).padStart(12, '0');
export const users = { guest: null, owner: uuid(1), member: uuid(2), admin: uuid(3) };
export const boot = `
 create role anon nologin;
 create role authenticated nologin;
 create schema auth;
 grant usage on schema auth, public to anon, authenticated;
 create table auth.users(id uuid primary key,email text unique,raw_app_meta_data jsonb not null);
 insert into auth.users values
 ('${users.owner}','owner@example.invalid','{"role":"member"}'),
 ('${users.member}','member@example.invalid','{"role":"member"}'),
 ('${users.admin}','admin@example.invalid','{"role":"admin"}');
 create function auth.email() returns text language sql stable as $$
   select nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'email'
 $$;
 create function auth.jwt() returns jsonb language sql stable as $$
   select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb
 $$;
 create function auth.uid() returns uuid language sql stable as $$
   select (auth.jwt()->>'sub')::uuid
 $$;
 create function auth.role() returns text language sql stable as $$
   select auth.jwt()->>'role'
 $$;
`;
const name = (value) => {
  if (typeof value !== 'string' || !/^[a-z_][a-z0-9_]{0,62}$/.test(value))
    throw Error('Use simple lowercase SQL names, such as user_id or public.notes.');
  return '"' + value + '"';
};
export function validate(p) {
  if (p?.version !== 1 || typeof p.table !== 'string' || p.table.split('.').length !== 2)
    throw Error('Use a version 1 plan and a schema.table name, such as public.notes.');
  p.table.split('.').forEach(name);
  if (
    !p.extra ||
    Array.isArray(p.extra) ||
    typeof p.extra !== 'object' ||
    Object.values(p.extra).some(
      (v) => v !== null && !['string', 'number', 'boolean'].includes(typeof v),
    )
  )
    throw Error('Extra fields must be a JSON object containing simple values.');
  const cols = [p.id, p.owner, p.field, ...Object.keys(p.extra)];
  cols.forEach(name);
  if (new Set(cols).size !== cols.length) throw Error('Each column must have a different name.');
  for (const key of Object.keys(actors)) {
    const row = p.expect?.[key];
    if (!Array.isArray(row) || row.length !== 4 || row.some((v) => typeof v !== 'boolean'))
      throw Error('Each person needs four true or false expectations.');
  }
  return p;
}

export function buildCases(p) {
  validate(p);
  const table = p.table.split('.').map(name).join('.');
  const id = name(p.id),
    field = name(p.field),
    owner = name(p.owner);
  const keys = [id, owner, field, ...Object.keys(p.extra).map(name)];
  const insert = `insert into ${table} (${keys.join(', ')}) values (${keys.map((_, i) => '$' + (i + 1)).join(', ')})`;
  const values = (key) => [key, users.owner, 'Sample', ...Object.values(p.extra)];
  const statements = [
    [`select ${field} from ${table} where ${id}=$1`, [uuid(10)]],
    [insert, values(uuid(11))],
    [`update ${table} set ${field}=$2 where ${id}=$1`, [uuid(10), 'Revised']],
    [`delete from ${table} where ${id}=$1`, [uuid(10)]],
  ];
  const items = Object.keys(actors).flatMap((key) =>
    statements.map(([sql, args], i) => ({
      key,
      actor: actors[key],
      action: actions[i],
      expected: p.expect[key][i],
      sql,
      args,
    })),
  );
  return { table, insert, seed: values(uuid(10)), items, id, field, owner };
}

// Extra attempts for an edit or delete that looked blocked. The fixture holds one row,
// so a statement without a filter can only touch that row.
export function followUps(spec, c, userId) {
  const { table, field, owner } = spec;
  const note = ' without naming a row';
  const why =
    'The write rule allows this, even though a request naming the row was blocked by the read rule.';
  if (c.action === 'Delete')
    return [{ kind: 'broad', sql: `delete from ${table}`, args: [], note, why }];
  if (c.action !== 'Edit') return [];
  const list = [
    { kind: 'broad', sql: `update ${table} set ${field}=$1`, args: ['Revised'], note, why },
  ];
  if (userId && c.key !== 'owner')
    list.push({
      kind: 'claim',
      sql: `update ${table} set ${owner}=$1, ${field}=$2`,
      args: [userId, 'Revised'],
      note: ' by taking ownership',
      why: 'The write rule lets this person make the row their own and then change it.',
    });
  return list;
}

export function explain(c, actual) {
  const person =
    c.actor === 'Other member'
      ? 'Another member'
      : c.actor === 'Owner'
        ? 'The owner'
        : c.actor === 'Admin'
          ? 'An admin'
          : 'A signed-out visitor';
  const verb = {
    Read: 'read the owner’s row',
    Create: 'create a row for the owner',
    Edit: 'edit the owner’s row',
    Delete: 'delete the owner’s row',
  }[c.action];
  const ok = actual === c.expected;
  return (
    person +
    (actual ? ' could ' : ' could not ') +
    (c.actor === 'Owner'
      ? verb.replace('the owner’s row', 'their own row').replace('for the owner', 'for themselves')
      : verb) +
    '. ' +
    (ok
      ? 'This matches your plan.'
      : actual
        ? 'Your plan says this should be blocked. Confirm the intended access with the project owner.'
        : 'Your plan allows this. Check the role, table privileges and policy conditions in your example.')
  );
}

export async function evaluate(db, plan, setup) {
  const spec = buildCases(plan);
  if (typeof setup !== 'string' || !setup.trim())
    throw Error('Add the table definition, grants and policies first.');
  if (setup.length > 250000) throw Error('Use a focused SQL example under 250,000 characters.');
  let stage = 'Prepare the local database';
  try {
    await db.exec(boot);
    stage = 'Load the SQL example';
    await db.exec(setup);
    stage = 'Check the selected table';
    const status = (
      await db.query(`select relrowsecurity,relkind from pg_class where oid=$1::regclass`, [
        spec.table,
      ])
    ).rows[0];
    if (status?.relkind !== 'r') throw Error('Choose a regular table.');
    if (!status.relrowsecurity)
      throw Error('Enable row-level security on the example table before testing.');
    stage = 'Add the fictional row. Check required columns, sample values and foreign keys';
    await db.query(spec.insert, spec.seed);
    const readback = async (key) =>
      (
        await db.query(
          `select ${spec.owner} as who,${spec.field} as value from ${spec.table} where ${spec.id}=$1`,
          [key],
        )
      ).rows;
    const exact = (rows, value, who = users.owner) =>
      rows.length === 1 && rows[0].who === who && rows[0].value === value;
    if (!exact(await readback(uuid(10)), 'Sample') || (await readback(uuid(11))).length)
      throw Error('Use an empty fixture that preserves the example IDs, owner and text.');
    const results = [];
    for (const c of spec.items) {
      const role = c.key === 'guest' ? 'anon' : 'authenticated';
      const claims = {
        role,
        sub: users[c.key],
        email: c.key + '@example.invalid',
        aud: 'authenticated',
        aal: 'aal1',
        app_metadata: { role: c.key === 'admin' ? 'admin' : 'member' },
      };
      if (!claims.sub) {
        delete claims.sub;
        delete claims.email;
        delete claims.aud;
        delete claims.aal;
        delete claims.app_metadata;
      }
      stage = 'Set the role for ' + c.actor;
      // Every attempt gets its own transaction, which is always rolled back.
      const attempt = async (sql, args, kind) => {
        await db.exec('begin');
        try {
          await db.exec('set local role ' + role);
          await db.query(
            "select set_config('request.jwt.claims',$1,true), set_config('request.jwt.claim.sub',$2,true)",
            [JSON.stringify(claims), claims.sub || ''],
          );
          const active = await db.query(
            'select row_security_active($1::regclass) as active, current_user as who',
            [spec.table],
          );
          if (!active.rows[0].active || active.rows[0].who !== role)
            throw Error('The test role must be subject to row-level security.');
          let actual, detail;
          try {
            const r = await db.query(sql, args);
            const count = c.action === 'Read' ? r.rows.length : r.affectedRows;
            if (count !== 0 && count !== 1) throw Error('Expected zero or one row.');
            actual = count === 1;
            detail =
              count +
              ' ' +
              (count === 1 ? 'row' : 'rows') +
              (c.action === 'Read' ? ' read' : ' changed');
          } catch (err) {
            // A trigger that refuses to change the owner is a deliberate block.
            const guarded = kind === 'claim' && err.code === 'P0001';
            if (err.code !== '42501' && !guarded)
              return {
                status: 'error',
                detail: err.code || 'Setup',
                message: 'Could not evaluate this rule. ' + err.message,
              };
            return {
              actual: false,
              detail: guarded ? 'Stopped by a trigger (P0001)' : 'Permission denied (42501)',
            };
          }
          if (c.action !== 'Read') {
            await db.exec('reset role');
            const rows = await readback(c.action === 'Create' ? uuid(11) : uuid(10));
            const exists = c.action === 'Create' ? actual : !(c.action === 'Delete' && actual);
            const text = c.action === 'Edit' && actual ? 'Revised' : 'Sample';
            const who = kind === 'claim' && actual ? users[c.key] : users.owner;
            if (exists ? !exact(rows, text, who) : rows.length !== 0)
              return {
                status: 'error',
                detail: 'Readback',
                message:
                  'Stored values differed from the expected write. Check for triggers or transformed fields.',
              };
          }
          return { actual, detail };
        } finally {
          await db.exec('rollback');
        }
      };
      let used = c;
      let outcome = await attempt(c.sql, c.args, 'row');
      // PostgreSQL also applies read rules to a write that names a row. A blocked write may
      // therefore only mean "could not see it", so repeat it without naming the row.
      for (const extra of followUps(spec, c, users[c.key])) {
        if (outcome.status === 'error' || outcome.actual) break;
        outcome = await attempt(extra.sql, extra.args, extra.kind);
        if (outcome.actual) outcome.detail += extra.note;
        if (outcome.actual || outcome.status === 'error') used = extra;
      }
      const shown = { ...c, sql: used.sql, args: used.args };
      // A missing table permission (grant) stops a request before any rule is checked.
      let lacking = '';
      if (outcome.status !== 'error' && !outcome.actual && /42501/.test(outcome.detail)) {
        const priv = { Read: 'SELECT', Create: 'INSERT', Edit: 'UPDATE', Delete: 'DELETE' }[c.action];
        const g = (
          await db.query(
            `select has_table_privilege($1,$2::regclass,$3)` +
              (priv === 'DELETE' ? '' : ` or has_any_column_privilege($1,$2::regclass,$3)`) +
              ` as ok, exists(select 1 from pg_policy p where p.polrelid=$2::regclass and p.polpermissive
                 and p.polcmd in ($4,'*') and (0=any(p.polroles) or (select oid from pg_roles where rolname=$1)=any(p.polroles))) as rule`,
            [role, spec.table, priv, { Read: 'r', Create: 'a', Edit: 'w', Delete: 'd' }[c.action]],
          )
        ).rows[0];
        if (!g.ok) {
          outcome.grant = false;
          outcome.detail = 'No table permission (42501)';
          lacking =
            ` This was stopped because the ${role} role has no ${priv} permission (grant) on the table, before any rule was checked.` +
            (g.rule ? ' A rule exists for this, but it cannot take effect without that permission.' : '');
        }
      }
      if (outcome.status === 'error') {
        results.push({ ...shown, ...outcome });
        continue;
      }
      results.push({
        ...shown,
        ...outcome,
        status: outcome.actual === c.expected ? 'pass' : 'mismatch',
        message: explain(c, outcome.actual) + (used.why ? ' ' + used.why : '') + lacking,
      });
    }
    return results;
  } catch (e) {
    throw Error(stage + ' — ' + e.message);
  }
}
