// Add-on packages. Reading the lock file is offline. Looking packages up is the one
// place this tool uses the network, only when asked, and it sends nothing except
// package names and versions to the public OSV database.
const api = 'https://api.osv.dev/v1/';
const parts = (v) => v.split('-')[0].split('.').map((n) => parseInt(n, 10) || 0);
const newer = (a, b) => {
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  return false;
};

export function readLock(text) {
  const lock = JSON.parse(text);
  const root = lock.packages?.[''] ?? lock;
  const direct = new Set(
    ['dependencies', 'devDependencies', 'optionalDependencies'].flatMap((k) => Object.keys(root[k] ?? {})),
  );
  const seen = new Map();
  const add = (name, version, dev) => {
    if (!name || typeof version !== 'string' || !/^\d/.test(version)) return;
    const key = name + '@' + version;
    const old = seen.get(key);
    seen.set(key, { name, version, direct: direct.has(name), dev: old ? old.dev && !!dev : !!dev });
  };
  if (lock.packages)
    for (const [path, p] of Object.entries(lock.packages))
      if (path && !p.link) add(path.slice(path.lastIndexOf('node_modules/') + 13), p.version, p.dev);
  else {
    const walk = (deps) => {
      for (const [name, p] of Object.entries(deps ?? {})) {
        add(name, p.version, p.dev);
        walk(p.dependencies);
      }
    };
    walk(lock.dependencies);
  }
  return [...seen.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : newer(a.version, b.version) ? 1 : -1));
}

export async function lookupPackages(list, fetchFn = fetch) {
  const post = async (path, body) => {
    const reply = await fetchFn(api + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (!reply?.ok) throw Error('The vulnerability database could not be reached (' + (reply?.status ?? 'no reply') + ').');
    return reply.json();
  };
  const hits = new Map();
  for (let i = 0; i < list.length; i += 500) {
    const batch = list.slice(i, i + 500);
    const out = await post('querybatch', {
      queries: batch.map((p) => ({ package: { name: p.name, ecosystem: 'npm' }, version: p.version })),
    });
    (out.results ?? []).forEach((r, j) => {
      if (r?.vulns?.length) hits.set(batch[j], r.vulns.map((v) => v.id));
    });
  }
  const ids = [...new Set([...hits.values()].flat())].slice(0, 120);
  const details = new Map();
  for (let i = 0; i < ids.length; i += 8)
    await Promise.all(
      ids.slice(i, i + 8).map(async (id) => {
        const reply = await fetchFn(api + 'vulns/' + encodeURIComponent(id));
        if (reply?.ok) details.set(id, await reply.json());
      }),
    );
  const order = ['UNKNOWN', 'LOW', 'MODERATE', 'MEDIUM', 'HIGH', 'CRITICAL'];
  const found = [];
  for (const [p, list] of hits) {
    let worst = 'UNKNOWN',
      summary = '',
      update = null;
    for (const id of list) {
      const d = details.get(id);
      if (!d) continue;
      const severity = String(d.database_specific?.severity ?? 'UNKNOWN').toUpperCase();
      if (order.indexOf(severity) >= order.indexOf(worst) || !summary) {
        if (order.indexOf(severity) > order.indexOf(worst) || !summary) summary = d.summary ?? '';
        if (order.indexOf(severity) > order.indexOf(worst)) worst = severity;
      }
      const fixes = (d.affected ?? [])
        .filter((a) => a.package?.name === p.name)
        .flatMap((a) => (a.ranges ?? []).flatMap((r) => (r.events ?? []).map((e) => e.fixed).filter(Boolean)))
        .filter((v) => newer(v, p.version))
        .sort((a, b) => (newer(a, b) ? 1 : -1));
      if (fixes[0] && (!update || newer(fixes[0], update))) update = fixes[0];
    }
    const serious = worst === 'CRITICAL' || worst === 'HIGH';
    found.push({
      id: p.name + '@' + p.version,
      level: serious && p.direct && !p.dev ? 'high' : 'medium',
      text:
        `${p.name} ${p.version} has ${list.length} known ${list.length === 1 ? 'hole' : 'holes'}` +
        (worst === 'UNKNOWN' ? '.' : `, the worst rated ${worst.toLowerCase()}.`) +
        (summary ? ` ${summary.replace(/\.$/, '')}.` : '') +
        (update ? ` Update to ${update} or later.` : ' No fixed version is listed yet.') +
        (p.direct ? '' : ' It comes in through another package, so that package may need updating instead.') +
        (p.dev ? ' It is used only while building, not in the live app.' : ''),
      fix: p.direct && update ? `npm install ${p.name}@${update}` : `npm update ${p.name}\n# If that does not move it past the hole, update the package that brings it in.`,
      fixKind: 'sh',
    });
  }
  const rank = { high: 0, medium: 1 };
  return found.sort((a, b) => rank[a.level] - rank[b.level] || (a.id < b.id ? -1 : 1));
}
