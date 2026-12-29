import { build } from 'esbuild';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
const read = (f) => readFile(f, 'utf8');
const dir = 'node_modules/@electric-sql/pglite/';
const bundle = async (entry) =>
  (
    await build({
      entryPoints: ['studio/' + entry + '.mjs'],
      bundle: true,
      write: false,
      format: 'iife',
      define: { 'import.meta.url': '"file:///offline/bundle.js"' },
      platform: 'browser',
      target: 'es2022',
      minify: true,
      external: ['node:*'],
      legalComments: 'inline',
    })
  ).outputFiles[0].text;
const pack = async (name) =>
  gzipSync(await readFile(dir + 'dist/' + name), { level: 9 }).toString('base64');
const fixtures = {};
for (const name of ['notes', 'tasks', 'review']) {
  fixtures[name] = {
    plan: JSON.parse(await read('examples/' + name + '.json')),
    setup: await read('examples/' + name + '.sql'),
  };
}
const assets = {
  main: await pack('pglite.wasm'),
  init: await pack('initdb.wasm'),
  fs: await pack('pglite.data'),
};
const official = await read('third-party/splinter/splinter.sql');
const data = JSON.stringify({ fixtures, assets, official, source: await bundle('worker') }).replaceAll(
  '<',
  '\\u003c',
);
const license =
  (await read('LICENSE')) +
  '\n\nPGlite 0.6.4 · bundled for offline use\n' +
  (await read(dir + 'LICENSE')) +
  '\n' +
  (await read('studio/postgres-notice.txt')) +
  '\n\nSplinter (Supabase’s database checks) · bundled unchanged\n' +
  (await read('third-party/splinter/LICENSE'));
const js = await bundle('app'),
  css = (await read('studio/style.css')) + '\n' + (await read('studio/guided.css'));
const guide = await read('studio/guided.html');
const output = (await read('studio/page.html'))
  .replace('<!--GUIDED-->', () => guide)
  .replace('/*STYLES*/', () => css)
  .replace('<!--LICENSE-->', () => license.replaceAll('&', '&amp;').replaceAll('<', '&lt;'))
  .replace('/*DATA*/', () => 'window.offline=' + data + ';')
  .replace('/*CODE*/', () => js.replaceAll('</script', '<\\/script'));
await mkdir('dist', { recursive: true });
await writeFile('dist/supabase-rls-planner.html', output);
console.log('Built dist/supabase-rls-planner.html');
