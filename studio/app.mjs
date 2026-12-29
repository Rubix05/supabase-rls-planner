import { currentGuide } from './guided.mjs';
import { readGuide, compareGuide } from './guided-model.mjs';
import { review, markdown, mergeSql } from './review.mjs';
import { setupScan } from './scan-ui.mjs';
import { setupApp } from './app-ui.mjs';
import { setupAll } from './all-ui.mjs';
const historyItems = [];
let baseline = null,
  editingBefore = false,
  summary = null;
import { pack, unpack, compare, snapshot } from './project.mjs';
let last = null,
  changes = null;
import { actors, actions, validate, buildCases } from './engine.mjs';
const $ = (id) => document.getElementById(id);
const { fixtures, source, assets, official } = window.offline;
let expect,
  setup,
  rows = [],
  worker,
  timer,
  onlyIssues = false;
const cols = ['table', 'id', 'owner', 'field'];
const el = (tag, text, cls = '') => {
  const n = document.createElement(tag);
  n.textContent = text;
  n.className = cls;
  return n;
};
function warning(message = '') {
  $('alert').textContent = message;
  $('alert').hidden = !message;
  if (message) $('alert').scrollIntoView({ block: 'nearest' });
}
function mode() {
  $('run').textContent = baseline ? 'Compare 16 permissions →' : 'Run 16 checks →';
  $('edit').textContent = baseline ? 'After SQL' : 'Setup SQL';
  $('baseline').textContent = baseline ? 'Before SQL' : '+ Before SQL';
  $('why').hidden = !baseline;
  $('why').textContent =
    $('preset').value === 'review'
      ? 'In this example, only owners should be able to read their notes. Compare both versions to see what changed.'
      : 'Both versions run with the same fictional users. The matrix describes the intended result after the change.';
}
function reset() {
  summary = null;
  $('md').hidden = $('delta').hidden = true;
  mode();
  warning();
  rows = [];
  $('changes').hidden = $('lesson').hidden = true;
  document.querySelectorAll('#matrix .issue').forEach((btn) => btn.classList.remove('issue'));
  onlyIssues = false;
  $('list').replaceChildren();
  $('filter').hidden = $('download').hidden = true;
  $('status').textContent = 'Ready to run';
  $('desc').textContent =
    'Each run starts with a new in-memory database. Your live project stays untouched.';
}
function plan() {
  let extra;
  try {
    extra = JSON.parse($('extra').value);
  } catch {
    throw Error('Check Extra test fields. Use valid JSON, such as {"category":"home"}.');
  }
  return validate({
    version: 1,
    ...Object.fromEntries(cols.map((k) => [k, $(k).value.trim()])),
    extra,
    expect,
  });
}
function render() {
  $('matrix').replaceChildren();
  for (const [key, label] of Object.entries(actors)) {
    const tr = el('tr', '');
    const th = el('th', label);
    th.scope = 'row';
    tr.append(th);
    actions.forEach((action, i) => {
      const btn = el('button', '');
      const sync = () => {
        const yes = expect[key][i];
        btn.setAttribute('aria-pressed', String(yes));
        btn.setAttribute('aria-label', label + ' ' + action + ' ' + (yes ? 'Allow' : 'Block'));
        btn.replaceChildren(el('span', yes ? '✓ ' : '– ', 'symbol'), yes ? 'Allow' : 'Block');
      };
      sync();
      btn.onclick = () => {
        expect[key][i] = !expect[key][i];
        sync();
        reset();
      };
      const td = el('td', '');
      td.append(btn);
      tr.append(td);
    });
    $('matrix').append(tr);
  }
}
function fill(p) {
  validate(p);
  expect = structuredClone(p.expect);
  for (const k of cols) $(k).value = p[k];
  $('extra').value = JSON.stringify(p.extra);
  $('more').open = Object.keys(p.extra).length > 0;
  render();
  reset();
}
function preset() {
  const key = $('preset').value;
  const example = fixtures[key] || fixtures.notes;
  baseline = key === 'review' ? fixtures.notes.setup : null;
  last = null;
  fill(example.plan);
  setup = example.setup;
  $('tip').hidden = key !== 'lesson';
  if (key === 'lesson') {
    expect.admin[0] = false;
    render();
  }
  $('sourceInfo').textContent =
    key === 'custom'
      ? 'Starter SQL only · edit before running'
      : baseline
        ? 'Two fictional versions loaded'
        : 'Example SQL loaded';
  if (key === 'custom') $('edit').click();
}
function download(name, body, type) {
  const link = el('a', '');
  link.href = URL.createObjectURL(new Blob([body], { type }));
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
}
function openFile(id, fn) {
  const input = $(id);
  input.value = '';
  input.onchange = async () => {
    const file = input.files[0];
    if (!file) return;
    try {
      if (file.size > 2000000) throw Error('Choose a file under 2 MB.');
      fn(await file.text());
    } catch (e) {
      window.alert(e.message);
    }
  };
  input.click();
}
function safe(action) {
  return () => {
    try {
      action();
    } catch (e) {
      warning(e.message);
    }
  };
}
$('help').onclick = () => $($('developer').hidden ? 'gGuide' : 'guide').showModal();
$('about').onclick = () => $('license').showModal();
$('preset').onchange = preset;
function editor(before) {
  editingBefore = before;
  $('sqlTitle').textContent = before
    ? 'Before · original rules'
    : baseline
      ? 'After · proposed rules'
      : 'Local table setup';
  $('sqlHint').textContent = before
    ? 'Choose the earlier, complete setup for the same table.'
    : 'The permission matrix is checked against this version.';
  $('sql').value = before ? (baseline ?? '') : setup;
  $('copyAfter').hidden = !before;
  $('removeBase').hidden = !before || !baseline;
  $('fileOrder').textContent = 'Choose one or more files. Multiple files load in filename order.';
  $('setupDialog').showModal();
}
$('baseline').onclick = () => editor(true);
$('edit').onclick = () => editor(false);
$('copyAfter').onclick = () => {
  $('sql').value = setup;
  $('fileOrder').textContent = 'Copied the current proposed SQL.';
};
$('discard').onclick = () => $('setupDialog').close();
function updated() {
  $('tip').hidden = true;
  $('preset').value = 'custom';
  $('sourceInfo').textContent = baseline ? 'Two versions ready' : 'One version ready';
  $('setupDialog').close();
  reset();
}
$('removeBase').onclick = () => {
  baseline = null;
  updated();
};
$('apply').onclick = () => {
  const text = $('sql').value;
  if (!text.trim() || text.length > 250000) {
    $('fileOrder').textContent = 'Provide a SQL setup up to 250,000 characters.';
    return;
  }
  if (editingBefore) baseline = text;
  else setup = text;
  updated();
};
function loadProject(obj) {
  baseline = obj.baseline ?? null;
  fill(obj.plan);
  last = obj.previous;
  setup = obj.sql;
  $('tip').hidden = true;
  $('preset').value = 'custom';
  mode();
  $('sourceInfo').textContent = 'Project loaded · review SQL before running';
  $('desc').textContent = last
    ? 'Saved results available for comparison. Run to verify.'
    : 'Run to test the imported setup.';
}
$('openProject').onclick = () => openFile('projectFile', (text) => loadProject(unpack(text)));
function redrawHistory() {
  $('history').textContent = 'History (' + historyItems.length + ')';
  $('runs').replaceChildren();
  $('clear').disabled = !historyItems.length;
  if (!historyItems.length)
    $('runs').append(el('p', 'Run a comparison or a single plan to get started.'));
  historyItems.forEach((item, index) => {
    const line = el('div', '', 'transition');
    const restore = el('button', 'Restore');
    restore.onclick = () => {
      loadProject(structuredClone(item.project));
      $('recent').close();
      $('preset').focus();
    };
    line.append(el('strong', item.project.plan.table), el('span', item.label), restore);
    $('runs').append(line);
  });
}
$('history').onclick = () => {
  redrawHistory();
  $('recent').showModal();
};
$('clear').onclick = () => {
  historyItems.length = 0;
  redrawHistory();
};
function remember(p) {
  const label =
    new Date().toLocaleTimeString() +
    ' · ' +
    summary.matched +
    '/16 matched' +
    (summary.comparison
      ? ' · ' + (summary.comparison.removed + summary.comparison.gained) + ' changed'
      : '');
  historyItems.unshift({
    project: structuredClone({ plan: p, sql: setup, baseline, previous: last }),
    label,
  });
  historyItems.length = Math.min(historyItems.length, 8);
  redrawHistory();
}
$('saveProject').onclick = safe(() => {
  download('policy-project.json', pack(plan(), setup, last, baseline), 'application/json');
});
$('backTo').onclick = () => {
  $('matrix').querySelectorAll('button')[12].focus();
};
$('load').onclick = () =>
  openFile('planFile', (text) => {
    const doc = JSON.parse(text);
    if (doc?.format === 'guided-1') {
      plan();
      $('tests').close();
      previewGuide(() => readGuide(text), 'Saved plan');
      $('guideImport').showModal();
      return;
    }
    fill(doc);
    last = null;
    $('tip').hidden = true;
    $('tests').close();
    $('preset').value = 'custom';
    mode();
    $('sourceInfo').textContent = 'Plan loaded · check the setup SQL separately';
  });
