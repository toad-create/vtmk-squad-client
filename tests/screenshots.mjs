// Builds demo data on real servers and takes marketing screenshots of the real client (Hungarian UI). Output: OUT dir.
import { spawn, execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, mkdirSync, mkdtempSync, existsSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const root = fileURLToPath(new URL('..', import.meta.url));
const BIN = process.env.VTMK_BIN_DIR || join(root, '..', 'vtmk-speak', 'target', 'debug');
const OUT = process.env.OUT || join(root, 'tests', 'shots'); mkdirSync(OUT, { recursive: true });
const tmp = mkdtempSync(join(tmpdir(), 'vtmk-shots-'));
const procs = [];
const env0 = { ...process.env, VTMK_LICENSED_DATA: join(tmp, 'vendor') };
execFileSync('mkdir', ['-p', env0.VTMK_LICENSED_DATA]);
execFileSync(join(BIN, 'vtmk-licensed'), ['keygen'], { env: env0, stdio: 'ignore' });
const pub = execFileSync(join(BIN, 'vtmk-licensed'), ['pubkey'], { env: env0 }).toString().trim().split('\n').pop();
procs.push(spawn(join(BIN, 'vtmk-licensed'), ['serve'], { env: { ...env0, VTMK_LICENSED_LISTEN: '127.0.0.1:18200' }, stdio: 'ignore' }));
await new Promise((r) => setTimeout(r, 800));
procs.push(spawn(join(BIN, 'vtmk-speak-server'), [], { env: { ...process.env, VTMK_VENDOR_PUBLIC: pub, VTMK_LICENSE_URL: 'http://127.0.0.1:18200', VTMK_DATA_DIR: join(tmp, 'cust'), VTMK_LISTEN: '127.0.0.1:18201',
  VTMK_MEDIA_KEY: 'devkey', VTMK_MEDIA_SECRET: '0123456789abcdef0123456789abcdef', VTMK_MEDIA_URL: 'ws://127.0.0.1:17880', VTMK_PREVIEW_ALLOW_PRIVATE: '1' }, stdio: 'ignore' }));
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const web = createServer((req, res) => {
  const p = join(root, 'dist', req.url === '/' ? 'index.html' : req.url.split('?')[0]);
  if (!existsSync(p)) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': types[extname(p)] || 'application/octet-stream' }).end(readFileSync(p));
}).listen(18202);
for (let i = 0; i < 40; i++) { try { if ((await fetch('http://127.0.0.1:18201/healthz')).ok) break; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 250)); }
const API = 'http://127.0.0.1:18201';

