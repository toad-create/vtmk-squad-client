// Launches the real Electron app (main + preload) and checks the bridge. Needs a display: xvfb-run -a node tests/electron-smoke.mjs
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
const require = createRequire(import.meta.url);
const { _electron } = require('playwright');
const root = fileURLToPath(new URL('..', import.meta.url));
let failed = 0;
const ok = (c, m) => { if (c) console.log('  ok   ' + m); else { failed++; console.log('  FAIL ' + m); } };

const app = await _electron.launch({ args: [root, '--no-sandbox', '--disable-gpu'], executablePath: require('electron') });
try {
  const win = await app.firstWindow();
  await win.waitForSelector('.auth-card', { timeout: 20000 });
  ok((await win.title()) === 'VTMK SQUAD', 'the window is titled VTMK SQUAD');
  ok(await win.evaluate(() => window.vtmk && window.vtmk.isElectron === true), 'the preload bridge is exposed to the page');
  ok(await win.evaluate(() => typeof window.require === 'undefined' && typeof window.process === 'undefined'), 'the page has no Node access');
  const sources = await win.evaluate(() => window.vtmk.sources());
  ok(Array.isArray(sources), `the screen source list can be fetched (${sources.length} source(s))`);
  if (sources.length) ok(sources.every((s) => typeof s.id === 'string' && s.thumb.startsWith('data:image')), 'sources have an id and a thumbnail');
  ok(await win.evaluate(() => window.vtmk.pickSource({ id: 'screen:0:0', audio: false })), 'a source can be chosen for the next screen share');
  const count = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
  ok(count === 1, 'exactly one window is open');
  await win.screenshot({ path: join(root, 'tests', 'out', 'electron.png') });
} catch (e) { failed++; console.log('  FAIL exception: ' + (e.stack || e)); }
finally { await app.close(); }
console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
process.exit(failed ? 1 : 0);
