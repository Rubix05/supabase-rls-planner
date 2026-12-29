// Two-account test. Every table gets one made-up row per account, linked together the way
// the project's own foreign keys say. One account then tries to reach the other's rows.
// A table whose membership explains wide access (a staff list) is found by removing the
// first account from it and seeing whether the access goes away.
import { users } from './engine.mjs';

const unique = (items) => [...new Set(items)];
const quote = (name) => '"' + name.replaceAll('"', '""') + '"';
const worlds = {
  a: { n: 1, uid: users.owner, email: 'owner@example.invalid' },
  b: { n: 2, uid: users.member, email: 'member@example.invalid' },
  c: { n: 3, uid: users.admin, email: 'admin@example.invalid' },
};
const userColumn = /(^|_)(user|owner|member|profile|author|creator|created_by|uid)(_id)?$/i;
const scope = `n.nspname not like 'pg\\_%' and n.nspname not in ('information_schema','auth','storage','extensions','cron')`;

function hex12(text) {
  let h = 0n;
  for (const ch of text) h = (h * 131n + BigInt(ch.codePointAt(0))) % 0xffffffffffffn;
  return h.toString(16).padStart(12, '0');
}
// A plausible value for a column that must be filled and has no default.
function invent(t, col, w) {
  const { n } = worlds[w];
  const type = col.base;
  if (col.labels.length) return col.labels[0];
  if (col.category === 'A') return '{}';
  if (type === 'uuid') return `${n}0000000-0000-4000-8000-${hex12(t.name + '.' + col.name)}`;
  if (/^(text|character|citext|"char"|name)/.test(type)) {
    const limit = /\((\d+)\)/.exec(type)?.[1];
    const value = /mail/i.test(col.name)
      ? `${w}@example.invalid`
      : /phone|mobile/i.test(col.name)
        ? `555010${n}`
        : `sample ${w}`;
    return limit && Number(limit) < value.length ? w.repeat(Math.max(1, Number(limit))) : value;
  }
  if (/^(smallint|integer|bigint|numeric|real|double|money)/.test(type)) return String(n);
  if (type === 'boolean') return 'false';
  if (type === 'date') return `2026-01-0${n}`;
  if (/^timestamp/.test(type)) return `2026-01-0${n} 12:00:00+00`;
  if (/^time/.test(type)) return '12:00:00';
  if (type === 'interval') return '1 hour';
  if (type === 'json' || type === 'jsonb') return '{}';
  if (type === 'bytea') return '\\x00';
  return undefined;
}

