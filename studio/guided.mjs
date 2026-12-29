import {
  people,
  verbs,
  choices,
  example,
  validateLabel,
  readGuide,
  request,
  parseReply,
  compareGuide,
  planText,
  unpack,
} from './guided-model.mjs';
const $ = (id) => document.getElementById(id);
const { fixtures, assets, source } = window.offline;
const plans = new Map();
let current, version, summary, follow, active;
const word = (v) => (v === true ? 'Yes' : v === false ? 'No' : 'Unknown');
const add = (parent, tag, content, cls = '') => {
  const node = document.createElement(tag);
  node.className = cls;
  node.textContent = content;
  parent.append(node);
  return node;
};
const focus = (id) => {
  $(id).scrollIntoView({ block: 'start' });
  $(id).focus({ preventScroll: true });
};
function message(text = '') {
  $('gMessage').hidden = !text;
  $('gMessage').textContent = text;
}
function save(name, data) {
  const url = URL.createObjectURL(new Blob([data], { type: 'text/plain;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 20000);
}
async function copy(text, id) {
  try {
    await navigator.clipboard.writeText(text);
    const label = $(id).textContent;
    $(id).textContent = 'Copied ✓';
    $(id).disabled = true;
    setTimeout(() => {
      $(id).textContent = label;
      $(id).disabled = false;
    }, 1500);
  } catch {
    $('gClipboard').value = text;
    $('gManual').showModal();
    $('gClipboard').select();
  }
}
function clearResults() {
  $('gResult').hidden = true;
  $('gAll').open = false;
  $('gNotice').textContent = '';
  summary = '';
  follow = '';
  message();
}
function newRequest() {
  clearResults();
  version = 'PS-' + crypto.getRandomValues(new Uint32Array(1))[0].toString(16).toUpperCase();
  $('gAssistant').hidden = true;
  $('gReply').value = '';
  $('gPrompt').value = '';
  $('gShow').open = false;
}
function record() {
  try {
    return validateLabel(current.record);
  } catch (e) {
    $('gRecord').setCustomValidity(e.message);
    $('gRecord').reportValidity();
    return null;
  }
}
function story() {
  const label = current.record.trim() || 'record';
  const box = $('gStory');
  box.replaceChildren();
  people.forEach(([key, name], i) => {
    const allowed = verbs.filter((v, j) => current.plan.expect[key][j]).map((v) => v.toLowerCase());
    const actions = new Intl.ListFormat('en').format(allowed);
    const item = (i === 1 ? 'their own ' : i === 0 ? 'this ' : 'the owner’s ') + label;
    let sentence = allowed.length
      ? 'Can ' + actions + ' ' + item + '.'
      : 'No access to this ' + label + '.';
    if (current.id === 'portal') {
      if (i === 1 && actions === 'view')
        sentence = 'The client can read their own update but cannot change it.';
      if (i === 2 && !actions) sentence = 'Other clients cannot see or change this update.';
      if (i === 3 && actions === 'view, create, and edit')
        sentence =
          'Staff can post, read and edit updates for this client. They cannot delete them.';
    }
    const line = add(box, 'div', '');
    add(line, 'strong', name);
    add(line, 'span', sentence);
  });
  $('gMeaning').textContent =
    '“Create” means adding a new ' +
    label +
    ' for this owner. The other user and admin are separate accounts.';
}
const icons = [
  'M3 7V5h7l2 2h9v12H3z M3 10h18',
  'M6 10h12v11H6z M8 10V7a4 4 0 0 1 8 0v3 M12 14v3',
  'M4 6l2 2 3-4 M12 6h8 M4 13l2 2 3-4 M12 13h8 M4 20h16',
  'M4 4h6v6H4z M14 4h6v6h-6z M4 14h6v6H4z M17 14v6 M14 17h6',
];
choices.forEach(([id, label], i) => {
  const button = add($('gChoices'), 'button', '');
  button.innerHTML =
    '<svg aria-hidden="true" viewBox="0 0 24 24" width="23" height="23" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"><path d="' +
    icons[i] +
    '"/></svg>';
  add(button, 'span', label);
  button.dataset.app = id;
  button.onclick = () => {
    if (current.id !== id) select(id);
  };
});
function select(id, doc = null) {
  if (doc || !plans.has(id)) plans.set(id, example(id, fixtures));
  current = plans.get(id);
  if (doc) {
    current.record = doc.record;
    current.plan.expect = doc.expect;
  }
  newRequest();
  const custom = id === 'custom';
  const choice = choices.find((c) => c[0] === id);
  for (const b of $('gChoices').children) b.setAttribute('aria-pressed', b.dataset.app === id);
  $('gHeading').textContent = custom ? 'Who can access this item?' : 'One ' + choice[2];
  $('gCaption').textContent = (custom ? '' : 'Example · ') + choice[3];
  $('gLabel').hidden = $('gRecord').hidden = !custom;
  $('gRecord').value = current.record;
  $('gRecord').setCustomValidity('');
  $('gDemo').hidden = custom;
  $('gOwn').classList.toggle('primary', custom);
  $('gHint').textContent = custom
    ? 'Compare your plan with a reply from Claude Code, Lovable or Cursor. No live connection.'
    : 'The example runs on fictional data. Use your AI builder for a separate review of your app.';
  $('gMatrix').replaceChildren();
  people.forEach(([key, label, note]) => {
    const row = add($('gMatrix'), 'tr', '');
    const head = add(row, 'th', label);
    head.scope = 'row';
    add(head, 'small', note);
    verbs.forEach((verb, j) => {
      const cell = add(add(row, 'td', ''), 'button', '');
      cell.setAttribute('aria-label', label + ' · ' + verb);
      const paint = () => {
        const value = current.plan.expect[key][j];
        cell.textContent = word(value);
        cell.setAttribute('aria-pressed', value);
      };
      cell.onclick = () => {
        current.plan.expect[key][j] = !current.plan.expect[key][j];
        paint();
        story();
        clearResults();
      };
      paint();
    });
  });
  story();
}
$('gRecord').oninput = () => {
  current.record = $('gRecord').value;
  $('gRecord').setCustomValidity('');
  story();
  newRequest();
};
$('gReset').onclick = () => {
  current.plan.expect = example(current.id, fixtures).plan.expect;
  select(current.id);
};
$('gCopyPlan').onclick = () => {
  const name = record();
  if (name) copy(planText(name, current.plan.expect), 'gCopyPlan');
};
export function currentGuide() {
  return readGuide(JSON.stringify({
    format: 'guided-1', id: current.id, record: current.record, expect: current.plan.expect,
  }));
}
$('gSave').onclick = () => {
  const name = record();
  if (name)
    save(
      'access-plan.json',
      JSON.stringify(currentGuide(), null, 2),
    );
};
$('gOpen').onclick = () => $('gPlanFile').click();
$('gPlanFile').onchange = async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    if (file.size > 12000) throw Error('Select a small guided plan saved here.');
    const doc = readGuide(await file.text());
    if (active || !$('developer').hidden) return;
    select(doc.id, doc);
    message('Plan opened. Compare again to get fresh results.');
  } catch (err) {
    message(
      err instanceof SyntaxError ? 'Choose the original access-plan.json file.' : err.message,
    );
    focus('gMessage');
  }
};
$('gAbout').onclick = () => $('license').showModal();
$('modeSwitch').onclick = () => {
  const dev = $('developer').hidden;
  $('developer').hidden = !dev;
  $('history').hidden = !dev;
  $('guided').hidden = dev;
  $('modeSwitch').textContent = dev ? 'Guided mode' : 'Developer mode';
  window.scrollTo(0, 0);
};
$('gOwn').onclick = () => {
  const name = record();
  if (!name) return;
  if (!$('gAssistant').hidden) {
    focus('gAssistant');
    return;
  }
  clearResults();
  $('gPrompt').value = request(name, version);
  $('gAssistant').hidden = false;
  focus('gAssistant');
};
$('gCopyPrompt').onclick = () => copy($('gPrompt').value, 'gCopyPrompt');
$('gReply').oninput = clearResults;
$('gCompare').onclick = () => {
  clearResults();
  try {
    show(parseReply($('gReply').value, version));
  } catch (e) {
    $('gNotice').textContent = e.message;
  }
};
function show(answers, before = null) {
  const rows = compareGuide(current.plan.expect, answers, before);
  const changes = rows.filter((r) => r.changed);
  const open = rows.filter((r) => r.status !== 'Matches');
  const different = rows.filter((r) => r.status === 'Different');
  const unknown = open.length - different.length;
  const report = before ? 'Local example' : 'Builder reply';
  const title =
    open.length === 0
      ? 'All 16 answers match your plan'
      : open.length === 1
        ? '1 of 16 answers needs review'
        : open.length + ' of 16 answers need review';
  const scope = before
    ? 'Two versions of a fictional ' +
      current.record +
      ' were tested locally. The counts below compare the revised rules with your plan.'
    : 'Based only on the reply you pasted for “' +
      record() +
      '”. Your builder may have incomplete information. Unknown answers need more evidence.';
  $('gOrigin').textContent = report + ' · ' + current.record;
  $('gTitle').textContent = title;
  $('gScope').textContent = scope + ' Your live app was never tested or changed.';
  $('gNumbers').replaceChildren();
  for (const [n, label, cls] of [
    [16 - open.length, 'Match', 'matches'],
    [different.length, 'Different', 'diff'],
    [unknown, 'Unknown', 'unsure'],
  ]) {
    const item = add($('gNumbers'), 'div', '', cls);
    add(item, 'strong', n);
    add(item, 'span', label);
  }
  const changed = $('gChanged');
  changed.replaceChildren();
  const transitions = changes.map(
    (r) =>
      ['A visitor', 'The owner', 'Another user', 'An admin'][r.i] +
      (r.seen ? ' can now ' : ' can no longer ') +
      r.verb.toLowerCase() +
      ' this ' +
      current.record +
      '.',
  );
  if (before) {
    add(changed, 'h3', 'What changed in the example?');
    for (const text of transitions) add(changed, 'p', text);
    if (rows.some((r) => typeof r.old !== 'boolean' || typeof r.seen !== 'boolean'))
      add(changed, 'p', 'Some changes could not be compared.');
    else if (!changes.length) add(changed, 'p', 'Both versions gave the same answers.');
  }
  const issues = $('gIssues');
  issues.replaceChildren();
  $('gRows').replaceChildren();
  const line = (r) =>
    r.label +
    ' · ' +
    r.verb +
    ' — Your plan says ' +
    word(r.want) +
    '. ' +
    (before ? 'Example' : 'Builder') +
    ' says ' +
    word(r.seen) +
    '.';
  if (open.length) {
    add(issues, 'h3', 'What to review');
    for (const r of open) add(issues, 'p', line(r), r.status === 'Different' ? 'diff' : 'unsure');
    add(
      issues,
      'p',
      before
        ? 'Decide which rule you want. Changing your plan leaves the example untouched.'
        : 'Confirm these answers with someone who knows the project before changing access.',
    );
  } else
    add(
      issues,
      'p',
      'A match means the answers agree for these four people and actions. Other situations may follow different rules.',
    );
  for (const r of rows) add($('gRows'), 'p', line(r));
  $('gFollow').hidden = !!before || !open.length;
  follow =
    'Please explain the following answers for “' +
    current.record +
    '” using existing project documentation or local test results only. Identify the evidence or explain what is missing. Do not make changes, run tests, connect to live services or share any real data or secrets.\n' +
    open.map(line).join('\n');
  summary = [
    'Supabase RLS Planner 4.5 · ' + report,
    title,
    $('gScope').textContent,
    planText(current.record, current.plan.expect),
    ...transitions,
    ...rows.map(line),
  ].join('\n');
  $('gResult').hidden = false;
  focus('gResult');
}
$('gFollow').onclick = () => copy(follow, 'gFollow');
$('gExport').onclick = () => save('access-summary.txt', summary);
$('gEdit').onclick = () => focus('gControls');
function finish(text = '') {
  if (active) {
    active.worker.terminate();
    clearTimeout(active.timer);
    URL.revokeObjectURL(active.url);
    active = null;
  }
  $('gOpen').disabled = $('modeSwitch').disabled = $('gControls').disabled = false;
  $('gStop').hidden = true;
  message(text);
}
$('gStop').onclick = () => finish('Example stopped. Your plan is unchanged.');
$('gDemo').onclick = () => {
  clearResults();
  $('gAssistant').hidden = true;
  let url;
  const failure =
    'Could not run the example. Open the downloaded file directly in a recent desktop browser and try again.';
  try {
    url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
    const worker = new Worker(url);
    active = {
      worker,
      url,
      timer: setTimeout(
        () => finish('The example took too long. Try again in a desktop browser.'),
        75000,
      ),
    };
    $('gOpen').disabled = $('modeSwitch').disabled = $('gControls').disabled = true;
    $('gStop').hidden = false;
    message('Starting a temporary database on this device…');
    focus('gStop');
    worker.onerror = () => finish(failure);
    worker.onmessage = ({ data }) => {
      if (active?.worker !== worker) return;
      if (data.progress)
        return message(
          data.progress === 'Before'
            ? '1 of 2 · Checking the original example…'
            : '2 of 2 · Checking the revised example…',
        );
      if (data.error) return finish(failure);
      finish();
      show(unpack(data.rows), unpack(data.before));
    };
    worker.postMessage({
      assets,
      plan: current.plan,
      setup: current.setup,
      baseline: current.baseline,
    });
  } catch {
    if (url) URL.revokeObjectURL(url);
    finish(failure);
  }
};
select('portal');