// A guided plan contributes expectations only. Preserve local SQL and the last run.
let pendingGuide = null;
function previewGuide(getGuide, source) {
  pendingGuide = null;
  $('applyGuide').disabled = true;
  $('guideDiff').replaceChildren();
  try {
    const doc = getGuide();
    const changes = compareGuide(expect, doc.expect).filter(r => r.want !== r.seen);
    $('guideTarget').textContent = source + ' · ' + doc.record + ' → ' + $('table').value.trim();
    const diff = $('guideDiff');
    diff.append(el('strong', changes.length ? changes.length + ' of 16 choices will change' : 'All 16 choices are already the same.'));
    const choice = yes => yes ? 'Allow' : 'Block';
    for (const row of changes) {
      diff.append(el('p', row.label + ' · ' + row.verb + ' — ' + choice(row.want) + ' → ' + choice(row.seen)));
    }
    diff.append(el('small', 'Visitor maps to Guest, Other user to Other member, and View to Read.'));
    pendingGuide = doc;
    $('applyGuide').disabled = !changes.length;
  } catch (err) {
    $('guideTarget').textContent = err instanceof SyntaxError ? 'Select a saved access-plan.json file.' : err.message;
  }
}
$('useGuide').onclick = safe(() => {
  plan();
  previewGuide(currentGuide, 'Current plan');
  $('guideImport').showModal();
});
$('useCurrent').onclick = () => previewGuide(currentGuide, 'Current plan');
$('useSaved').onclick = () => openFile('savedGuide', text => {
  if ($('guideImport').open) previewGuide(() => readGuide(text), 'Saved plan');
});
$('cancelGuide').onclick = () => $('guideImport').close();
$('applyGuide').onclick = () => {
  if (!pendingGuide || worker) return;
  expect = structuredClone(pendingGuide.expect);
  $('preset').value = 'custom';
  $('tip').hidden = true;
  render();
  reset();
  $('sourceInfo').textContent = 'Guided choices applied for ' + pendingGuide.record + '. Check your SQL before running.';
  $('guideImport').close();
};
$('save').onclick = safe(() =>
  download('policy-plan.json', JSON.stringify(plan(), null, 2), 'application/json'),
);
$('importSql').onclick = () => {
  $('sqlFile').value = '';
  $('sqlFile').click();
};
$('sqlFile').onchange = async () => {
  const files = [...$('sqlFile').files];
  if (!files.length) return;
  try {
    if (files.reduce((n, f) => n + f.size, 0) > 1000000)
      throw Error('Choose smaller local SQL files.');
    const parts = await Promise.all(
      files.map(async (f) => ({ name: f.name, text: await f.text() })),
    );
    const joined = parts.length === 1 ? parts[0].text : mergeSql(parts);
    if (joined.length > 250000) throw Error('Choose a combined setup under 250,000 characters.');
    $('sql').value = joined;
    $('fileOrder').textContent =
      'Loaded in order · ' +
      parts
        .map((x) => x.name)
        .sort()
        .join(' → ');
  } catch (e) {
    $('fileOrder').textContent = e.message;
  }
};
$('exportSql').onclick = () =>
  download(editingBefore ? 'before.sql' : 'setup.sql', $('sql').value, 'text/plain');
