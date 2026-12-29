// "Check app files" dialog. Reads the chosen folder in the page itself.
import { checkFiles, appMarkdown, wanted } from './appcheck.mjs';
import { fixBlock } from './fix-ui.mjs';
const $ = (id) => document.getElementById(id);
const el = (tag, text = '', cls = '') => {
  const n = document.createElement(tag);
  n.textContent = text;
  n.className = cls;
  return n;
};
export async function readPicked(list) {
  const files = [];
  for (const file of list) {
    const parts = (file.webkitRelativePath || file.name).split('/');
    const path = parts.length > 1 ? parts.slice(1).join('/') : parts[0];
    if (!wanted(path, file.size)) continue;
    const text = await file.text();
    if (!text.includes('\u0000')) files.push({ path, text });
  }
  return files;
}
export function showApp(r) {
  const out = $('appOut');
  out.replaceChildren();
  const group = (title, items, empty) => {
    out.append(el('h3', title, 'scanGroup'));
    if (!items.length) out.append(el('p', empty, 'finding info'));
    for (const x of items) {
      out.append(el('p', x.text, 'finding ' + x.level));
      const fix = fixBlock(x);
      if (fix) out.append(fix);
    }
  };
  group('Secret keys', r.secrets, 'No secret keys were found.');
  group(
    'Sign-in settings',
    r.settings,
    r.settingsFile ? 'No problems found in ' + r.settingsFile + '.' : 'No supabase/config.toml or config.jsonc file was found, so sign-in settings were not checked.',
  );
  group(
    'Website safety headers',
    r.headers.findings,
    r.headers.files.length
      ? 'The main safety headers are set in ' + r.headers.files.join(', ') + '.'
      : 'No hosting settings file was found (such as _headers, vercel.json or netlify.toml), so headers were not checked.',
  );
  out.append(el('h3', 'Add-on packages and earlier versions', 'scanGroup'));
  out.append(
    el(
      'p',
      (r.packages.file
        ? `${r.packages.count} add-on ${r.packages.count === 1 ? 'package is' : 'packages are'} listed. Looking them up for known security holes needs the internet, so this offline page does not do it. `
        : 'No package-lock.json file was found. ') +
        'The terminal command can look packages up when you add --online, and it also reads the project’s earlier versions for keys that were deleted later.',
      'finding info',
    ),
  );
  out.append(
    el(
      'p',
      'Not checked: the live project’s own settings and what the live website really sends. “No problems found” means these checks passed. It does not mean the app is secure.',
      'hint',
    ),
  );
  $('appStatus').textContent = `${r.grade} · ${r.scanned} ${r.scanned === 1 ? 'file' : 'files'} read · ${r.summary.weak} weak · ${r.summary.review} to review`;
  $('appSave').hidden = false;
}
export function setupApp({ download }) {
  let report = null;
  $('appOpen').onclick = () => $('appDialog').showModal();
  $('appPick').onclick = () => {
    $('appFolder').value = '';
    $('appFolder').click();
  };
  $('appFolder').onchange = async () => {
    $('appSave').hidden = true;
    $('appOut').replaceChildren();
    $('appStatus').textContent = 'Reading files…';
    try {
      report = checkFiles(await readPicked($('appFolder').files));
      showApp(report);
    } catch (e) {
      $('appStatus').textContent = 'Could not read that folder. ' + e.message;
    }
  };
  $('appSave').onclick = () => report && download('app-files-check.md', appMarkdown(report), 'text/markdown');
}
