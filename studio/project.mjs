import { validate, buildCases } from './engine.mjs';
export function target(p) {
  return JSON.stringify([
    p.table,
    p.id,
    p.owner,
    p.field,
    Object.entries(p.extra).sort(([a], [b]) => a.localeCompare(b)),
  ]);
}
export function snapshot(plan, rows) {
  return { target: target(plan), checks: rows.map((r) => [r.expected, r.actual ?? null]) };
}
export function compare(plan, rows, last) {
  if (!last || last.target !== target(plan)) return null;
  const word = (v) => (v === null ? 'error' : v ? 'allow' : 'block');
  return rows.flatMap((r, i) => {
    const [expected, actual] = last.checks[i];
    const changes = [];
    if (expected !== r.expected)
      changes.push('Expected access ' + word(expected) + ' → ' + word(r.expected));
    if (actual !== (r.actual ?? null))
      changes.push('Observed access ' + word(actual) + ' → ' + word(r.actual ?? null));
    return changes.length ? [r.actor + ' · ' + r.action + ' — ' + changes.join(' / ')] : [];
  });
}
export function pack(plan, sql, last, baseline = null) {
  validate(plan);
  if (typeof sql !== 'string' || !sql.trim() || sql.length > 250000)
    throw Error('Include a valid local SQL setup under 250,000 characters.');
  const obj = {
    format: 'policy-studio-1',
    plan,
    sql,
    previous: last?.target === target(plan) ? last : null,
  };
  if (baseline !== null) {
    if (typeof baseline !== 'string' || !baseline.trim() || baseline.length > 250000)
      throw Error('Invalid baseline SQL.');
    obj.format = 'policy-studio-2';
    obj.baseline = baseline;
  }
  const data = JSON.stringify(obj, null, 2);
  if (new TextEncoder().encode(data).length > 2000000) throw Error('Choose a smaller example.');
  return data;
}
export function unpack(data) {
  const obj = JSON.parse(data);
  if (!['policy-studio-1', 'policy-studio-2'].includes(obj?.format))
    throw Error('Choose a Supabase RLS Planner project, or use Open plan for a separate matrix.');
  const { plan, sql, previous } = obj;
  if ((obj.format === 'policy-studio-2') !== (typeof obj.baseline === 'string'))
    throw Error('Invalid project format.');
  if (obj.format === 'policy-studio-1' && obj.baseline != null) throw Error('Unexpected baseline.');
  pack(plan, sql, null, obj.baseline ?? null);
  if (
    previous != null &&
    (previous.target !== target(plan) ||
      !Array.isArray(previous.checks) ||
      previous.checks.length !== buildCases(plan).items.length ||
      !previous.checks.every(
        (a) =>
          Array.isArray(a) &&
          a.length === 2 &&
          typeof a[0] === 'boolean' &&
          (typeof a[1] === 'boolean' || a[1] === null),
      ))
  )
    throw Error('The saved comparison data is invalid.');
  return obj;
}