for (const id of [...cols, 'extra']) $(id).oninput = reset;
function entry(r, showResult) {
  const block = el('details', ''),
    heading = el('summary', '');
  const tag = showResult
    ? { pass: 'Match', mismatch: 'Mismatch', error: 'Error' }[r.status]
    : r.expected
      ? 'Allow'
      : 'Block';
  heading.append(el('span', tag, 'tag ' + (r.status || '')), r.actor + ' · ' + r.action);
  block.append(heading);
  if (showResult) {
    const deltaItem = summary?.comparison
      ? summary.tests.find((t) => t.actor === r.actor && t.action === r.action)
      : null;
    if (deltaItem)
      block.append(
        el(
          'p',
          'Before ' +
            deltaItem.before +
            ' → After ' +
            deltaItem.observed +
            ' · ' +
            deltaItem.change,
        ),
      );
    block.open = r.status !== 'pass';
    block.append(
      el('p', r.message),
      el('strong', 'Expected ' + (r.expected ? 'allow' : 'block') + ' · ' + r.detail),
    );
  }
  block.append(el('pre', r.sql + '\n\nValues: ' + JSON.stringify(r.args)));
  return block;
}
$('preview').onclick = safe(() => {
  $('queries').replaceChildren(...buildCases(plan()).items.map((r) => entry(r, false)));
  $('tests').showModal();
});
function delta() {
  const box = $('delta');
  box.replaceChildren();
  box.hidden = !summary.comparison;
  if (!summary.comparison) return;
  const c = summary.comparison;
  box.append(el('strong', 'Before → After'));
  const counts = el('div', '', 'counts');
  for (const [key, text] of [
    ['gained', 'Gained access'],
    ['removed', 'Lost access'],
    ['unchanged', 'Unchanged'],
    ['inconclusive', 'Inconclusive'],
  ]) {
    const cell = el('div', '');
    cell.append(el('b', c[key]), el('span', text));
    counts.append(cell);
  }
  box.append(counts);
  for (const item of summary.tests.filter((t) => t.change !== 'Unchanged')) {
    const label = el('div', '', 'transition');
    label.append(
      el('strong', item.actor + ' · ' + item.action),
      el('span', item.before + ' → ' + item.observed),
      el('small', item.change),
    );
    box.append(label);
  }
  box.append(
    el(
      'p',
      'The match count applies to After. A change can be intentional even when every expectation matches.',
    ),
  );
}
$('md').onclick = () => download('access-review.md', markdown(summary), 'text/markdown');
function results() {
  delta();
  $('md').hidden = false;
  const n = rows.filter((r) => r.status === 'pass').length;
  const bad = rows.filter((r) => r.status === 'mismatch').length;
  const errors = rows.length - n - bad;
  $('status').textContent =
    n + ' of ' + rows.length + ' matched' + (summary.baselineErrors ? ' · Before had errors' : '');
  $('desc').textContent =
    (baseline ? 'After · ' : '') +
    plan().table +
    ' · ' +
    bad +
    (bad === 1 ? ' mismatch' : ' mismatches') +
    ' · ' +
    errors +
    ' test errors · Local simulation';
  const diff = $('changes');
  diff.hidden = changes === null;
  diff.replaceChildren(el('strong', 'Since the previous run'));
  if (changes)
    for (const line of changes.length ? changes : ['No expected or observed permissions changed.'])
      diff.append(el('p', line));
  $('lesson').hidden = $('preset').value !== 'lesson' || rows[12].status !== 'mismatch' || rows[12].expected;
  document
    .querySelectorAll('#matrix button')
    .forEach((btn, i) => btn.classList.toggle('issue', rows[i].status !== 'pass'));
  $('filter').hidden = n === rows.length;
  $('filter').textContent = onlyIssues ? 'Show all checks' : 'Only issues';
  $('download').hidden = false;
  $('list').replaceChildren(
    ...rows.filter((r) => !onlyIssues || r.status !== 'pass').map((r) => entry(r, true)),
  );
}
$('filter').onclick = () => {
  onlyIssues = !onlyIssues;
  results();
};
$('download').onclick = () => {
  const body = el('main', '');
  body.append(
    el('h1', 'Supabase RLS Planner · ' + $('status').textContent),
    el('p', $('desc').textContent),
    el(
      'p',
      'Local example only. Results cover the supplied permissions and fictional rows. No deployed project was tested.',
    ),
  );
  if (summary.comparison) body.append($('delta').cloneNode(true));
  if (changes) body.append($('changes').cloneNode(true));
  for (const r of rows) {
    const b = entry(r, true);
    b.open = true;
    body.append(b);
  }
  download(
    'policy-report.html',
    '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Policy report</title><style>' +
      document.querySelector('style').textContent +
      'main{max-width:820px;margin:24px auto;padding:16px}details{background:white;padding:12px;margin-top:10px;border:1px solid #ddd;border-radius:8px;break-inside:avoid}</style>' +
      body.outerHTML +
      '</html>',
    'text/html',
  );
};
function busy(flag) {
  $('modeSwitch').disabled = flag;
  $('history').disabled =
    $('openProject').disabled =
    $('saveProject').disabled =
    $('workspace').disabled =
    $('load').disabled =
    $('save').disabled =
      flag;
  $('stop').hidden = !flag;
  if (!flag) {
    clearTimeout(timer);
    worker?.terminate();
    worker = null;
  }
}
function fail(msg) {
  busy(false);
  reset();
  $('status').textContent = 'Could not run';
  warning(msg);
}
$('stop').onclick = () => {
  busy(false);
  reset();
  $('status').textContent = 'Run cancelled';
};
$('run').onclick = safe(() => {
  reset();
  const p = plan();
  if (!setup.trim()) throw Error('Add the setup SQL before running.');
  if (!window.Worker || !window.DecompressionStream || !window.WebAssembly)
    throw Error('Open this file in a recent desktop browser with WebAssembly support.');
  const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
  try {
    worker = new Worker(url);
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 15000);
  }
  busy(true);
  $('status').textContent = 'Starting PostgreSQL…';
  $('results').scrollIntoView({ block: 'nearest' });
  worker.onerror = (e) => {
    fail(e.message || 'Open the downloaded HTML in a current desktop browser.');
  };
  worker.onmessage = ({ data }) => {
    if (data.progress) {
      $('status').textContent = data.progress + ' · checking permissions…';
      return;
    }
    if (data.error) {
      fail(data.error);
      return;
    }
    busy(false);
    rows = data.rows;
    summary = review(p.table, rows, data.before);
    changes = data.before ? null : compare(p, rows, last);
    last = snapshot(p, rows);
    remember(p);
    onlyIssues = rows.some((r) => r.status !== 'pass');
    results();
    $('results').scrollIntoView({ block: 'start', behavior: 'smooth' });
  };
  timer = setTimeout(() => fail('The run exceeded 60 seconds. Try a smaller SQL example.'), 60000);
  worker.postMessage({ assets, plan: p, setup, baseline });
});
document.addEventListener('keydown', (e) => {
  if ($('developer').hidden) return;
  if (document.querySelector('dialog[open]') || worker || !(e.ctrlKey || e.metaKey)) return;
  if (e.key === 'Enter') {
    e.preventDefault();
    $('run').click();
  }
  if (e.key.toLowerCase() === 's') {
    e.preventDefault();
    $('saveProject').click();
  }
});
preset();
setupScan({ source, assets, download, official });
setupApp({ download });
setupAll({ source, assets, download, official });