async function readCatalog(db) {
  const tables = (
    await db.query(`
      select c.oid::int as oid, n.nspname || '.' || c.relname as name, n.nspname::text as schema, c.relname::text as rel
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where c.relkind = 'r' and ${scope} order by 2`)
  ).rows;
  const authUsers = (await db.query(`select 'auth.users'::regclass::oid::int as oid`)).rows[0].oid;
  for (const t of tables) {
    t.sql = quote(t.schema) + '.' + quote(t.rel);
    t.columns = (
      await db.query(
        `select a.attname::text as name, a.attnum::int as num, format_type(a.atttypid, a.atttypmod) as type,
                case when ty.typtype = 'd' then format_type(ty.typbasetype, ty.typtypmod) else format_type(a.atttypid, a.atttypmod) end as base,
                a.attnotnull as required, a.atthasdef as "hasDefault", a.attgenerated <> '' as generated,
                a.attidentity::text as identity, ty.typcategory::text as category,
                array(select e.enumlabel::text from pg_enum e where e.enumtypid = a.atttypid order by e.enumsortorder) as labels,
                has_column_privilege('authenticated', a.attrelid, a.attnum, 'UPDATE') as "signedEdit",
                has_column_privilege('anon', a.attrelid, a.attnum, 'UPDATE') as "anonEdit"
         from pg_attribute a join pg_type ty on ty.oid = a.atttypid
         where a.attrelid = $1::oid and a.attnum > 0 and not a.attisdropped order by a.attnum`,
        [t.oid],
      )
    ).rows;
    const cons = (
      await db.query(
        `select conname::text as name, contype::text as kind, conkey::int[] as cols, confrelid::int as target,
                confkey::int[] as refs, pg_get_constraintdef(oid) as def
         from pg_constraint where conrelid = $1::oid`,
        [t.oid],
      )
    ).rows;
    const byNum = new Map(t.columns.map((c) => [c.num, c]));
    t.pk = (cons.find((c) => c.kind === 'p')?.cols ?? []).map((n) => byNum.get(n));
    t.checks = cons.filter((c) => c.kind === 'c').map((c) => ({ ...c, cols: c.cols.map((n) => byNum.get(n)) }));
    t.unique = new Set(
      (
        await db.query(
          `select unnest(indkey::int[]) as num from pg_index where indrelid = $1::oid and indisunique`,
          [t.oid],
        )
      ).rows.map((r) => r.num),
    );
    t.links = [];
    for (const fk of cons.filter((c) => c.kind === 'f'))
      fk.cols.forEach((n, i) =>
        t.links.push({ col: byNum.get(n), target: fk.target, ref: fk.refs[i], toUser: fk.target === authUsers }),
      );
  }
  const byOid = new Map(tables.map((t) => [t.oid, t]));
  // Columns the project's own rules compare with the signed-in person.
  const rules = (
    await db.query(
      `select polrelid::int as oid, coalesce(pg_get_expr(polqual, polrelid), '') || ' ' || coalesce(pg_get_expr(polwithcheck, polrelid), '') as text from pg_policy`,
    )
  ).rows;
  const who = String.raw`\(*\s*(?:SELECT\s+)?\(*\s*auth\.uid\(\)(?:\s+AS\s+\w+)?\)*(?:::\w+)?`;
  const mail = String.raw`\(*\s*(?:SELECT\s+)?\(*\s*(?:auth\.email\(\)|\(?auth\.jwt\(\)\s*->>\s*'email'(?:::text)?\)?)(?:\s+AS\s+\w+)?\)*(?:::\w+)?`;
  const col = String.raw`\(*(?:\w+\.)?"?(\w+)"?\)*(?:::\w+)?`;
  const grab = (text, pattern) => [...text.matchAll(new RegExp(pattern, 'gi'))].map((m) => m[1]);
  for (const t of tables) {
    const text = rules.filter((r) => r.oid === t.oid).map((r) => r.text).join(' ');
    const names = new Set(t.columns.map((c) => c.name));
    const keep = (list) => new Set(list.filter((n) => names.has(n)));
    t.uidCols = keep([...grab(text, col + String.raw`\s*=\s*` + who), ...grab(text, who + String.raw`\s*=\s*` + col)]);
    t.mailCols = keep([...grab(text, col + String.raw`\s*=\s*` + mail), ...grab(text, mail + String.raw`\s*=\s*` + col)]);
    t.listCols = keep(grab(text, who + String.raw`\s*=\s*ANY\s*` + col));
  }
  for (const t of tables) {
    for (const l of t.links)
      if (!l.toUser) l.refName = byOid.get(l.target)?.columns.find((c) => c.num === l.ref)?.name;
    const linked = new Set(t.links.map((l) => l.col.name));
    t.userCols = t.columns.filter(
      (c) =>
        t.links.some((l) => l.toUser && l.col === c) ||
        t.uidCols.has(c.name) ||
        (c.base === 'uuid' && !linked.has(c.name) && userColumn.test(c.name)),
    );
    t.direct =
      t.links.some((l) => l.toUser) ||
      t.columns.some((c) => c.base === 'uuid' && !linked.has(c.name) && userColumn.test(c.name)) ||
      t.uidCols.size + t.mailCols.size + t.listCols.size > 0;
  }
  return { tables, byOid };
}

