// 4.3: compare two scans of the same project and say what changed in who can reach what.
const verbs = { SELECT: 'view', INSERT: 'create', UPDATE: 'edit', DELETE: 'delete' };
const who = { anon: 'signed-out visitors', authenticated: 'signed-in people' };
const list = (items) => (items.length < 2 ? items.join('') : items.slice(0, -1).join(', ') + ' and ' + items.at(-1));

export function compareScans(before, after) {
  const items = (r) => [...r.tables, ...r.functions, ...r.views, ...r.storage];
  const key = (f) => f.id + '|' + f.level + '|' + f.text;
  const flat = (r) => items(r).flatMap((x) => x.findings.filter((f) => f.level !== 'info').map((f) => ({ ...f, on: x.name })));
  const [was, now] = [flat(before), flat(after)];
  const has = (set, f) => set.some((g) => g.on === f.on && key(g) === key(f));
  const sort = (a, b) => (a.on < b.on ? -1 : a.on > b.on ? 1 : a.id < b.id ? -1 : 1);
  const problems = now.filter((f) => !has(was, f)).sort(sort);
  const fixed = was.filter((f) => !has(now, f)).sort(sort);
  const names = (r) => r.tables.map((t) => t.name);
  const added = names(after).filter((n) => !names(before).includes(n));
  const removed = names(before).filter((n) => !names(after).includes(n));
  const access = [];
  for (const t of after.tables) {
    const old = before.tables.find((x) => x.name === t.name);
    if (!old) continue;
    if (old.rls !== t.rls) access.push(`${t.name}: row-level security was turned ${t.rls ? 'on' : 'off'}.`);
    for (const role of Object.keys(who)) {
      const gained = t.grants[role].filter((g) => !old.grants[role].includes(g));
      const lost = old.grants[role].filter((g) => !t.grants[role].includes(g));
      if (gained.length) access.push(`${t.name}: ${who[role]} gained permission to ${list(gained.map((g) => verbs[g]))}.`);
      if (lost.length) access.push(`${t.name}: ${who[role]} lost permission to ${list(lost.map((g) => verbs[g]))}.`);
    }
    const rule = (r) => `rule "${r.name}"`;
    for (const r of t.rules.filter((r) => !old.rules.some((o) => o.name === r.name)))
      access.push(`${t.name}: ${rule(r)} was added (${r.action === 'ALL' ? 'all actions' : verbs[r.action]}).`);
    for (const r of old.rules.filter((r) => !t.rules.some((o) => o.name === r.name)))
      access.push(`${t.name}: ${rule(r)} was removed.`);
    for (const r of t.rules.filter((r) => old.rules.some((o) => o.name === r.name && o.print !== r.print)))
      access.push(`${t.name}: ${rule(r)} was changed. Read the new version to see what it now allows.`);
  }
  // What the made-up accounts could actually do, before and after.
  const reach = (r) => (r.accounts?.leaks ?? []).flatMap((l) => l.acts.map((a) => `${l.table}|${l.who}|${a}|${l.tied ? 1 : 0}`));
  const say = (entry, change) => {
    const [table, actor, act, tied] = entry.split('|');
    const person = actor === 'anon' ? 'a signed-out visitor' : 'another signed-in person';
    const target = +tied ? 'rows that belong to someone else' : 'rows here';
    return `${table}: ${person} ${change === 'gain' ? 'can now' : 'can no longer'} ${act} ${target}.`;
  };
  const [r0, r1] = [reach(before), reach(after)];
  for (const e of r1.filter((x) => !r0.includes(x))) access.push(say(e, 'gain'));
  for (const e of r0.filter((x) => !r1.includes(x))) access.push(say(e, 'loss'));
  const lists = (r) => (r.accounts?.lists ?? []).map((l) => l.name);
  for (const n of lists(after).filter((x) => !lists(before).includes(x))) access.push(`${n}: now works as a staff-style list. People listed there reach other accounts' rows.`);
  for (const n of lists(before).filter((x) => !lists(after).includes(x))) access.push(`${n}: no longer works as a staff-style list.`);
  access.sort();
  return {
    problems,
    fixed,
    added,
    removed,
    access,
    summary: {
      newWeak: problems.filter((p) => p.level === 'high').length,
      newReview: problems.filter((p) => p.level === 'medium').length,
      fixed: fixed.length,
      access: access.length + added.length + removed.length,
    },
    ok: !problems.some((p) => p.level === 'high'),
  };
}

export function changesMarkdown(c) {
  const label = { high: 'Weak', medium: 'Review' };
  const s = c.summary;
  const lines = ['# Supabase RLS Planner · what changed', '', `${s.newWeak} new weak · ${s.newReview} new to review · ${s.fixed} fixed · ${s.access} other access changes`, ''];
  if (!s.newWeak && !s.newReview && !s.fixed && !s.access) lines.push('No change in who can reach what.', '');
  if (c.problems.length) {
    lines.push('## New problems', '');
    for (const p of c.problems) lines.push(`- **${label[p.level]}:** ${p.on}: ${p.text.replaceAll('|', '/')}`);
    lines.push('');
  }
  if (c.fixed.length) {
    lines.push('## Fixed', '');
    for (const p of c.fixed) lines.push(`- ${p.on}: ${p.text.replaceAll('|', '/')}`);
    lines.push('');
  }
  if (c.access.length || c.added.length || c.removed.length) {
    lines.push('## Access that changed', '');
    for (const n of c.added) lines.push(`- ${n}: new table.`);
    for (const n of c.removed) lines.push(`- ${n}: table removed.`);
    for (const a of c.access) lines.push('- ' + a.replaceAll('|', '/'));
    lines.push('', 'A change here can be intended. This list is for a person to read and confirm.', '');
  }
  return lines.join('\n');
}
