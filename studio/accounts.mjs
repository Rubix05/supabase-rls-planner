// Two-account test. Every table gets one made-up row per account, linked together the way
// the project's own foreign keys say. One account then tries to reach the other's rows.
// A table whose membership explains wide access (a staff list) is found by removing the
// first account from it and seeing whether the access goes away.
import { users } from './engine.mjs';

const quote = (name) => '"' + name.replaceAll('"', '""') + '"';
const worlds = {
  a: { n: 1, uid: users.owner },
  b: { n: 2, uid: users.member },
  c: { n: 3, uid: users.admin },
};
const userColumn = /(^|_)(user|owner|member|profile|author|creator|created_by|uid)(_id)?$/i;
const scope = `n.nspname not like 'pg\\_%' and n.nspname not in ('information_schema','auth','storage','extensions')`;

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
    t.links = [];
    for (const fk of cons.filter((c) => c.kind === 'f'))
      fk.cols.forEach((n, i) =>
        t.links.push({ col: byNum.get(n), target: fk.target, ref: fk.refs[i], toUser: fk.target === authUsers }),
      );
  }
  const byOid = new Map(tables.map((t) => [t.oid, t]));
  for (const t of tables) {
    for (const l of t.links)
      if (!l.toUser) l.refName = byOid.get(l.target)?.columns.find((c) => c.num === l.ref)?.name;
    const linked = new Set(t.links.map((l) => l.col.name));
    t.direct =
      t.links.some((l) => l.toUser) ||
      t.columns.some((c) => c.base === 'uuid' && !linked.has(c.name) && userColumn.test(c.name));
  }
  return { tables, byOid };
}

export async function checkAccounts(db) {
  const { tables, byOid } = await readCatalog(db);
  const rows = { a: new Map(), b: new Map(), c: new Map() };
  const skipped = [];
  const claims = (role, uid) =>
    role === 'anon'
      ? { role }
      : { role, sub: uid, email: 'person@example.invalid', aud: 'authenticated', app_metadata: { role: 'member' } };
  // Inside an open transaction: act as a role, then undo everything that happened.
  let mark = 0;
  const asRole = async (role, uid, work) => {
    const name = 'p' + ++mark;
    await db.exec('savepoint ' + name);
    try {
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
  async function fill(t, w, run, parents = rows[w]) {
    const { uid } = worlds[w];
    const values = new Map();
    const linkedCols = new Map(t.links.map((l) => [l.col.name, l]));
    for (const col of t.columns) {
      if (col.generated || col.identity === 'a') continue;
      const link = linkedCols.get(col.name);
      if (link?.toUser) values.set(col, uid);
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
            .join(', ')}) returning to_jsonb(x.*) as j`
        : `insert into ${t.sql} as x default values returning to_jsonb(x.*) as j`;
      const params = cols.map((c) => {
        const v = values.get(c);
        return v === null || v === undefined ? null : typeof v === 'object' ? JSON.stringify(v) : String(v);
      });
      const out = await run(sql, params);
      const e = out?.failed;
      if (!e) return out.rows[0].j;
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
  async function reach(role, uid, t, row) {
    const acts = [];
    const w = where(t, row);
    const seen = await asRole(role, uid, () => db.query(`select 1 from ${t.sql} where ${w.sql}`, w.args));
    if (seen?.rows?.length) acts.push('view');
    const col =
      t.columns.find((c) => !c.generated && c.identity !== 'a' && !t.pk.includes(c) && (role === 'anon' ? c.anonEdit : c.signedEdit)) ??
      t.columns.find((c) => !c.generated && c.identity !== 'a' && (role === 'anon' ? c.anonEdit : c.signedEdit));
    if (col) {
      const stamp = async () => (await db.query(`select xmin::text as x from ${t.sql} where ${w.sql}`, w.args)).rows[0]?.x;
      const before = await stamp();
      const set = `update ${t.sql} set ${quote(col.name)} = ${quote(col.name)}`;
      for (const [sql, args] of [[`${set} where ${w.sql}`, w.args], [set, []]]) {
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
        const acts = await reach('authenticated', worlds.a.uid, t, rows.b.get(t.oid));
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
  for (const [t, acts] of plain) leaks.push({ table: t.name, who: 'account', acts });
  await world([], async () => {
    for (const t of testable) {
      const acts = await reach('anon', null, t, rows.a.get(t.oid));
      if (acts.length) leaks.push({ table: t.name, who: 'anon', acts });
    }
    // Can a signed-in person with no special standing add themselves to a staff list?
    for (const l of lists) {
      try {
        await fill(l.table, 'c', (sql, params) => asRole('authenticated', worlds.c.uid, () => db.query(sql, params)), rows.a);
        l.selfJoin = true;
      } catch {
        l.selfJoin = false;
      }
    }
  });
  return {
    tested: testable.map((t) => t.name),
    ownVisible,
    skipped: skipped.sort((x, y) => (x.table < y.table ? -1 : 1)),
    lists: lists.map(({ name, reach, selfJoin }) => ({ name, reach, selfJoin })),
    leaks,
  };
}
