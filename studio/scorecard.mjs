// 4.2: one scorecard. Takes the results of the separate checks and gives each area a
// grade. An area that was not checked says so, and never counts as passing.
const grade = (findings) =>
  findings.some((f) => f.level === 'high') ? 'Weak' : findings.some((f) => f.level === 'medium') ? 'Review' : 'No problems found';

export function buildScorecard({ scan = null, app = null, site = null, scanError = '' }) {
  const noDatabase = scanError ? 'The database files could not be loaded: ' + scanError : 'No database files were found.';
  const flat = (items) => items.flatMap((x) => x.findings.map((f) => ({ ...f, on: x.name })));
  const area = (id, name, checked, findings, why, risk = '') => ({
    id,
    name,
    risk,
    grade: checked ? grade(findings) : 'Not checked',
    weak: findings.filter((f) => f.level === 'high').length,
    review: findings.filter((f) => f.level === 'medium').length,
    notes: findings.filter((f) => f.level === 'info').length,
    note: checked ? '' : why,
    findings: checked ? findings : [],
  });
  const access = 'Broken access control';
  const setup = 'Security misconfiguration';
  const headers = site ? site.findings : (app?.headers.findings ?? []);
  const areas = [
    area('tables', 'Database: tables and rules', !!scan, scan ? flat(scan.tables) : [], noDatabase, access),
    area('other', 'Database: functions, views and file storage', !!scan, scan ? [...flat([...scan.functions, ...scan.views, ...scan.storage]), ...(scan.official?.findings ?? []).filter((f) => f.level === 'high').map((f) => ({ ...f, on: 'Supabase’s own checks' }))] : [], noDatabase, access),
    area('keys', 'Secret keys', !!app, app ? [...app.secrets, ...app.history.findings] : [], 'No project folder was read.'),
    area('signin', 'Sign-in settings', !!app?.settingsFile, app?.settings ?? [], 'No supabase/config.toml or config.jsonc file was found.', setup),
    area('headers', 'Website safety headers', !!site || !!app?.headers.files.length, headers, 'No hosting settings file was found and no site address was given.', setup),
    area('packages', 'Add-on packages', !!app?.packages.checked, app?.packages.findings ?? [], app?.packages.file ? 'Needs the online lookup (--online).' : 'No package-lock.json file was found.', 'Software supply chain failures'),
  ];
  const checked = areas.filter((a) => a.grade !== 'Not checked');
  const all = checked.flatMap((a) => a.findings);
  return {
    areas,
    grade: grade(all),
    ok: !all.some((f) => f.level === 'high'),
    notChecked: areas.length - checked.length,
  };
}

export function scorecardMarkdown(card) {
  const lines = [
    '# Supabase RLS Planner · scorecard',
    '',
    `Overall: ${card.grade}` + (card.notChecked ? ` · ${card.notChecked} of ${card.areas.length} areas were not checked` : ''),
    '',
    '| Area | Result | Weak | To review | Notes | OWASP Top 10 (2025) |',
    '| --- | --- | --- | --- | --- | --- |',
    ...card.areas.map((a) => `| ${a.name} | ${a.grade} | ${a.grade === 'Not checked' ? '' : a.weak} | ${a.grade === 'Not checked' ? '' : a.review} | ${a.grade === 'Not checked' ? a.note : a.notes} | ${a.risk} |`),
    '',
    'The overall result is the worst result among the areas that were checked. "Not checked" is not a pass. "No problems found" means these checks passed. It does not mean the app is secure.',
    '',
  ];
  return lines.join('\n');
}
