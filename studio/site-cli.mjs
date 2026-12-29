// Check the safety headers a live website sends: npm run site -- https://your-site.example
import { checkSite, siteMarkdown } from './site.mjs';
try {
  const args = process.argv.slice(2);
  const at = args.indexOf('--json');
  if (at >= 0) args.splice(at, 1);
  if (args.length !== 1 || args[0].startsWith('--'))
    throw Error('Usage: npm run site -- <address of a site you own or may test> [--json]');
  const report = await checkSite(args[0], (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(15000) }));
  process.stdout.write(at >= 0 ? JSON.stringify(report, null, 2) + '\n' : siteMarkdown(report));
} catch (e) {
  console.error(e.message);
  process.exitCode = 2;
}