const browser = await chromium.launch({ args: ['--host-resolver-rules=MAP demo.vtmk.hu 127.0.0.1'] });
let failed = false;
try {
  // ---- demo picture (rendered, not a real game): used as an attached image and as the link card picture
  const art = await browser.newPage({ viewport: { width: 1100, height: 620 } });
  await art.setContent(`<body style="margin:0;width:1100px;height:620px;overflow:hidden;background:linear-gradient(180deg,#0b1030 0%,#3b1d6b 45%,#e0568a 78%,#ffb36b 100%);position:relative;font-family:Segoe UI,sans-serif">
    <div style="position:absolute;left:760px;top:90px;width:120px;height:120px;border-radius:50%;background:radial-gradient(circle,#fff6d8,#ffd27a 60%,transparent 62%);box-shadow:0 0 80px #ffb36b"></div>
    <svg width="1100" height="620" style="position:absolute;left:0;top:0"><polygon points="0,520 140,330 260,450 420,260 600,470 760,330 940,480 1100,380 1100,620 0,620" fill="#1a0f3a"/><polygon points="0,570 200,440 380,540 560,430 760,560 960,450 1100,540 1100,620 0,620" fill="#0b0720"/></svg>
    <div style="position:absolute;left:60px;top:48px;color:#fff;font-size:34px;font-weight:800;letter-spacing:.08em;text-shadow:0 2px 12px #0008">ESTI GYŐZELEM</div></body>`);
  const pic = await art.screenshot({ type: 'png' });
  writeFileSync(join(tmp, 'demo.png'), pic); await art.close();

  const demo = createServer((req, res) => {
    if (req.url.startsWith('/a.png')) { res.writeHead(200, { 'content-type': 'image/png' }).end(pic); return; }
    if (req.url.startsWith('/mit-tud')) { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end('<html><head><title>x</title><meta property="og:site_name" content="vtmk.hu"><meta property="og:title" content="VTMK Squad: közösségi hang- és képszerver"><meta property="og:description" content="Saját szerver, saját adatok: hang, képernyőmegosztás, chat és fájlküldés egy helyen."><meta property="og:image" content="/a.png"></head></html>'); return; }
    res.writeHead(404).end();
  }).listen(80, '127.0.0.1');

  const json = async (method, path, token, body) => {
    const r = await fetch(API + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text(); let data = {}; try { data = JSON.parse(text); } catch { /* not json */ }
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${text}`);
    return data;
  };
  const people = {};
  for (const [name, mail] of [['Geb', 'geb@vtmk.hu'], ['Goku', 'goku@vtmk.hu'], ['Mira', 'mira@vtmk.hu'], ['Dani', 'dani@vtmk.hu'], ['Kata', 'kata@vtmk.hu'], ['Bence', 'bence@vtmk.hu']]) {
    const r = await json('POST', '/api/register', null, { name, email: mail, password: 'correct horse' });
    people[name] = { token: r.token, id: r.user.id };
  }
  const geb = people.Geb.token;
  const roles = (await json('GET', '/api/state', geb)).roles;
  const roleId = (n) => roles.find((r) => r.name === n).id;
  await json('PATCH', `/api/users/${people.Goku.id}`, geb, { role_id: roleId('Admin') });
  await json('PATCH', `/api/users/${people.Mira.id}`, geb, { role_id: roleId('Moderator') });
  await json('PATCH', '/api/server', geb, { welcome: 'Üdv a VTMK közösségi szerverén' });
  const room = async (name, topic, parent_id, password) => (await json('POST', '/api/rooms', geb, { name, topic, parent_id, password })).room ?? (await json('GET', '/api/state', geb)).rooms.find((r) => r.name === name);
  const st0 = await json('GET', '/api/state', geb);
  const lobby = st0.rooms[0];
  await json('PATCH', `/api/rooms/${lobby.id}`, geb, { name: 'Lobby', topic: 'Üdv a szerveren' });
  const cod = await room('Call of Duty 2: TDM szavazós', '', null);
  const br = await room('Battle Royale', '', cod.id);
  const sd = await room('SD', '', cod.id);
  await room('Csipet Csapat', '', null, 'titok-jelszo');
  const hunt = await room('Hunt Showdown: Bounty Hunt', '', null);
  await room('Fejlesztés', '', null);

  // online presence: sockets for everybody except Kata (offline), some people in voice rooms
  const sockets = [];
  for (const n of ['Geb', 'Goku', 'Mira', 'Dani', 'Bence']) sockets.push(new WebSocket(`ws://127.0.0.1:18201/ws?token=${people[n].token}`));
  await new Promise((r) => setTimeout(r, 800));
  await json('POST', `/api/rooms/${cod.id}/join`, people.Mira.token, {});
  await json('POST', `/api/rooms/${cod.id}/join`, people.Dani.token, {});
  await json('POST', `/api/rooms/${hunt.id}/join`, people.Bence.token, {});

  const say = (who, text) => json('POST', `/api/rooms/${lobby.id}/messages`, people[who].token, { text });
  await say('Goku', 'Sziasztok! Ma este 8-kor TDM, ki jön?');
  await say('Mira', 'Én ott leszek, hozom a csapatot 🎮');
  await say('Dani', 'Jövök, csak előbb befejezem a vacsorát 😄');
  await say('Geb', 'Remek! Itt a tegnapi meccs legjobb pillanata:');
  const fd = new FormData(); fd.append('file', new Blob([pic], { type: 'image/png' }), 'esti-gyozelem.png'); fd.append('text', 'Ez volt a vége 🔥');
  const up = await fetch(`${API}/api/rooms/${lobby.id}/files`, { method: 'POST', headers: { authorization: `Bearer ${geb}` }, body: fd });
  if (!up.ok) throw new Error('upload failed ' + up.status);
  await say('Goku', 'Ha valaki új, itt minden leírás: http://demo.vtmk.hu/mit-tud');
  await say('Kata', 'Köszi! Holnaptól én is csatlakozom 👋');

  const page = await browser.newPage({ locale: 'hu-HU', viewport: { width: 1440, height: 860 } });
  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => { window.speechSynthesis.speak = () => {}; });
  await page.goto('http://127.0.0.1:18202/');
  const polish = () => page.evaluate(() => { for (const el of document.querySelectorAll('.status span')) el.textContent = el.textContent.replace('127.0.0.1:18201', 'szerver.vtmk.hu'); });

  // 1. registration screen
  await page.fill('input >> nth=0', '127.0.0.1:18201');
  await page.click('.tabs button >> nth=1');
  await page.fill('.auth-card input >> nth=1', 'Új tag');
  await page.fill('.auth-card input[type=email]', 'uj.tag@pelda.hu');
  await page.fill('.auth-card input[type=password]', 'valami hosszú jelszó');
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(OUT, '02-regisztracio.png') });
  await page.click('.tabs button >> nth=0');
  await page.fill('.auth-card input >> nth=1', 'geb@vtmk.hu');
  await page.fill('.auth-card input[type=password]', 'correct horse');
  await page.click('.auth-card .btn.primary');
  await page.waitForSelector('.app');
  await page.waitForSelector('.lcard .ttl');
  await page.waitForFunction(() => { const i = document.querySelector('.lcard img'); return i && i.complete && i.naturalWidth > 0; });
  await page.waitForTimeout(900); await polish();
  await page.screenshot({ path: join(OUT, '01-chat.png') });

  // 3. member menu: volume, mute, role
  await page.click('.urow:has-text("Mira") >> nth=0', { button: 'right' });
  await page.waitForSelector('.ctxmenu .volrow');
  await page.locator('.ctxmenu .volrow input').evaluate((el) => { el.value = '70'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.waitForTimeout(300); await polish();
  await page.screenshot({ path: join(OUT, '03-tag-menu.png') });
  await page.mouse.click(700, 500);

  // 4. emoji picker
  await page.click('.composer button[title="Emoji"]');
  await page.waitForSelector('.emoji-pop'); await page.waitForTimeout(200);
  await page.screenshot({ path: join(OUT, '04-emoji.png') });
  await page.mouse.click(900, 400);

  // 5. settings and 6. administration
  await page.click('button[title="Beállítások"]'); await page.waitForSelector('.dialog'); await page.waitForTimeout(300);
  await page.screenshot({ path: join(OUT, '05-beallitasok.png') });
  await page.keyboard.press('Escape');
  await page.click('button[title="Kezelés"]'); await page.waitForSelector('.dialog'); await page.waitForTimeout(300);
  const tabs = await page.locator('.dialog .tabs button').allInnerTexts();
  const usersTab = tabs.findIndex((x) => /Tagok|Felhaszn/i.test(x));
  if (usersTab >= 0) { await page.locator('.dialog .tabs button').nth(usersTab).click(); await page.waitForTimeout(300); }
  await page.screenshot({ path: join(OUT, '06-kezeles.png') });
  console.log('screenshots written to', OUT, errors.length ? `(page errors: ${errors.join(' | ')})` : '');
  demo.close(); sockets.forEach((s) => s.close());
} catch (e) { failed = true; console.log('FAILED', e && e.stack || e); }
finally { await browser.close(); web.close(); procs.forEach((p) => p.kill()); }
process.exit(failed ? 1 : 0);
