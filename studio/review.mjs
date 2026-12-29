// Shared by the offline app and CLI. A report contains no SQL, fixture values or error text.
const access = (x) => (x === true ? 'Allow' : x === false ? 'Block' : 'Error');
export function review(table, rows, before = null) {
  if (!rows.length || (before && before.length !== rows.length))
    throw Error('Incomplete test run.');
  const tests = rows.map((r, i) => {
    const old = before?.[i];
    if (old && (old.key !== r.key || old.action !== r.action || old.expected !== r.expected))
      throw Error('Runs must use the same test plan.');
    let change = '—';
    if (old) {
      if (old.status === 'error' || r.status === 'error') change = 'Inconclusive';
      else if (old.actual === r.actual) change = 'Unchanged';
      else change = r.actual ? 'Access gained' : 'Access removed';
    }
    return {
      actor: r.actor,
      action: r.action,
      expected: access(r.expected),
      before: old ? access(old.actual) : null,
      observed: access(r.actual),
      result: r.status,
      change,
    };
  });
  const count = (key, value) => tests.filter((t) => t[key] === value).length;
  const baseErrors = count('before', 'Error');
  const matched = count('result', 'pass');
  return {
    table,
    matched,
    total: tests.length,
    errors: count('result', 'error'),
    mismatches: count('result', 'mismatch'),
    baselineErrors: baseErrors,
    ok: matched === tests.length && !baseErrors,
    comparison: before
      ? {
          gained: count('change', 'Access gained'),
          removed: count('change', 'Access removed'),
          unchanged: count('change', 'Unchanged'),
          inconclusive: count('change', 'Inconclusive'),
        }
      : null,
    tests,
  };
}

export function markdown(r) {
  const lines = [
    '## Supabase RLS Planner · ' + r.table,
    '',
    r.matched + ' of ' + r.total + ' expectations matched the proposed rules.',
    '',
  ];
  if (r.comparison) {
    const c = r.comparison;
    lines.push(
      `**Access changes** · ${c.gained} gained · ${c.removed} removed · ${c.unchanged} unchanged · ${c.inconclusive} inconclusive`,
      '',
    );
  }
  lines.push(
    '| Person | Action | Expected | Before | Observed | Change | Result |',
    '|---|---|---|---|---|---|---|',
  );
  for (const t of r.tests)
    lines.push(
      '| ' +
        [t.actor, t.action, t.expected, t.before ?? '—', t.observed, t.change, t.result].join(
          ' | ',
        ) +
        ' |',
    );
  lines.push(
    '',
    'Local PostgreSQL simulation using fictional identities. Covers the specified examples only.',
    '',
  );
  return lines.join('\n');
}
export function junit(r) {
  // Labels come only from our fixed roles, operation names and validated table name.
  const cases = r.tests.map((t) => {
    const failure =
      t.result === 'error' || t.before === 'Error'
        ? '<error message="Inconclusive database check"/>'
        : t.result === 'mismatch'
          ? `<failure message="Expected ${t.expected}, observed ${t.observed}"/>`
          : '';
    return `  <testcase classname="${r.table}" name="${t.actor} / ${t.action}">${failure}</testcase>`;
  });
  const errors = cases.filter((s) => s.includes('<error')).length;
  const failures = cases.filter((s) => s.includes('<failure')).length;
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<testsuite name="Supabase RLS Planner" tests="${r.total}" failures="${failures}" errors="${errors}">`,
    ...cases,
    '</testsuite>',
    '',
  ].join('\n');
}

export function mergeSql(parts) {
  if (!parts.length) throw Error('Choose SQL files to import.');
  const ordered = [...parts].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  if (new Set(ordered.map((p) => p.name)).size !== ordered.length)
    throw Error('SQL filenames must be unique.');
  const sql = ordered
    .map((p, i) => {
      if (!/^[A-Za-z0-9_. -]+\.(sql|txt)$/i.test(p.name))
        throw Error('Use simple SQL filenames, such as 01_schema.sql.');
      return '-- File ' + (i + 1) + ' · ' + p.name + '\n' + p.text.trim() + '\n';
    })
    .join('\n');
  if (sql.length > 250000) throw Error('Combined setup must fit within 250,000 characters.');
  return sql;
}

export async function runPair(create, run, plan, sql, baseline, progress = () => {}) {
  const phase = async (text, label) => {
    progress(label);
    const db = await create();
    try {
      return await run(db, plan, text);
    } catch (e) {
      throw Error(label + ' — ' + e.message);
    } finally {
      await db.close();
    }
  };
  const before = baseline ? await phase(baseline, 'Before') : null;
  const rows = await phase(sql, baseline ? 'After' : 'Current');
  return { before, rows };
}