export async function checkAccounts(db) {
  const { tables, byOid } = await readCatalog(db);
  const rows = { a: new Map(), b: new Map(), c: new Map() };
  const skipped = [];
  const emailOf = (uid) => Object.values(worlds).find((w) => w.uid === uid)?.email;
  // Extra sign-in claims for account A while a claim is being explored.
  let extra = null;
  const claims = (role, uid) => {
    if (role === 'anon') return { role };
    const base = { role, sub: uid, email: emailOf(uid), aud: 'authenticated', app_metadata: { role: 'member' } };
    if (!extra || uid !== worlds.a.uid) return base;
    return extra.parent ? { ...base, [extra.parent]: { ...(base[extra.parent] ?? {}), [extra.key]: extra.value } } : { ...base, [extra.key]: extra.value };
  };
  // Inside an open transaction: act as a role, then undo everything that happened.
  let mark = 0;
  const asRole = async (role, uid, work, pre = '') => {
    const name = 'p' + ++mark;
    await db.exec('savepoint ' + name);
    try {
      if (pre) await db.exec(pre);
      await db.exec('set local role ' + role);
      await db.query(
        "select set_config('request.jwt.claims',$1,true), set_config('request.jwt.claim.sub',$2,true)",
        [JSON.stringify(claims(role, uid)), uid || ''],
      );
      return await work();
    } catch (e) {
      return { failed: e };
    } finally {
      await db.exec('rollback to savepoint ' + name);
    }
  };

  // Build and insert one row. `run` decides who performs the insert.
  // `as` is the account the row should belong to, when that differs from the values used.
  async function fill(t, w, run, parents = rows[w], as = w, keep = true) {
    const { uid, email } = worlds[as];
    const values = new Map();
    const linkedCols = new Map(t.links.map((l) => [l.col.name, l]));
    for (const col of t.columns) {
      if (col.generated || col.identity === 'a') continue;
      const link = linkedCols.get(col.name);
      if (link?.toUser || t.uidCols.has(col.name)) values.set(col, uid);
      else if (t.mailCols.has(col.name)) values.set(col, email);
      else if (t.listCols.has(col.name)) values.set(col, `{${uid}}`);
      else if (link) {
        const parent = link.target === t.oid ? null : parents.get(link.target);
        if (parent) values.set(col, parent[link.refName]);
        else if (col.required && link.target !== t.oid)
          throw Error(`needs a row in ${byOid.get(link.target)?.name ?? 'another table'}, which could not be filled`);
      } else if (col.base === 'uuid' && userColumn.test(col.name)) values.set(col, uid);
      else if (!col.hasDefault && !col.identity && col.required) {
        const made = invent(t, col, w);
        if (made === undefined) throw Error(`cannot make up a value for "${col.name}" (${col.type})`);
        values.set(col, made);
      }
    }
    const tried = new Map();
    for (let attempt = 0; attempt < 16; attempt++) {
      const cols = [...values.keys()];
      const sql = cols.length
        ? `insert into ${t.sql} as x (${cols.map((c) => quote(c.name)).join(', ')}) values (${cols
            .map((c, i) => `$${i + 1}::${c.type}`)
            .join(', ')})${keep ? ' returning to_jsonb(x.*) as j' : ''}`
        : `insert into ${t.sql} as x default values${keep ? ' returning to_jsonb(x.*) as j' : ''}`;
      const params = cols.map((c) => {
        const v = values.get(c);
        return v === null || v === undefined ? null : typeof v === 'object' ? JSON.stringify(v) : String(v);
      });
      const out = await run(sql, params);
      const e = out?.failed;
      if (!e) return keep ? out.rows[0].j : {};
      if (e.code === '23514') {
        const check = t.checks.find((c) => c.name === e.constraint) ?? t.checks.find((c) => e.message.includes('"' + c.name + '"'));
        const options = check
          ? [...check.def.matchAll(/'((?:[^']|'')*)'/g)].map((m) => m[1].replaceAll("''", "'")).concat(
              [...check.def.matchAll(/(?<![\w.'])(-?\d+(?:\.\d+)?)(?![\w'])/g)].map((m) => m[1]),
            )
          : [];
        let changed = false;
        for (const col of check?.cols ?? []) {
          if (col.generated || linkedCols.has(col.name)) continue;
          const used = tried.get(col) ?? tried.set(col, new Set()).get(col);
          const numeric = /^(smallint|integer|bigint|numeric|real|double)/.test(col.base);
          const next = options.find((o) => !used.has(o) && (!numeric || /^-?\d+(\.\d+)?$/.test(o)));
          if (next === undefined) continue;
          used.add(next);
          values.set(col, next);
          changed = true;
          break;
        }
        if (changed) continue;
        throw Error(`could not make up values that pass the check "${check?.name ?? 'unknown'}"`);
      }
      if (e.code === '23502') {
        const col = t.columns.find((c) => c.name === e.column) ?? t.columns.find((c) => e.message.includes('"' + c.name + '"'));
        const made = col && !values.has(col) ? invent(t, col, w) : undefined;
        if (made !== undefined) {
          values.set(col, made);
          continue;
        }
      }
      throw e;
    }
    throw Error('could not make up a row that passes its checks');
  }

  // Parents before children, so each row can point at its own account's parent row.
  const order = [];
  const left = new Set(tables);
  while (left.size) {
    const ready = [...left].filter((t) =>
      t.links.every((l) => l.toUser || l.target === t.oid || !byOid.has(l.target) || !left.has(byOid.get(l.target))),
    );
    for (const t of ready.length ? ready : [[...left][0]]) {
      order.push(t);
      left.delete(t);
    }
  }
  const direct = async (sql, params) => {
    try {
      return await db.query(sql, params);
    } catch (e) {
      return { failed: e };
    }
  };
  // Triggers are paused while filling, so side effects such as emails or audit rows do not fire.
  await db.exec(`set session_replication_role = replica`);
  try {
    for (const t of order) {
      try {
        for (const w of ['a', 'b']) rows[w].set(t.oid, await fill(t, w, direct));
      } catch (e) {
        if (rows.a.has(t.oid)) {
          rows.a.delete(t.oid);
          await db.exec(`delete from ${t.sql}`).catch(() => {});
        }
        skipped.push({ table: t.name, reason: (e.message || 'could not be filled').split('\n')[0].slice(0, 160) });
      }
    }
  } finally {
    await db.exec(`set session_replication_role = origin`);
  }

  // Tables tied to an account: directly, or through a chain of foreign keys.
  const owned = new Set(tables.filter((t) => t.direct));
  for (let grew = true; grew; ) {
    grew = false;
    for (const t of tables)
      if (!owned.has(t) && t.links.some((l) => !l.toUser && owned.has(byOid.get(l.target)))) {
        owned.add(t);
        grew = true;
      }
  }
  const testable = [];
  for (const t of [...owned].sort((x, y) => (x.name < y.name ? -1 : 1))) {
    if (!rows.b.has(t.oid)) continue;
    if (!t.pk.length) skipped.push({ table: t.name, reason: 'has no primary key' });
    else testable.push(t);
  }
  const where = (t, row, from = 1) => ({
    sql: t.pk.map((c, i) => `${quote(c.name)} = $${i + from}::${c.type}`).join(' and '),
    args: t.pk.map((c) => String(row[c.name])),
  });
  // What can this actor do to that row? Must be called inside an open transaction.
  async function reach(role, uid, t, row, victim, own = null) {
    const acts = [];
    const w = where(t, row);
    const seen = await asRole(role, uid, () => db.query(`select 1 from ${t.sql} where ${w.sql}`, w.args));
    if (seen?.rows?.length) acts.push('view');
    // Writing back a fixed value avoids reading the old one, which would need read access.
    const can = (c) => !c.generated && c.identity !== 'a' && (role === 'anon' ? c.anonEdit : c.signedEdit);
    const plainType = (c) => c.category !== 'A' && !/^json/.test(c.base);
    const fk = new Set(t.links.map((l) => l.col));
    const col =
      t.columns.find((c) => can(c) && plainType(c) && !t.unique.has(c.num) && !fk.has(c)) ??
      t.columns.find((c) => can(c) && plainType(c) && !t.unique.has(c.num)) ??
      t.columns.find((c) => can(c) && plainType(c));
    if (col) {
      const stamp = async () => (await db.query(`select xmin::text as x from ${t.sql} where ${w.sql}`, w.args)).rows[0]?.x;
      const before = await stamp();
      const value = row[col.name] === null || row[col.name] === undefined ? null : String(row[col.name]);
      const n = t.pk.length + 1;
      for (const [sql, args] of [
        [`update ${t.sql} set ${quote(col.name)} = $${n}::${col.type} where ${w.sql}`, [...w.args, value]],
        [`update ${t.sql} set ${quote(col.name)} = $1::${col.type}`, [value]],
      ]) {
        const changed = await asRole(role, uid, async () => {
          await db.query(sql, args);
          await db.exec('reset role');
          return (await stamp()) !== before;
        });
        if (changed === true) {
          acts.push('edit');
          break;
        }
      }
    }
    for (const [sql, args] of [[`delete from ${t.sql} where ${w.sql}`, w.args], [`delete from ${t.sql}`, []]]) {
      const gone = await asRole(role, uid, async () => {
        await db.query(sql, args);
        await db.exec('reset role');
        return (await db.query(`select 1 from ${t.sql} where ${w.sql}`, w.args)).rows.length === 0;
      });
      if (gone === true) {
        acts.push('delete');
        break;
      }
    }
    // A new row that carries the other account's links.
    const made = await fill(t, 'c', (sql, params) => asRole(role, uid, () => db.query(sql, params)), rows[victim], victim, false).then(
      () => true,
      () => false,
    );
    if (made) acts.push('create');
    const person = t.userCols.find((c) => !c.generated && c.signedEdit);
    if (uid && person) {
      const holder = async (r) =>
        (await db.query(`select ${quote(person.name)}::text as v from ${t.sql} where ${where(t, r).sql}`, where(t, r).args)).rows[0]?.v;
      const set = `update ${t.sql} set ${quote(person.name)} = $1::${person.type}`;
      // Make the other account's row mine.
      for (const [sql, args] of [[`${set} where ${where(t, row, 2).sql}`, [uid, ...w.args]], [set, [uid]]]) {
        const taken = await asRole(role, uid, async () => {
          await db.query(sql, args);
          await db.exec('reset role');
          return (await holder(row)) === uid;
        });
        if (taken === true) {
          acts.push('take over');
          break;
        }
      }
      // Hand my own row to the other account.
      if (own && !made) {
        const target = worlds[victim].uid;
        for (const [sql, args] of [[`${set} where ${where(t, own, 2).sql}`, [target, ...where(t, own).args]], [set, [target]]]) {
          const moved = await asRole(role, uid, async () => {
            await db.query(sql, args);
            await db.exec('reset role');
            return (await holder(own)) === target;
          });
          if (moved === true) {
            acts.push('create');
            break;
          }
        }
      }
    }
    return acts;
  }
  // Run a block in a transaction that is always undone. `leave` lists tables to take account A out of.
  async function world(leave, work) {
    await db.exec('begin');
    try {
      if (leave.length) {
        await db.exec(`set local session_replication_role = replica`);
        for (const t of leave) {
          const w = where(t, rows.a.get(t.oid));
          await db.query(`delete from ${t.sql} where ${w.sql}`, w.args);
        }
        await db.exec(`set local session_replication_role = origin`);
      }
      return await work();
    } finally {
      await db.exec('rollback');
    }
  }
  const crossing = (leave, only = testable) =>
    world(leave, async () => {
      const found = new Map();
      for (const t of only) {
        if (leave.includes(t)) continue;
        const acts = await reach('authenticated', worlds.a.uid, t, rows.b.get(t.oid), 'b', rows.a.get(t.oid));
        if (acts.length) found.set(t, acts);
      }
      return found;
    });

  const first = await crossing([]);
  const lists = [];
  if (first.size) {
    for (const t of tables.filter((x) => x.direct && x.pk.length && rows.a.has(x.oid))) {
      const after = await crossing([t], [...first.keys()]);
      const reachOut = [];
      for (const [target, acts] of first) {
        if (target === t) continue;
        const lost = acts.filter((a) => !(after.get(target) ?? []).includes(a));
        if (lost.length) reachOut.push({ table: target.name, acts: lost });
      }
      if (reachOut.length) lists.push({ table: t, name: t.name, reach: reachOut, selfJoin: false });
    }
  }
  // Control: can an account see its own row? If not, "blocked" says less.
  const ownVisible = await world(lists.map((l) => l.table), async () => {
    let n = 0;
    for (const t of testable) {
      if (lists.some((l) => l.table === t)) continue;
      const w = where(t, rows.a.get(t.oid));
      const seen = await asRole('authenticated', worlds.a.uid, () => db.query(`select 1 from ${t.sql} where ${w.sql}`, w.args));
      if (seen?.rows?.length) n++;
    }
    return n;
  });
  const leaks = [];
  const plain = lists.length ? await crossing(lists.map((l) => l.table)) : first;
  const others = tables.filter((t) => !owned.has(t) && t.pk.length && rows.b.has(t.oid));
  const functions = [];
  await world([], async () => {
    // Every filled table: a signed-out visitor, then a signed-in person who has no rows anywhere.
    for (const t of [...testable, ...others].sort((x, y) => (x.name < y.name ? -1 : 1))) {
      const tied = owned.has(t);
      const anon = await reach('anon', null, t, rows.a.get(t.oid), 'a');
      const anyone = (await reach('authenticated', worlds.c.uid, t, rows.a.get(t.oid), 'a')).filter((a) => !anon.includes(a));
      const account = (plain.get(t) ?? []).filter((a) => !anon.includes(a) && !anyone.includes(a));
      if (anon.length) leaks.push({ table: t.name, who: 'anon', acts: anon, tied });
      if (anyone.length) leaks.push({ table: t.name, who: 'anyone', acts: anyone, tied });
      if (account.length) leaks.push({ table: t.name, who: 'account', acts: account, tied });
    }
    // Can a signed-in person with no special standing add themselves to a staff list?
    for (const l of lists) {
      try {
        await fill(l.table, 'c', (sql, params) => asRole('authenticated', worlds.c.uid, () => db.query(sql, params)), rows.a, 'c', false);
        l.selfJoin = true;
      } catch {
        l.selfJoin = false;
      }
    }
    // Functions that skip row rules and return rows without needing any input: call them as a stranger.
    const callable = (
      await db.query(`
        select n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' as name,
               quote_ident(n.nspname) || '.' || quote_ident(p.proname) as call,
               (select c.oid::int from pg_class c where c.reltype = p.prorettype) as returns,
               has_schema_privilege('anon', n.oid, 'USAGE') and has_function_privilege('anon', p.oid, 'EXECUTE') as anon,
               has_schema_privilege('authenticated', n.oid, 'USAGE') and has_function_privilege('authenticated', p.oid, 'EXECUTE') as signed
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where p.prokind = 'f' and p.prosecdef and p.proretset and p.pronargs - p.pronargdefaults = 0 and ${scope} order by 1`)
    ).rows;
    for (const f of callable)
      for (const [role, uid, allowed] of [['anon', null, f.anon], ['authenticated', worlds.c.uid, f.signed]]) {
        if (!allowed) continue;
        const out = await asRole(role, uid, () => db.query(`select count(*)::int as n from ${f.call}()`));
        if (out?.rows?.[0]?.n > 0) {
          functions.push({ name: f.name, who: role === 'anon' ? 'anon' : 'anyone', rows: out.rows[0].n, tied: owned.has(byOid.get(f.returns)) });
          break;
        }
      }
  });
  // Functions that skip row rules and need input. One ordinary account calls each with the
  // other account's IDs. If it then changes, deletes or returns that account's rows, the
  // function did not check who was calling.
  const calls = { tried: [], skipped: [] };
  const acted = [];
  const needInput = (
    await db.query(`
      select n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' as name,
             quote_ident(n.nspname) || '.' || quote_ident(p.proname) as call,
             p.proretset as many, format_type(p.prorettype, null) as returns,
             exists(select 1 from pg_class c where c.reltype = p.prorettype) as rowtype,
             (select coalesce(json_agg(json_build_object(
                'name', coalesce(p.proargnames[i], ''), 'type', format_type(p.proargtypes[i - 1], null),
                'labels', array(select e.enumlabel::text from pg_enum e where e.enumtypid = p.proargtypes[i - 1] order by e.enumsortorder)) order by i), '[]'::json)
              from generate_series(1, p.pronargs - p.pronargdefaults) i) as args,
             has_schema_privilege('anon', n.oid, 'USAGE') and has_function_privilege('anon', p.oid, 'EXECUTE') as anon,
             has_schema_privilege('authenticated', n.oid, 'USAGE') and has_function_privilege('authenticated', p.oid, 'EXECUTE') as signed
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where p.prokind = 'f' and p.prosecdef and p.prorettype <> 'trigger'::regtype
        and p.pronargs - p.pronargdefaults > 0 and ${scope} order by 1`)
  ).rows;
  const seeded = tables.filter((t) => t.pk.length && rows.b.has(t.oid));
  const idOf = (t, kind) =>
    t.pk.length === 1 && (kind === 'uuid' ? t.pk[0].base === 'uuid' : /^(smallint|integer|bigint)/.test(t.pk[0].base)) ? String(rows.b.get(t.oid)[t.pk[0].name]) : null;
  // Values to try for one argument, most likely first.
  const guesses = (arg) => {
    const type = arg.type;
    const stem = arg.name.toLowerCase().replace(/^(p|in|arg|v)_/, '').replace(/_?(id|uuid)$/, '');
    const named = seeded.filter((t) => stem && [stem, stem + 's', stem + 'es', stem.replace(/y$/, 'ies')].includes(t.rel));
    if (arg.labels.length) return [arg.labels[0]];
    if (type === 'uuid') {
      const person = /user|owner|uid|member|person|target|who|account|profile|^$/.test(stem);
      return unique([
        ...named.map((t) => idOf(t, 'uuid')),
        ...(person || !named.length ? [worlds.b.uid] : []),
        ...seeded.map((t) => idOf(t, 'uuid')),
        worlds.b.uid,
      ].filter(Boolean)).slice(0, 5);
    }
    if (type === 'uuid[]') return guesses({ ...arg, type: 'uuid' }).map((id) => `{${id}}`);
    if (/^(smallint|integer|bigint)/.test(type)) return unique([...named.map((t) => idOf(t, 'int')), '1'].filter(Boolean));
    // An ID passed as text.
    if (/^(text|character|citext)/.test(type) && /(^|_)(id|uuid)$/i.test(arg.name)) return guesses({ ...arg, type: 'uuid' });
    if (/^(text|character|citext)/.test(type)) return [/mail/.test(stem) ? worlds.b.email : 'sample'];
    if (/^(numeric|real|double)/.test(type)) return ['1'];
    if (type === 'boolean') return ['true'];
    if (type === 'date') return ['2026-01-03'];
    if (/^timestamp/.test(type)) return ['2026-01-03 12:00:00+00'];
    if (type === 'json' || type === 'jsonb') return ['{}'];
    if (/\[\]$/.test(type)) return ['{}'];
    return null;
  };
  const snapshot = async () => {
    const out = new Map();
    for (const t of seeded) {
      const w = where(t, rows.b.get(t.oid));
      const row = (await db.query(`select xmin::text as x from ${t.sql} where ${w.sql}`, w.args)).rows[0];
      const n = (await db.query(`select count(*)::int as n from ${t.sql}`)).rows[0].n;
      out.set(t, { x: row?.x ?? null, n });
    }
    return out;
  };
  // Is this new row attached to account B, directly or through one of B's rows?
  const tiedToB = (t, row) =>
    t.userCols.some((c) => row[c.name] === worlds.b.uid) ||
    t.links.some((l) => !l.toUser && rows.b.get(l.target) && String(row[l.col.name]) === String(rows.b.get(l.target)[l.refName]));
  if (needInput.length)
    await world(lists.map((l) => l.table), async () => {
      const before = await snapshot();
      for (const f of needInput) {
        const options = f.args.map(guesses);
        if (options.some((o) => !o)) {
          calls.skipped.push({ name: f.name, reason: `no made-up value for a ${f.args[options.findIndex((o) => !o)].type} input` });
          continue;
        }
        calls.tried.push(f.name);
        // First guess for every input, then vary one input at a time.
        const vectors = [options.map((o) => o[0])];
        options.forEach((o, i) => o.slice(1).forEach((v) => vectors.length < 6 && vectors.push(options.map((x, j) => (j === i ? v : x[0])))));
        const list = f.args.map((a, i) => `$${i + 1}::${a.type}`).join(', ');
        const wantsData = f.many || f.rowtype || /^jsonb?$/.test(f.returns);
        // The same call with IDs that belong to nobody, to tell "about that account" from "always the same".
        const nobody = '00000000-0000-4000-8000-00000000dead';
        const blank = f.args.map((a, i) =>
          a.type === 'uuid' || (/^(text|character|citext)/.test(a.type) && /(^|_)(id|uuid)$/i.test(a.name))
            ? nobody
            : a.type === 'uuid[]'
              ? `{${nobody}}`
              : /^(smallint|integer|bigint)/.test(a.type)
                ? '999999'
                : options[i][0],
        );
        const plainValue = f.many || f.returns === 'boolean' || f.returns === 'void';
        const sql = f.many ? `select count(*)::int as n from ${f.call}(${list})` : `select ${f.call}(${list}) as v`;
        for (const [role, uid, allowed] of [['anon', null, f.anon], ['authenticated', worlds.a.uid, f.signed]]) {
          if (!allowed) continue;
          const effects = new Set();
          const empty = plainValue ? null : await asRole(role, uid, async () => JSON.stringify((await db.query(sql, blank)).rows[0]?.v ?? null));
          for (const values of vectors) {
            const attempt = async () => {
              const reply = await db.query(sql, values);
              await db.exec('reset role');
              const found = [];
              const got = reply.rows[0];
              if (f.many && got?.n > 0) found.push(`returned ${got.n} ${got.n === 1 ? 'row' : 'rows'} when given another account’s IDs`);
              else if (!plainValue && got?.v !== null && got?.v !== undefined && typeof empty === 'string' && JSON.stringify(got.v) !== empty && !['{}', '[]', '""'].includes(JSON.stringify(got.v)))
                found.push(
                  f.rowtype
                    ? 'returned 1 row when given another account’s IDs'
                    : wantsData
                      ? 'returned data when given another account’s IDs'
                      : 'returned a value that depends on another account’s data',
                );
              const after = await snapshot();
              for (const t of seeded) {
                const [b, a] = [before.get(t), after.get(t)];
                if (b.x !== null && a.x === null) found.push(`deleted another account’s row in ${t.name}`);
                else if (b.x !== a.x) found.push(`changed another account’s row in ${t.name}`);
                if (a.n > b.n) {
                  const known = [rows.a.get(t.oid), rows.b.get(t.oid)].filter(Boolean).map((r) => t.pk.map((c) => String(r[c.name])).join('|'));
                  const fresh = (await db.query(`select to_jsonb(x.*) as j from ${t.sql} x`)).rows.map((r) => r.j).filter((r) => !known.includes(t.pk.map((c) => String(r[c.name])).join('|')));
                  if (fresh.some((r) => tiedToB(t, r))) found.push(`added a row tied to another account in ${t.name}`);
                }
              }
              return found;
            };
            let out = await asRole(role, uid, attempt);
            // Stopped only because other rows point at the target? Try again without that link check,
            // since the same call succeeds whenever no such rows exist.
            if (out?.failed?.code === '23503') out = await asRole(role, uid, attempt, 'set local session_replication_role = replica');
            if (Array.isArray(out)) out.forEach((e) => effects.add(e));
          }
          if (effects.size) {
            const all = [...effects];
            acted.push({ name: f.name, who: role === 'anon' ? 'anon' : 'account', effects: all, level: all.some((e) => !e.startsWith('added') && !e.startsWith('returned a value')) ? 'high' : 'medium' });
            break;
          }
        }
      }
    });
  // Access granted by a sign-in claim. Read which claims the rules and functions look for,
  // give account A each one in turn, and see what it can then reach beyond an ordinary account.
  const sources = [
    ...(await db.query(`select coalesce(pg_get_expr(polqual, polrelid), '') || ' ' || coalesce(pg_get_expr(polwithcheck, polrelid), '') as text from pg_policy`)).rows,
    ...(await db.query(`select p.prosrc as text from pg_proc p join pg_namespace n on n.oid = p.pronamespace where p.prokind in ('f','p') and ${scope}`)).rows,
  ].map((r) => r.text).join('\n');
  const token = String.raw`(?:auth\.jwt\(\)|current_setting\(\s*'request\.jwt\.claims'[^)]*\)(?:\s*::\s*jsonb?)?)`;
  const path = String.raw`\s*\)*\s*(?:->\s*'(\w+)'(?:::text)?\s*\)*\s*)?->>\s*'(\w+)'(?:::text)?\s*\)*\s*`;
  const wanted = new Map();
  const note = (parent, key, value) => {
    if (!parent && key === 'role' && ['anon', 'authenticated', 'service_role'].includes(String(value))) return;
    if (!parent && ['sub', 'email', 'aud', 'exp', 'iat', 'session_id', 'phone'].includes(key)) return;
    if (parent && !['app_metadata', 'user_metadata'].includes(parent)) return;
    const name = `${parent ? parent + '.' : ''}${key} ${Array.isArray(value) ? 'contains ' + value[0] : '= ' + value}`;
    if (wanted.size < 6) wanted.set(name, { claim: name, parent: parent || null, key, value });
  };
  const listPath = String.raw`\s*\)*\s*(?:->\s*'(\w+)'(?:::text)?\s*\)*\s*)?->\s*'(\w+)'(?:::text)?\s*\)*\s*\?\s*'([^']+)'`;
  for (const m of sources.matchAll(new RegExp(token + listPath, 'gi'))) note(m[1], m[2], [m[3]]);
  for (const m of sources.matchAll(new RegExp(token + String.raw`\s*\)*\s*#>>\s*'\{(\w+),(\w+)\}'(?:::text\[\])?\s*\)*\s*=\s*'([^']+)'`, 'gi'))) note(m[1], m[2], m[3]);
  for (const m of sources.matchAll(new RegExp(token + path + String.raw`(?:=|<>|!=|IN\s*\(|=\s*ANY\s*\(\s*\(?\s*ARRAY\s*\[)\s*\(?\s*'([^']+)'`, 'gi'))) note(m[1], m[2], m[3]);
  for (const m of sources.matchAll(new RegExp(token + path + String.raw`::\s*bool`, 'gi'))) note(m[1], m[2], true);
  const claimsFound = [];
  for (const c of wanted.values()) {
    extra = c;
    let opened;
    try {
      opened = await crossing(lists.map((l) => l.table));
    } finally {
      extra = null;
    }
    const reachOut = [];
    for (const [t, acts] of opened) {
      const more = acts.filter((a) => !(plain.get(t) ?? []).includes(a));
      if (more.length) reachOut.push({ table: t.name, acts: more });
    }
    if (reachOut.length) claimsFound.push({ claim: c.claim, parent: c.parent, reach: reachOut });
  }
  return {
    tested: testable.map((t) => t.name),
    others: others.map((t) => t.name),
    functions,
    calls,
    acted,
    claims: claimsFound,
    ownVisible,
    skipped: skipped.sort((x, y) => (x.table < y.table ? -1 : 1)),
    lists: lists.map(({ name, reach, selfJoin }) => ({ name, reach, selfJoin })),
    leaks,
  };
}
