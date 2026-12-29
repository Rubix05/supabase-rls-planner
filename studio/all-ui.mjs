// "Check everything" dialog: one scorecard for a chosen project folder.
import { checkFiles, appMarkdown } from './appcheck.mjs';
import { scanMarkdown } from './scan.mjs';
import { buildScorecard, scorecardMarkdown } from './scorecard.mjs';
import { readPicked } from './app-ui.mjs';
import { scanInWorker } from './scan-ui.mjs';
import { fixBlock } from './fix-ui.mjs';
const $ = (id) => document.getElementById(id);
const el = (tag, text = '', cls = '') => {
  const n = document.createElement(tag);
  n.textContent = text;
  n.className = cls;
  return n;
};
export function setupAll({ source, assets, download, official = '' }) {
  let saved = '';
  $('allOpen').onclick = () => $('allDialog').showModal();
  $('allPick').onclick = () => {
    $('allFolder').value = '';
    $('allFolder').click();
  };
  $('allSave').onclick = () => saved && download('scorecard.md', saved, 'text/markdown');
  $('allFolder').onchange = async () => {
    const out = $('allOut');
    out.replaceChildren();
    $('allSave').hidden = true;
    $('allStatus').textContent = 'Reading files…';
    try {
      const files = await readPicked($('allFolder').files);
      const app = checkFiles(files);
      const sql = files.filter((f) => /(^|\/)supabase\/migrations\/[^/]+\.sql$/.test(f.path)).sort((a, b) => (a.path < b.path ? -1 : 1));
      let scan = null,
        scanError = '';
      if (sql.length) {
        $('allStatus').textContent = 'Checking the database files…';
        scan = await scanInWorker(
          { source, assets },
          { sql: sql.map((f) => f.text).join('\n'), officialSql: official, staff: $('allStaff').value.split(',').map((x) => x.trim()).filter(Boolean) },
        ).catch((e) => ((scanError = e.message), null));
      }
      const card = buildScorecard({ scan, app, scanError });
      const table = el('table', '', 'scoreTable');
      for (const a of card.areas) {
        const row = el('tr');
        const cls = a.grade === 'Weak' ? 'weak' : a.grade === 'Review' ? 'review' : a.grade === 'Not checked' ? 'skipped' : 'clear';
        const cell = el('td');
        cell.append(el('span', a.grade, 'grade ' + cls));
        row.append(el('td', a.name), cell, el('td', a.grade === 'Not checked' ? a.note : `${a.weak} weak · ${a.review} to review`));
        table.append(row);
      }
      out.append(table);
      for (const a of card.areas.filter((x) => x.findings.some((f) => f.level !== 'info'))) {
        out.append(el('h3', a.name, 'scanGroup'));
        for (const f of a.findings.filter((x) => x.level !== 'info')) {
          out.append(el('p', (f.on ? f.on + ': ' : '') + f.text, 'finding ' + f.level));
          const fix = fixBlock(f);
          if (fix) out.append(fix);
        }
      }
      out.append(
        el('p', 'Notes are in the saved report. Add-on packages and earlier versions need the terminal command. “Not checked” is not a pass, and “No problems found” does not mean the app is secure.', 'hint'),
      );
      $('allStatus').textContent = `Overall: ${card.grade}` + (card.notChecked ? ` · ${card.notChecked} of ${card.areas.length} areas not checked` : '');
      saved = [scorecardMarkdown(card), scan ? scanMarkdown(scan) : '', appMarkdown(app)].filter(Boolean).join('\n---\n\n');
      $('allSave').hidden = false;
    } catch (e) {
      $('allStatus').textContent = 'Could not check this folder. ' + e.message;
    }
  };
}
