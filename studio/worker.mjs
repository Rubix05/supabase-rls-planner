import { runPair } from './review.mjs';
import { PGlite } from '@electric-sql/pglite';
import { evaluate } from './engine.mjs';
import { scanProject } from './scan.mjs';

async function unpack(base64) {
  const bytes = Uint8Array.from(atob(base64), (ch) => ch.charCodeAt(0));
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).arrayBuffer();
}
self.onmessage = async ({ data: { assets, plan, setup, baseline, scan } }) => {
  try {
    const [pgliteWasmModule, initdbWasmModule, fs] = await Promise.all([
      unpack(assets.main).then((b) => WebAssembly.compile(b)),
      unpack(assets.init).then((b) => WebAssembly.compile(b)),
      unpack(assets.fs),
    ]);
    const fresh = () => new PGlite({ pgliteWasmModule, initdbWasmModule, fsBundle: new Blob([fs]) });
    if (scan) {
      const db = fresh();
      try {
        self.postMessage({ scan: await scanProject(db, scan.sql, scan) });
      } finally {
        await db.close();
      }
      return;
    }
    const output = await runPair(
      fresh,
      evaluate,
      plan,
      setup,
      baseline,
      (label) => self.postMessage({ progress: label }),
    );
    self.postMessage(output);
  } catch (e) {
    self.postMessage({ error: e.message || 'Local database could not start.' });
  }
};
