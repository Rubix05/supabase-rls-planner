// "Check whole project" dialog in developer mode. Runs in its own worker and database.
import { mergeSql } from './review.mjs';
import { scanMarkdown } from './scan.mjs';
import { compareScans, changesMarkdown } from './changes.mjs';
import { fixBlock } from './fix-ui.mjs';
const $ = (id) => document.getElementById(id);
const el = (tag, text = '', cls = '') => {
  const n = document.createElement(tag);
  n.textContent = text;
  n.className = cls;
  return n;
};
// Run one project scan in a throwaway worker and database.
export function scanInWorker({ source, assets }, scan) {
  return new Promise((resolve, reject) => {
    if (!window.Worker || !window.DecompressionStream || !window.WebAssembly)
      return reject(Error('Open this file in a recent desktop browser with WebAssembly support.'));
    const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
    const worker = new Worker(url);
    setTimeout(() => URL.revokeObjectURL(url), 15000);
    const stop = (fn, value) => {
      clearTimeout(timer);
      worker.terminate();
      fn(value);
    };
    const timer = setTimeout(() => stop(reject, Error('The check exceeded 60 seconds.')), 60000);
    worker.onerror = (e) => stop(reject, Error(e.message || 'The local database could not start.'));
    worker.onmessage = ({ data }) => (data.error ? stop(reject, Error(data.error)) : stop(resolve, data.scan));
    worker.postMessage({ assets, scan });
  });
}
export function setupScan({ source, assets, download, official = '' }) {
  let worker = null,
    timer,
    report = null,
    changes = null,
    beforeSql = '';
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
    const card = (name, gradeText, sub, findings) => {
      const box = el('div', '', 'scanTable');
      const head = el('div', '', 'scanHead');
      const cls = gradeText === 'Weak' ? 'weak' : gradeText === 'Review' ? 'review' : 'clear';
      head.append(el('b', name), el('span', gradeText, 'grade ' + cls));
      box.append(head);
      if (sub) box.append(el('small', sub));
      for (const f of findings) {
        box.append(el('p', f.text, 'finding ' + f.level));
        const fix = fixBlock(f);
        if (fix) box.append(fix);
      }
      out.append(box);
    };
    for (const t of r.tables)
      card(
        t.name,
        t.grade,
        'Row-level security ' + (t.rls ? 'on' : 'off') + ' · ' + t.rules.length + (t.rules.length === 1 ? ' rule' : ' rules'),
        t.findings,
      );
    const quiet = (f) => f.findings.length === 1 && f.findings[0].id === 'definer_signed_in';
    const group = (title, items) => {
      if (!items.length) return;
      out.append(el('h3', title, 'scanGroup'));
      for (const x of items) card(x.name, x.grade, '', x.findings);
    };
    const loud = r.functions.filter((f) => !quiet(f));
    const callable = r.functions.filter(quiet);
    group('Functions', loud);
    if (callable.length) {
      if (!loud.length) out.append(el('h3', 'Functions', 'scanGroup'));
      out.append(
        el(
          'p',
          `${callable.length} ${callable.length === 1 ? 'function' : 'functions'} can be run by any signed-in person and ${callable.length === 1 ? 'skips' : 'skip'} row rules, so each must check who is calling: ${callable.map((f) => f.name.replace(/\(.*/, '')).join(', ')}.`,
          'finding info',
        ),
      );
    }
    group('Views', r.views);
    group('File storage', r.storage);
    if (r.official?.checked) {
      out.append(el('h3', 'Supabase’s own checks', 'scanGroup'));
      if (!r.official.findings.length) out.append(el('p', 'No security findings.', 'finding info'));
      for (const f of r.official.findings) out.append(el('p', f.name + ': ' + f.text, 'finding ' + f.level));
      out.append(el('p', 'A second opinion from Splinter, the checks behind Supabase’s Security Advisor. Their errors count as Weak; their warnings are notes. Used under the PostgreSQL License. Not affiliated with Supabase.', 'hint'));
    }
    const acc = r.accounts;
    if (acc && !acc.error) {
      out.append(el('h3', 'Accounts kept apart', 'scanGroup'));
      out.append(
        el(
          'p',
          acc.tested.length
            ? `Two made-up accounts were each given their own row in ${acc.tested.length} ${acc.tested.length === 1 ? 'table' : 'tables'}. One then tried to view, edit, delete, take over and add to the other’s rows. A signed-out visitor and a signed-in person with no rows tried the same. ` +
                (acc.leaks.length ? 'Some rows were reached. See the tables marked Weak.' : 'Neither could reach the other account’s rows.')
            : 'No table is tied to a user account, so there was nothing to test.',
          'finding ' + (acc.leaks.length ? 'high' : 'info'),
        ),
      );
      if (acc.lists.length)
        out.append(el('p', 'Staff-style lists found: ' + acc.lists.map((l) => l.name).join(', ') + '.', 'finding info'));
      if (acc.skipped.length)
        out.append(
          el('p', 'Could not be tested: ' + acc.skipped.map((x) => `${x.table} (${x.reason})`).join('; ') + '.', 'finding medium'),
        );
    }
    const c = r.checked;
    const n = (count, word) => count + ' ' + word + (count === 1 ? '' : 's');
    out.append(
      el(
        'p',
        `Checked ${n(s.tables, 'table')}, ${n(c.functions, 'function')}, ${n(c.views, 'view')} and ${n(c.buckets, 'storage bucket')}. Not covered: sign-in settings, keys and app code. “No problems found” means these checks passed. It does not mean the app is secure.`,
        'hint',
      ),
    );
    say(
      `${s.tables} ${s.tables === 1 ? 'table' : 'tables'} · ${s.weak} weak · ${s.review} to review · ${s.clear} with no problems found` +
        (s.otherWeak || s.otherReview ? ` · elsewhere: ${s.otherWeak} weak, ${s.otherReview} to review` : ''),
    );
    $('scanSave').hidden = false;
  }
  $('scanOpen').onclick = () => $('scanDialog').showModal();
  $('scanBefore').onclick = () => {
    $('scanBeforeFile').value = '';
    $('scanBeforeFile').click();
  };
  $('scanBeforeFile').onchange = async () => {
    try {
      const parts = await Promise.all([...$('scanBeforeFile').files].map(async (f) => ({ name: f.name, text: await f.text() })));
      beforeSql = !parts.length ? '' : parts.length === 1 ? parts[0].text : mergeSql(parts);
      $('scanBeforeInfo').textContent = parts.length ? `Earlier version loaded (${parts.length} ${parts.length === 1 ? 'file' : 'files'})` : '';
    } catch (e) {
      $('scanBeforeInfo').textContent = e.message;
    }
  };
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
    report && download('project-check.md', (changes ? changesMarkdown(changes) + '\n---\n\n' : '') + scanMarkdown(report), 'text/markdown');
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
    worker.onmessage = async ({ data }) => {
      if (data.error) return stop('Could not check this project. ' + data.error);
      done();
      report = data.scan;
      changes = null;
      show(report);
      if (!beforeSql.trim()) return;
      // The earlier version runs in its own worker and database, then the two are compared.
      try {
        const statusText = $('scanStatus').textContent;
        say('Checking the earlier version…');
        const old = await scanInWorker({ source, assets }, { sql: beforeSql, supabaseDefaults: $('scanDefaults').checked, staff: $('scanStaff').value.split(',').map((x) => x.trim()).filter(Boolean) });
        changes = compareScans(old, report);
        const box = el('div', '', 'scanTable');
        const c = changes.summary;
        box.append(el('b', 'Compared with the earlier version'));
        box.append(el('p', `${c.newWeak} new weak · ${c.newReview} new to review · ${c.fixed} fixed · ${c.access} other access changes`, 'finding ' + (c.newWeak ? 'high' : c.newReview ? 'medium' : 'info')));
        for (const p of changes.problems) box.append(el('p', 'New: ' + p.on + ': ' + p.text, 'finding ' + p.level));
        for (const p of changes.fixed) box.append(el('p', 'Fixed: ' + p.on + ': ' + p.text, 'finding info'));
        for (const a of [...changes.added.map((n) => n + ': new table.'), ...changes.removed.map((n) => n + ': table removed.'), ...changes.access]) box.append(el('p', a, 'finding info'));
        if (!c.newWeak && !c.newReview && !c.fixed && !c.access) box.append(el('p', 'No change in who can reach what.', 'finding info'));
        $('scanOut').prepend(box);
        say(statusText);
      } catch (e) {
        say('The earlier version could not be checked. ' + e.message);
      }
    };
    timer = setTimeout(() => stop('The check exceeded 60 seconds. Try fewer files.'), 60000);
    worker.postMessage({ assets, scan: { sql, officialSql: official, supabaseDefaults: $('scanDefaults').checked,
        staff: $('scanStaff').value.split(',').map((x) => x.trim()).filter(Boolean),
      },
    });
  };
}
