// "Check whole project" dialog in developer mode. Runs in its own worker and database.
import { mergeSql } from './review.mjs';
import { scanMarkdown } from './scan.mjs';
const $ = (id) => document.getElementById(id);
const el = (tag, text = '', cls = '') => {
  const n = document.createElement(tag);
  n.textContent = text;
  n.className = cls;
  return n;
};
export function setupScan({ source, assets, download }) {
  let worker = null,
    timer,
    report = null;
  const say = (text) => ($('scanStatus').textContent = text);
  function done() {
    clearTimeout(timer);
    worker?.terminate();
    worker = null;
    $('scanRun').disabled = $('scanImport').disabled = false;
  }
  function show(r) {
    const s = r.summary;
    const out = $('scanOut');
    out.replaceChildren();
    for (const t of r.tables) {
      const box = el('div', '', 'scanTable');
      const head = el('div', '', 'scanHead');
      const cls = t.grade === 'Weak' ? 'weak' : t.grade === 'Review' ? 'review' : 'clear';
      head.append(el('b', t.name), el('span', t.grade, 'grade ' + cls));
      box.append(head);
      box.append(
        el(
          'small',
          'Row-level security ' + (t.rls ? 'on' : 'off') + ' · ' + t.rules.length + (t.rules.length === 1 ? ' rule' : ' rules'),
        ),
      );
      for (const f of t.findings) box.append(el('p', f.text, 'finding ' + f.level));
      out.append(box);
    }
    const n = r.notChecked;
    out.append(
      el(
        'p',
        `Not checked: ${n.functions} database functions, ${n.storageRules} file storage rules, ${n.views} views. “No problems found” means these checks passed. It does not mean the app is secure.`,
        'hint',
      ),
    );
    say(
      `${s.tables} ${s.tables === 1 ? 'table' : 'tables'} · ${s.weak} weak · ${s.review} to review · ${s.clear} with no problems found`,
    );
    $('scanSave').hidden = false;
  }
  $('scanOpen').onclick = () => $('scanDialog').showModal();
  $('scanDialog').addEventListener('close', done);
  $('scanImport').onclick = () => {
    $('scanFile').value = '';
    $('scanFile').click();
  };
  $('scanFile').onchange = async () => {
    try {
      const parts = await Promise.all(
        [...$('scanFile').files].map(async (f) => ({ name: f.name, text: await f.text() })),
      );
      if (!parts.length) return;
      $('scanSql').value = parts.length === 1 ? parts[0].text : mergeSql(parts);
      say(
        parts.length === 1
          ? 'Loaded ' + parts[0].name
          : 'Loaded ' + parts.length + ' files, joined in filename order',
      );
    } catch (e) {
      say(e.message);
    }
  };
  $('scanSave').onclick = () =>
    report && download('project-check.md', scanMarkdown(report), 'text/markdown');
  $('scanRun').onclick = () => {
    const sql = $('scanSql').value;
    $('scanOut').replaceChildren();
    $('scanSave').hidden = true;
    report = null;
    if (!sql.trim()) return say('Open or paste the project SQL first.');
    if (!window.Worker || !window.DecompressionStream || !window.WebAssembly)
      return say('Open this file in a recent desktop browser with WebAssembly support.');
    const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
    try {
      worker = new Worker(url);
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 15000);
    }
    $('scanRun').disabled = $('scanImport').disabled = true;
    say('Starting PostgreSQL…');
    const stop = (text) => {
      done();
      say(text);
    };
    worker.onerror = (e) => stop(e.message || 'The local database could not start.');
    worker.onmessage = ({ data }) => {
      if (data.error) return stop('Could not check this project. ' + data.error);
      done();
      report = data.scan;
      show(report);
    };
    timer = setTimeout(() => stop('The check exceeded 60 seconds. Try fewer files.'), 60000);
    worker.postMessage({ assets, scan: { sql, supabaseDefaults: $('scanDefaults').checked } });
  };
}
