// Starts the real license server and customer server, serves the built client and drives two users through it in Chromium.
import { spawn, execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, mkdirSync, mkdtempSync, existsSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, extname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const root = fileURLToPath(new URL('..', import.meta.url));
const BIN = process.env.VTMK_BIN_DIR || join(root, '..', 'vtmk-speak', 'target', 'debug');
const out = join(root, 'tests', 'out'); mkdirSync(out, { recursive: true });
let failed = 0;
const ok = (cond, msg) => { if (cond) console.log('  ok   ' + msg); else { failed++; console.log('  FAIL ' + msg); } };

// ---------------------------------------------------------------- translations: no missing keys
const { _dictionaries: D } = await import(pathToFileURL(join(root, 'src', 'i18n.js')).href);
{
  const used = new Set();
  for (const f of readdirSync(join(root, 'src')).filter((x) => x.endsWith('.js'))) {
    const code = readFileSync(join(root, 'src', f), 'utf8');
    for (const m of code.matchAll(/\bt\(\s*'([^']+)'/g)) if (!m[1].endsWith('_') && m[1] !== 'key') used.add(m[1]);
    for (const m of code.matchAll(/\bt\(\s*(?:[^'`)]*\?\s*)?'([a-z_]+)'\s*:\s*'([a-z_]+)'/g)) { used.add(m[1]); used.add(m[2]); }
  }
  for (const k of ['quality_excellent', 'quality_good', 'quality_poor', 'quality_lost', ...['manage_server', 'manage_rooms', 'manage_roles', 'manage_users', 'kick_voice', 'delete_messages', 'send_messages', 'send_files', 'speak', 'video', 'screen_share'].map((p) => `perm.${p}`)]) used.add(k);
  const missing = [];
  for (const lang of Object.keys(D)) for (const k of used) if (!(k in D[lang])) missing.push(`${lang}:${k}`);
  ok(missing.length === 0, `all ${used.size} translation keys exist in hu/en/de ${missing.length ? missing.join(', ') : ''}`);
  const sets = Object.values(D).map((d) => Object.keys(d).sort().join(','));
  ok(sets.every((s) => s === sets[0]), 'the three dictionaries have identical key sets');
}

// ---------------------------------------------------------------- servers
const tmp = mkdtempSync(join(tmpdir(), 'vtmk-e2e-'));
const procs = [];
const env0 = { ...process.env, VTMK_LICENSED_DATA: join(tmp, 'vendor') };
execFileSync('mkdir', ['-p', env0.VTMK_LICENSED_DATA]);
execFileSync(join(BIN, 'vtmk-licensed'), ['keygen'], { env: env0, stdio: 'ignore' });
const pub = execFileSync(join(BIN, 'vtmk-licensed'), ['pubkey'], { env: env0 }).toString().trim().split('\n').pop();
const start = (bin, env) => { const p = spawn(join(BIN, bin), [], { env, stdio: 'ignore' }); procs.push(p); return p; };
start('vtmk-licensed', { ...env0, VTMK_LICENSED_LISTEN: '127.0.0.1:18100' }, ['serve']);
// the licensed binary needs the "serve" argument
procs.pop().kill();
{ const p = spawn(join(BIN, 'vtmk-licensed'), ['serve'], { env: { ...env0, VTMK_LICENSED_LISTEN: '127.0.0.1:18100' }, stdio: 'ignore' }); procs.push(p); }
await new Promise((r) => setTimeout(r, 800));
start('vtmk-speak-server', { ...process.env, VTMK_VENDOR_PUBLIC: pub, VTMK_LICENSE_URL: 'http://127.0.0.1:18100', VTMK_DATA_DIR: join(tmp, 'cust'), VTMK_LISTEN: '127.0.0.1:18101',
  VTMK_MEDIA_KEY: 'devkey', VTMK_MEDIA_SECRET: '0123456789abcdef0123456789abcdef', VTMK_MEDIA_URL: 'ws://127.0.0.1:17880', VTMK_PREVIEW_ALLOW_PRIVATE: '1' });
const PNG1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const site = createServer((req, res) => {
  if (req.url.startsWith('/a.png')) { res.writeHead(200, { 'content-type': 'image/png' }).end(PNG1); return; }
  if (req.url.startsWith('/page')) { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end('<html><head><title>x</title><meta property="og:title" content="Teszt oldal &amp; co"><meta property="og:description" content="Egy rövid leírás"><meta property="og:image" content="/a.png"></head></html>'); return; }
  res.writeHead(404).end();
}).listen(18103);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const web = createServer((req, res) => {
  const p = join(root, 'dist', req.url === '/' ? 'index.html' : req.url.split('?')[0]);
  if (!existsSync(p)) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': types[extname(p)] || 'application/octet-stream' }).end(readFileSync(p));
}).listen(18102);
for (let i = 0; i < 40; i++) { try { if ((await fetch('http://127.0.0.1:18101/healthz')).ok) break; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 250)); }

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
const errors = [];
async function newUser(name) {
  const ctx = await browser.newContext({ locale: 'en-US', viewport: { width: 1280, height: 800 }, permissions: ['microphone', 'camera', 'notifications'] });
  const page = await ctx.newPage();
  await page.addInitScript(() => { window.__spoken = []; try { window.speechSynthesis.speak = (u) => { window.__spoken.push(u.text); }; } catch { /* no speech engine */ } });
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/17880|WebSocket|ERR_CONNECTION|Failed to load resource/i.test(m.text())) errors.push(`${name} console: ${m.text()}`); });
  await page.goto('http://127.0.0.1:18102/');
  return page;
}
async function register(page, name, email) {
  await page.fill('input >> nth=0', '127.0.0.1:18101');
  await page.click('.tabs button:has-text("Register")');
  await page.fill('.auth-card input >> nth=1', name);
  await page.fill('.auth-card input[type=email]', email);
  await page.fill('.auth-card input[type=password]', 'correct horse');
  await page.click('.auth-card .btn.primary');
  await page.waitForSelector('.app', { timeout: 15000 });
}

let boss, anna;
try {
  boss = await newUser('boss');
  console.log('login screen');
  await boss.screenshot({ path: join(out, '1-login.png') });
  ok(await boss.locator('.brand').first().innerText() === 'VTMK SQUAD', 'the brand reads VTMK SQUAD');

  console.log('registration and first view');
  await boss.fill('input >> nth=0', '127.0.0.1:18101');
  await boss.click('.tabs button:has-text("Register")');
  await boss.fill('.auth-card input >> nth=1', 'Bo');
  await boss.fill('.auth-card input[type=email]', 'not-an-email');
  await boss.fill('.auth-card input[type=password]', 'correct horse');
  await boss.click('.auth-card .btn.primary');
  await boss.waitForSelector('.err:has-text("valid e-mail")', { timeout: 8000 });
  ok(true, 'a bad e-mail is rejected with a translated message');
  await register(boss, 'Boss', 'boss@example.com');
  ok(await boss.locator('.room:has-text("Lobby")').count() === 1, 'the Lobby room is listed');
  ok(await boss.locator('.top .srv').count() === 1, 'the server name slot is in the top bar');
  ok(await boss.locator('.urow:has-text("Boss") .rbadge:has-text("Owner")').count() >= 1, 'the Owner badge is shown next to the name');
  ok((await boss.locator('.status').innerText()).includes('Online: 1/1'), 'status bar shows Online: 1/1');
  ok((await boss.locator('.status').innerText()).toLowerCase().includes('trial'), 'status bar shows the trial period');
  await boss.waitForFunction(() => /Ping\s*\d+ ms/.test(document.querySelector('.top .chips')?.innerText || ''), null, { timeout: 8000 });
  ok(true, 'the ping is measured');

  console.log('rooms');
  await boss.click('.sec button[title="New room"]');
  await boss.fill('.dialog input.field >> nth=0', 'Games');
  await boss.click('.dialog .btn.primary');
  await boss.waitForSelector('.room:has-text("Games")');
  ok(true, 'the owner creates a room and it appears live');

  anna = await newUser('anna');
  await register(anna, 'Anna', 'anna@example.com');
  ok(await anna.locator('.room:has-text("Games")').count() === 1, 'a second user sees the new room');
  ok(await anna.locator('button[title="Manage"]').count() === 0, 'a member has no admin button');
  await boss.waitForSelector('.urow:has-text("Anna")');
  ok((await boss.locator('.status').innerText()).includes('Online: 2/2'), 'the owner sees Online: 2/2 live');
  await boss.waitForFunction(() => window.__spoken.includes('Anna connected'), null, { timeout: 5000 });
  ok(true, 'when somebody connects, the name is announced');

  console.log('chat');
  await boss.fill('.composer textarea', 'Hello Anna https://example.com/page');
  await boss.press('.composer textarea', 'Enter');
  await anna.waitForSelector('.msg:has-text("Hello Anna")', { timeout: 8000 });
  ok(await anna.locator('.msg a[href="https://example.com/page"]').count() === 1, 'the message arrives live and the link is clickable');

  console.log('Ctrl+V image paste');
  await anna.evaluate((b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const dt = new DataTransfer(); dt.items.add(new File([bytes], 'image.png', { type: 'image/png' }));
    document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, PNG.toString('base64'));
  await anna.waitForSelector('.pend');
  ok((await anna.locator('.pend').innerText()).startsWith('screenshot-'), 'a pasted image becomes a screenshot-DATE.png attachment');
  await anna.fill('.composer textarea', 'my screen');
  await anna.click('.composer .btn.primary');
  await boss.waitForSelector('.msg img.pic', { timeout: 8000 });
  await boss.waitForFunction(() => { const i = document.querySelector('.msg img.pic'); return i && i.complete && i.naturalWidth > 0; });
  ok(true, 'the other user sees the pasted image rendered inline');
  ok(await boss.locator('.msg:has-text("my screen")').count() === 1, 'the caption is sent with the image');

  console.log('file attach and drag-and-drop');
  writeFileSyncSafe(join(tmp, 'notes.txt'), 'hello file');
  await anna.setInputFiles('.composer input[type=file]', join(tmp, 'notes.txt'));
  await anna.click('.composer .btn.primary');
  await boss.waitForSelector('.filecard:has-text("notes.txt")', { timeout: 8000 });
  const href = await boss.locator('.filecard').first().getAttribute('href');
  ok((await (await fetch(href)).text()) === 'hello file', 'the file can be downloaded with the link');
  await anna.evaluate(() => {
    const dt = new DataTransfer(); dt.items.add(new File(['dropped'], 'dropped.txt', { type: 'text/plain' }));
    const main = document.querySelector('.main');
    main.dispatchEvent(new DragEvent('dragenter', { dataTransfer: dt, bubbles: true }));
    main.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  });
  await anna.waitForSelector('.pend:has-text("dropped.txt")');
  ok(true, 'a dropped file is queued for sending');
  await anna.click('.composer .btn.primary');
  await boss.waitForSelector('.filecard:has-text("dropped.txt")', { timeout: 8000 });

  console.log('emoji, link previews');
  await anna.click('.composer button[title="Emoji"]');
  await anna.waitForSelector('.emoji-pop');
  await anna.click('.emoji-pop button >> nth=2');
  ok((await anna.locator('.composer textarea').inputValue()).length > 0, 'the emoji picker inserts an emoji into the message');
  await anna.fill('.composer textarea', '');
  const pics = await boss.locator('.msg img.pic').count();
  await anna.fill('.composer textarea', 'kep http://127.0.0.1:18103/a.png');
  await anna.press('.composer textarea', 'Enter');
  await boss.waitForFunction((n) => document.querySelectorAll('.msg img.pic').length > n, pics, { timeout: 8000 });
  ok(true, 'a link to a picture shows the picture in the chat');
  await anna.fill('.composer textarea', 'nezd http://127.0.0.1:18103/page');
  await anna.press('.composer textarea', 'Enter');
  await boss.waitForSelector('.lcard .ttl:has-text("Teszt oldal & co")', { timeout: 8000 });
  ok((await boss.locator('.lcard .dsc').first().innerText()).includes('rövid leírás'), 'a link to a page shows a card with title and description');
  await boss.waitForFunction(() => { const i = document.querySelector('.lcard img'); return i && i.complete && i.naturalWidth > 0; });
  ok(true, 'the card shows the page picture');
  await anna.fill('.composer textarea', 'https://youtu.be/dQw4w9WgXcQ');
  await anna.press('.composer textarea', 'Enter');
  await boss.waitForSelector('.lcard .play', { timeout: 8000 });
  ok(true, 'a YouTube link gets a card with a play thumbnail');
  await boss.waitForTimeout(700);
  await boss.screenshot({ path: join(out, '3-previews.png') });

  console.log('member menu: volume, mute, roles');
  await boss.click('.urow:has-text("Anna") >> nth=0', { button: 'right' });
  await boss.waitForSelector('.ctxmenu .volrow input[type=range]');
  await boss.locator('.ctxmenu .volrow input').evaluate((el) => { el.value = '30'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  const vols = await boss.evaluate(() => JSON.parse(localStorage.getItem('vtmk.settings')).userVolumes);
  ok(Object.values(vols).includes(0.3), 'every member can set the volume of another member (saved locally)');
  ok((await boss.locator('.ctxmenu .volrow .pct').innerText()) === '30%', 'the menu shows the percentage');
  await boss.mouse.click(5, 5);
  await boss.click('.urow:has-text("Anna") >> nth=0', { button: 'right' });
  await boss.click('.ctxmenu button:has-text("Role:"):has-text("Moderator")');
  await boss.waitForSelector('.urow:has-text("Anna") .rbadge:has-text("Moderator")', { timeout: 8000 });
  ok(true, 'the owner appoints a member as moderator from the member menu');
  await anna.waitForSelector('.status:has-text("Anna · Moderator")', { timeout: 8000 });
  ok(true, 'the appointed member gets the new permissions without signing in again');
  await boss.click('.urow:has-text("Anna") >> nth=0', { button: 'right' });
  await boss.click('.ctxmenu button:has-text("Mute for everyone")');
  await boss.waitForSelector('.urow:has-text("Anna") .flags .sm', { timeout: 8000 });
  ok(true, 'a moderator mute is visible next to the member');
  await anna.waitForSelector('.toast:has-text("muted you")', { timeout: 8000 });
  ok(true, 'the muted member is told about it');
  await anna.click('.urow:has-text("Boss") >> nth=0', { button: 'right' });
  ok(await anna.locator('.ctxmenu button:has-text("Mute for everyone")').count() === 0, 'a moderator cannot mute the owner');
  ok(await anna.locator('.ctxmenu .volrow').count() === 1, 'but can still change the volume of the owner');
  await anna.mouse.click(5, 5);
  await boss.click('.urow:has-text("Anna") >> nth=0', { button: 'right' });
  await boss.click('.ctxmenu button:has-text("Remove mute")');
  await boss.waitForFunction(() => !document.querySelector('.urow .flags .sm'), null, { timeout: 8000 });
  ok(true, 'the mute can be removed again');

  console.log('private messages');
  await boss.click('.urow:has-text("Anna")');
  ok((await boss.locator('.chat-head h3').innerText()).includes('Anna'), 'clicking a member opens a private chat');
  await boss.fill('.composer textarea', 'psst');
  await boss.press('.composer textarea', 'Enter');
  await anna.waitForSelector('.urow:has-text("Boss") .badge-unread', { timeout: 8000 });
  ok(true, 'the recipient sees an unread badge');
  await anna.click('.urow:has-text("Boss")');
  await anna.waitForSelector('.msg:has-text("psst")');
  ok(true, 'the private message is there after opening the chat');

  console.log('voice without a media server must fail gracefully');
  await boss.click('.room:has-text("Games")');
  await boss.dblclick('.room:has-text("Games")');
  await boss.waitForSelector('.toast.error', { timeout: 25000 });
  ok(await boss.locator('.ctl:has-text("Leave")').count() === 0, 'a failed voice join leaves no half-joined state');
  await boss.waitForFunction(() => !document.querySelector('.room.here'), null, { timeout: 5000 });
  const state = await (await fetch('http://127.0.0.1:18101/api/state', { headers: { authorization: 'Bearer ' + await boss.evaluate(() => localStorage.getItem('vtmk.token') || sessionStorage.getItem('vtmk.token')) } })).json();
  ok(state.members.every((m) => m.voice_room == null), 'the server does not list the user as being in voice');

  console.log('administration');
  await boss.click('button[title="Manage"]');
  await boss.click('.dialog .tabs button:has-text("Users")');
  await boss.waitForSelector('.dialog td:has-text("anna@example.com")');
  ok(true, 'the admin sees the e-mail addresses of the members');
  await boss.click('.dialog .tabs button:has-text("Roles")');
  ok(await boss.locator('.dialog .urow:has-text("Moderator")').count() === 1, 'the roles are listed');
  await boss.screenshot({ path: join(out, '3-admin.png') });
  await boss.keyboard.press('Escape');

  console.log('language switch');
  await boss.click('button[title="Settings"]');
  await boss.selectOption('.dialog select >> nth=0', 'de');
  await boss.waitForSelector('.dialog-head h2:has-text("Einstellungen")');
  ok(true, 'switching to German re-translates the dialog');
  await boss.keyboard.press('Escape');
  ok((await boss.locator('.status').innerText()).includes('Verbunden'), 'and the status bar');
  await boss.click('button[title="Einstellungen"]');
  await boss.selectOption('.dialog select >> nth=0', 'hu');
  await boss.keyboard.press('Escape');

  console.log('main view');
  await boss.screenshot({ path: join(out, '2a-before-leave.png') });
  await anna.close();
  await boss.waitForFunction(() => window.__spoken.some((x) => /^Anna (kilépett|disconnected|ist offline)$/.test(x)), null, { timeout: 15000 });
  ok(true, 'when somebody leaves, the name is announced');
  await boss.fill('.composer textarea', 'bye'); await boss.press('.composer textarea', 'Enter');
  await boss.click('.room:has-text("Lobby")');
  await boss.waitForTimeout(400);
  await boss.screenshot({ path: join(out, '2-main.png') });

  console.log('sign out and back in with the e-mail address');
  await boss.click('button[title="Beállítások"]');
  await boss.click('.dialog .btn.danger');
  await boss.waitForSelector('.auth-card');
  await boss.fill('.auth-card input >> nth=1', 'boss@example.com');
  await boss.fill('.auth-card input[type=password]', 'correct horse');
  await boss.click('.auth-card .btn.primary');
  await boss.waitForSelector('.app');
  ok(true, 'logging in with the e-mail address works');
  await boss.reload();
  await boss.waitForSelector('.app', { timeout: 10000 });
  ok(true, 'the session is restored after a reload');

  ok(errors.length === 0, `no script errors (${errors.length ? errors.join(' | ') : 'none'})`);
} catch (e) {
  failed++; console.log('  FAIL exception: ' + (e && e.stack || e));
  for (const [n, pg] of [['boss', boss], ['anna', anna]]) if (pg) { try { console.log(`--- ${n} sidebar:\n` + (await pg.locator('.side').innerText()) + `\n--- ${n} status: ` + (await pg.locator('.status').innerText())); await pg.screenshot({ path: join(out, `fail-${n}.png`) }); } catch { /* page gone */ } }
} finally {
  await browser.close(); web.close(); site.close(); procs.forEach((p) => p.kill());
}
function writeFileSyncSafe(p, c) { execFileSync('sh', ['-c', `printf '%s' "$1" > "$2"`, 'x', c, p]); }
console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
process.exit(failed ? 1 : 0);
