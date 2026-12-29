// Guided plans have no executable content. An external reply is data only.
export const people = [
  ['guest', 'Visitor', 'Signed out'],
  ['owner', 'Owner', 'The record belongs to them'],
  ['member', 'Other user', 'Another account'],
  ['admin', 'Admin', 'App administrator'],
];
export const verbs = ['View', 'Create', 'Edit', 'Delete'];
export const choices = [
  [
    'portal',
    'Client portal',
    'case update',
    'An admin can post updates for the client. Other clients get no access.',
  ],
  [
    'journal',
    'Private journal',
    'journal entry',
    'Only the person who owns an entry can see or change it.',
  ],
  ['tasks', 'Shared tasks', 'task', 'Everyone signed in can see tasks. Admins can remove them.'],
  [
    'custom',
    'My own app',
    'record',
    'Choose a record type and set your own permissions. Start with owner-only access.',
  ],
];
export function example(id, fixtures) {
  const item = choices.find((c) => c[0] === id);
  if (!item) throw Error('Choose one of the four app types.');
  const base = fixtures[id === 'tasks' ? 'tasks' : 'review'];
  const p = structuredClone(base.plan);
  let current = base.setup,
    previous = null;
  if (id === 'portal') {
    p.expect.owner = [true, false, false, false];
    p.expect.admin = [true, true, true, false];
    p.table = 'public.updates';
    // Independent rules for a fictional client portal. Checkboxes never alter SQL.
    current = `create table public.updates(id uuid primary key,user_id uuid not null references auth.users(id),body text not null);
    grant select on public.updates to anon;
    grant select,insert,update(body),delete on public.updates to authenticated;
    alter table public.updates enable row level security;
    create policy client_reads on public.updates for select to authenticated using(user_id=auth.uid());
    create policy staff_reads on public.updates for select to authenticated using(auth.jwt()->'app_metadata'->>'role'='admin');
    create policy staff_posts on public.updates for insert to authenticated with check(auth.jwt()->'app_metadata'->>'role'='admin');
    create policy staff_edits on public.updates for update to authenticated using(auth.jwt()->'app_metadata'->>'role'='admin');`;
    previous =
      current +
      `create policy staff_removes on public.updates for delete to authenticated using(auth.jwt()->'app_metadata'->>'role'='admin');`;
  } else if (id === 'journal') previous = fixtures.notes.setup;
  else if (id === 'tasks') previous = base.setup + '\ndrop policy admin_delete on workshop.tasks;';
  else current = null;
  return { id, record: item[2], plan: p, setup: current, baseline: previous };
}
export function validateLabel(text) {
  const name = text.trim().replace(/\s+/g, ' ');
  if (!/^[\p{L}\p{N}][\p{L}\p{N} _'’-]{0,47}$/u.test(name))
    throw Error(
      'Name one kind of record, like “invoice” or “case update”. Use up to 48 letters, numbers or spaces.',
    );
  return name;
}
export function readGuide(text) {
  if (text.length > 6000) throw Error('Open a small guided plan saved by Supabase RLS Planner.');
  const doc = JSON.parse(text);
  if (doc?.format !== 'guided-1' || !choices.some((c) => c[0] === doc.id))
    throw Error('Choose a guided plan. Developer projects open in Developer mode.');
  if (typeof doc.record !== 'string') throw Error('This plan is missing a record name.');
  doc.record = validateLabel(doc.record);
  if (doc.id !== 'custom' && doc.record !== choices.find((c) => c[0] === doc.id)[2])
    throw Error('This record name does not match the example.');
  for (const [key] of people) {
    const values = doc.expect?.[key];
    if (!Array.isArray(values) || values.length !== 4 || values.some((v) => typeof v !== 'boolean'))
      throw Error('This plan needs all 16 permission choices.');
  }
  // Copy only the expected data. Extra file fields never enter the developer project.
  return {
    format: 'guided-1', id: doc.id, record: doc.record,
    expect: Object.fromEntries(people.map(([key]) => [key, [...doc.expect[key]]])),
  };
}
export function request(record, version) {
  return `Help me summarize the documented access in my own app for one type of record, "${record}". Use only our project documentation, configured roles and existing local test results. Do not change anything, connect to live services, run new probes, or include real data, secrets or source code.

For a fictional record owned by one signed-in person, report whether each person may view it, create a new one for that same owner, edit its content, or delete it. Visitor means signed out. Owner means the account that owns the record, not the app owner. Other user means a different ordinary account, with no special relationship. Admin means a different app administrator, not a privileged database connection.

Use YES or NO only when supported by the existing project evidence. Use UNKNOWN for anything missing, ambiguous, conditional, or not applicable. A missing permission in the documentation is UNKNOWN, not NO. Do not guess. Return ONLY the six lines below. Keep the first two lines exactly, then replace the four UNKNOWN answers on each row as appropriate.\n\n${version}\nRole | View | Create | Edit | Delete\n${people.map(([, label]) => label + ' | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN').join('\n')}`;
}
export function parseReply(text, version) {
  if (text.length > 2600) throw Error('Paste just the six lines of the reply.');
  const lines = text
    .trim()
    .replace(/^```[a-z]*\s*\n/i, '')
    .replace(/\n```$/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines[0] !== version)
    throw Error(
      'This reply does not match the current request. Copy the prompt again and keep its first line.',
    );
  const cells = (line) =>
    line
      .replace(/^\||\|$/g, '')
      .split(line.includes('|') ? '|' : '\t')
      .map((s) => s.trim().toLowerCase());
  // A copied Markdown table may include a separator row, or tabs after rendering.
  if (lines.length === 7) {
    const divider = cells(lines[2]);
    if (divider.length === 5 && divider.every(v => /^:?-{3,}:?$/.test(v))) lines.splice(2, 1);
  }
  const columns = lines.length > 1 ? cells(lines[1]) : [];
  if (lines.length !== 6 || columns.length !== 5 || columns.join(',') !== 'role,view,create,edit,delete')
    throw Error('Keep the six lines, including the heading and all four people.');
  const out = {};
  for (const line of lines.slice(2)) {
    const [person, ...raw] = cells(line);
    const actor = people.find(([, label]) => label.toLowerCase() === person);
    if (!actor || Object.hasOwn(out, actor[0]))
      throw Error('Include Visitor, Owner, Other user and Admin exactly once.');
    if (raw.length !== 4 || raw.some((v) => !['yes', 'no', 'unknown'].includes(v)))
      throw Error('Each row needs four answers. Use YES, NO or UNKNOWN.');
    out[actor[0]] = raw.map((v) => (v === 'unknown' ? null : v === 'yes'));
  }
  return out;
}
export function compareGuide(expected, received, previous = null) {
  return people.flatMap(([key, label], i) =>
    verbs.map((verb, j) => {
      const want = expected[key][j],
        seen = received[key][j],
        old = previous?.[key][j];
      return {
        i,
        j,
        label,
        verb,
        want,
        seen,
        old,
        changed: typeof old === 'boolean' && typeof seen === 'boolean' && old !== seen,
        status: typeof seen !== 'boolean' ? 'Unknown' : seen === want ? 'Matches' : 'Different',
      };
    }),
  );
}
export function planText(record, expect) {
  return [
    'Access plan for one ' + record + '.',
    'Owner means the person the record belongs to. Create means creating another record for that same owner. A visitor is signed out. The other user and admin are separate accounts.',
    ...people.map(
      ([key, label]) =>
        label +
        ' — ' +
        verbs.map((v, j) => v + ' ' + (expect[key][j] ? 'yes' : 'no')).join(', ') +
        '.',
    ),
  ].join('\n');
}
export function unpack(rows) {
  return Object.fromEntries(
    people.map(([key]) => [
      key,
      ['Read', 'Create', 'Edit', 'Delete'].map((action) => {
        const row = rows.find((r) => r.key === key && r.action === action);
        return row && row.status !== 'error' && typeof row.actual === 'boolean' ? row.actual : null;
      }),
    ]),
  );
}
