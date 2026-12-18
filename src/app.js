import { h, clear, fill, add, $, icon, toast, modal, promptBox, confirmBox, menu, fmtTime, fmtSize, fmtUptime, initial, colorFor } from './dom.js';
import { t, setLang, detectLang, roleLabel } from './i18n.js';
import { Live } from './api.js';
import { Voice } from './voice.js';
import { cue } from './sounds.js';
import { S, A, api, vtmk, saveSettings, can, roleOf, memberById, roomById, errText } from './state.js';
import { openSettings, openAdmin, openRoomDialog, openSourcePicker } from './dialogs.js';

let R = null;           // references to the main layout, null while on the login screen
let live = null;
let timers = [];
let serverFetchedAt = 0;
const msgCache = new Map();   // "r:<id>" | "d:<id>" -> {list, done}
const msgEls = new Map();     // message id -> element
let pending = [];             // files waiting to be sent
let previousChat = null;

const keyOf = (target) => (target.kind === 'room' ? `r:${target.id}` : `d:${target.id}`);

// ------------------------------------------------------------------ voice

const voice = new Voice({
  speakers: (set) => { S.speakers = set; if (R) renderTree(); },
  tiles: (list) => { S.tiles = list; if (R) { renderStage(); renderTop(); } },
  quality: (q) => { S.quality = q; if (R) renderTop(); },
  disconnected: () => {
    if (!S.voiceRoom) return;
    S.voiceRoom = null; S.camera = false; S.screen = false; S.pttHeld = false;
    api.post('/api/voice/leave').catch(() => {});
    if (R) renderAll();
  },
  error: (msg) => toast(t('voice_error', { msg }), 'error'),
});

function sendState() { live && live.send({ type: 'state', mic_muted: S.micMuted, sound_muted: S.soundMuted }); }

async function joinRoom(room, password) {
  try {
    let res;
    try { res = await api.post(`/api/rooms/${room.id}/join`, password ? { password } : {}); }
    catch (e) {
      if (e.code === 'room_locked' && !password) {
        const pw = await promptBox(t('join'), t('password_for_room', { name: room.name }), { type: 'password', okLabel: t('join') });
        if (pw == null) return;
        return joinRoom(room, pw);
      }
      throw e;
    }
    await voice.join({ url: res.url, token: res.token, roomId: room.id,
      capture: { echoCancellation: S.settings.echoCancellation, noiseSuppression: S.settings.noiseSuppression, autoGainControl: S.settings.autoGainControl },
      inputDeviceId: S.settings.inputDeviceId, outputDeviceId: S.settings.outputDeviceId });
    S.voiceRoom = room.id; S.camera = false; S.screen = false; S.pttHeld = false;
    voice.setDeafen(S.soundMuted); voice.setVolume(S.settings.volume); voice.loadUserVolumes(S.settings.userVolumes);
    if (!S.micMuted && S.settings.mode === 'voice') await voice.publishMic(true);
    sendState();
    renderAll();
  } catch (e) {
    api.post('/api/voice/leave').catch(() => {});
    S.voiceRoom = null;
    toast(e.status !== undefined ? errText(e) : t('voice_error', { msg: e.message || e }), 'error', 7000);
    renderAll();
  }
}

async function leaveVoice() {
  await voice.leave();
  S.voiceRoom = null; S.camera = false; S.screen = false; S.pttHeld = false;
  api.post('/api/voice/leave').catch(() => {});
  renderAll();
}

async function toggleMic() {
  if (selfMuted()) { toast(t('you_are_muted'), 'error'); return; }
  S.micMuted = !S.micMuted;
  if (S.voiceRoom) { if (S.micMuted) await voice.publishMic(false); else if (S.settings.mode === 'voice') await voice.publishMic(true); }
  sendState(); renderTop();
}
function toggleSound() { S.soundMuted = !S.soundMuted; voice.setDeafen(S.soundMuted); sendState(); renderTop(); }

async function toggleCamera() {
  if (!S.voiceRoom) return;
  try { await voice.setCamera(!S.camera, S.settings.cameraDeviceId); S.camera = voice.isSharing('camera'); }
  catch (e) { S.camera = false; toast(publishError(e), 'error'); }
  renderTop();
}
async function toggleScreen() {
  if (!S.voiceRoom) return;
  if (S.screen) { try { await voice.setScreen(false); } catch { /* ignore */ } S.screen = false; renderTop(); return; }
  try {
    let audio = false;
    if (vtmk.sources) { const pick = await openSourcePicker(); if (!pick) return; await vtmk.pickSource(pick); audio = !!pick.audio; }
    await voice.setScreen(true, { audio });
    S.screen = voice.isSharing('screen_share');
  } catch (e) { S.screen = false; toast(publishError(e), 'error'); }
  renderTop();
}
function publishError(e) {
  const m = String((e && e.message) || e);
  return /permission|not allowed|forbidden|cannot publish/i.test(m) && !/denied|NotAllowedError/i.test(m) ? t('not_allowed_publish') : t('voice_error', { msg: m });
}

function pttPress(on) {
  if (!S.voiceRoom || S.micMuted || S.settings.mode !== 'ptt' || S.pttHeld === on) return;
  S.pttHeld = on; voice.publishMic(on); renderTop();
}
addEventListener('keydown', (e) => {
  if (e.code !== S.settings.pttKey || e.repeat || !R) return;
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '');
  if (typing && e.key.length === 1) return;
  pttPress(true);
});
addEventListener('keyup', (e) => { if (e.code === S.settings.pttKey) pttPress(false); });
addEventListener('blur', () => pttPress(false));

// ------------------------------------------------------------------ session

function stopSession() {
  live && live.stop(); live = null;
  timers.forEach(clearInterval); timers = [];
  voice.leave();
  R = null; S.voiceRoom = null; S.tiles = []; S.liveUp = false; S.camera = false; S.screen = false;
  msgCache.clear(); msgEls.clear(); pending = [];
}

function storeToken(token, remember) {
  try { (remember ? localStorage : sessionStorage).setItem('vtmk.token', token); (remember ? sessionStorage : localStorage).removeItem('vtmk.token'); } catch { /* ignore */ }
}
function storedToken() { try { return localStorage.getItem('vtmk.token') || sessionStorage.getItem('vtmk.token') || ''; } catch { return ''; } }
function forgetToken() { try { localStorage.removeItem('vtmk.token'); sessionStorage.removeItem('vtmk.token'); } catch { /* ignore */ } }

function signOut() { forgetToken(); api.token = ''; stopSession(); showLogin(); }
A.signOut = signOut;

function applyState(st) {
  S.server = st.server; S.me = st.me; S.roles = st.roles; S.rooms = st.rooms; S.members = st.members;
  serverFetchedAt = Date.now();
}
A.refreshState = async () => { applyState(await api.get('/api/state')); if (R) renderAll(); };
A.renderAll = () => R && renderAll();
A.leaveVoice = leaveVoice;
A.applySettings = () => {
  saveSettings(); voice.setVolume(S.settings.volume);
  if (S.voiceRoom) {
    voice.setInput(S.settings.inputDeviceId); voice.setOutput(S.settings.outputDeviceId);
    if (S.settings.mode === 'ptt') { S.pttHeld = false; voice.publishMic(false); } else if (!S.micMuted) voice.publishMic(true);
  }
  if (R) renderAll();
};

// ------------------------------------------------------------------ login / locked screens

function showLogin(notice) {
  stopSession();
  const root = clear($('#root'));
  let mode = 'login';
  const card = h('div.auth-card');
  const err = h('p.err', null, notice || '');
  const inputs = {};
  const field = (key, label, props = {}) => { inputs[key] = h('input.field', { autocomplete: 'off', ...props }); return [h('label.lbl', null, label), inputs[key]]; };

  const form = () => {
    // Keep what was already typed when switching between the tabs.
    const keep = { server: inputs.server ? inputs.server.value : S.settings.server, password: inputs.password ? inputs.password.value : '' };
    clear(card);
    card.append(h('div.brand', null, 'VTMK ', h('b', null, 'SQUAD')),
      h('div.tabs', null,
        h('button', { class: mode === 'login' ? 'on' : '', onclick: () => { mode = 'login'; err.textContent = ''; form(); } }, t('sign_in')),
        h('button', { class: mode === 'register' ? 'on' : '', onclick: () => { mode = 'register'; err.textContent = ''; form(); } }, t('register'))));
    card.append(...field('server', t('server'), { value: keep.server, placeholder: t('server_hint') }));
    if (mode === 'login') card.append(...field('login', t('login_name'), { value: S.settings.login }));
    else card.append(...field('name', t('name'), { maxlength: 32 }), ...field('email', t('email'), { type: 'email' }));
    card.append(...field('password', t('password'), { type: 'password', value: keep.password }));
    if (mode === 'register') card.append(...field('invite', t('invite_code')));
    const remember = h('input', { type: 'checkbox', checked: true });
    inputs.remember = remember;
    card.append(h('label.check', null, remember, t('remember')), err,
      h('button.btn.primary', { onclick: submit }, mode === 'login' ? t('sign_in') : t('create_account')));
    card.querySelectorAll('input').forEach((i) => i.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); }));
    (inputs.server.value ? (inputs.login || inputs.name) : inputs.server).focus();
  };

  async function submit() {
    err.textContent = '';
    if (!inputs.server.value.trim()) { err.textContent = t('server_hint'); return; }
    api.setServer(inputs.server.value); api.token = '';
    err.textContent = t('connecting');
    try {
      const res = mode === 'login'
        ? await api.post('/api/login', { login: inputs.login.value, password: inputs.password.value })
        : await api.post('/api/register', { name: inputs.name.value, email: inputs.email.value, password: inputs.password.value, invite: inputs.invite.value.trim() || undefined });
      api.token = res.token;
      S.settings.server = api.base; S.settings.login = mode === 'login' ? inputs.login.value : inputs.name.value; saveSettings();
      storeToken(res.token, inputs.remember.checked);
      await enterMain();
    } catch (e) { if (e.status !== 402) err.textContent = errText(e); }
  }
  root.append(h('div.auth', null, card));
  form();
}

function showLocked(data) {
  stopSession();
  const root = clear($('#root'));
  const err = h('p.err');
  const who = h('input.field'), pw = h('input.field', { type: 'password' }), key = h('input.field', { placeholder: 'VTMK-XXXXX-XXXXX-XXXXX-XXXXX' });
  async function activate() {
    err.textContent = ''; err.classList.remove('okmsg');
    try {
      const res = await api.post('/api/license/activate', { name: who.value, password: pw.value, key: key.value });
      if (res.activated) { toast(t('activated'), 'ok'); boot(); }
      else err.textContent = t('not_activated', { state: res.license?.message || res.license?.state || '?' });
    } catch (e) { if (e.status !== 402) err.textContent = errText(e); }
  }
  root.append(h('div.auth', null, h('div.auth-card', null,
    h('div.brand', null, 'VTMK ', h('b', null, 'SQUAD')),
    h('h3', null, t('locked_title')),
    h('p.dim', null, data?.message || ''), h('p.dim', null, t('locked_text')),
    h('label.lbl', null, t('owner_login')), who, h('label.lbl', null, t('password')), pw, h('label.lbl', null, t('license_key')), key, err,
    h('button.btn.primary', { onclick: activate }, t('activate')),
    h('div.auth-foot', null, h('button.btn.small', { onclick: () => boot() }, t('retry'))))));
}
api.onLocked = (data) => showLocked(data);
api.onUnauthorized = () => { forgetToken(); showLogin(t('session_expired')); };

async function boot() {
  setLang(detectLang());
  const token = storedToken();
  if (token && S.settings.server) {
    api.setServer(S.settings.server); api.token = token;
    try { await enterMain(); return; } catch (e) { if (e.status === 402) return; if (e.status === 0) { showLogin(errText(e)); return; } }
  }
  showLogin();
}

async function enterMain() {
  const st = await api.get('/api/state');
  stopSession();
  applyState(st);
  buildLayout();
  live = new Live(api, { event: onEvent, status: (up) => { S.liveUp = up; if (R) renderStatus(); } });
  live.start();
  const first = S.rooms.slice().sort((a, b) => a.position - b.position || a.id - b.id)[0];
  renderAll();
  if (first) openChat({ kind: 'room', id: first.id });
  if (S.settings.autoJoin) {
    // everybody lands in the first room they may enter, as soon as they have signed in
    const target = treeOrder().find((r) => !r.has_password && mayEnter(r));
    if (target) setTimeout(() => { if (R && !S.voiceRoom) joinRoom(target); }, 500);
  }
  pingNow();
  timers.push(setInterval(pingNow, 5000), setInterval(statsNow, 3000), setInterval(() => R && renderStatus(), 30000));
}

async function pingNow() {
  if (!R) return;
  const t0 = performance.now();
  try { await fetch(`${api.base}/healthz`, { cache: 'no-store' }); S.ping = Math.round(performance.now() - t0); } catch { S.ping = null; }
  renderTop();
}
async function statsNow() { if (!R || !S.voiceRoom) return; const v = await voice.stats(); if (v !== null) { S.loss = v; renderTop(); } }

// ------------------------------------------------------------------ live events

function upsert(list, item) { const i = list.findIndex((x) => x.id === item.id); if (i >= 0) list[i] = item; else list.push(item); }

function onEvent(ev) {
  if (!R) return;
  switch (ev.type) {
    case 'hello': applyState(ev.state); renderAll(); reloadCurrentChat(); break;
    case 'presence': {
      const roleChanged = S.me && ev.member.id === S.me.id && S.me.role_id !== ev.member.role_id;
      const before = S.members.find((x) => x.id === ev.member.id);
      if (S.me && ev.member.id !== S.me.id) announce(before, ev.member);
      upsert(S.members, ev.member); renderTree(); renderTop(); renderStatus();
      if (roleChanged) A.refreshState().catch(() => {}); // my own permissions changed (e.g. appointed moderator)
      break;
    }
    case 'message': addMessage(ev.message, true); break;
    case 'message_deleted': removeMessage(ev.id); break;
    case 'room': upsert(S.rooms, ev.room); renderTree(); renderChatHead(); break;
    case 'room_deleted': S.rooms = S.rooms.filter((r) => r.id !== ev.id); if (S.chat.kind === 'room' && S.chat.id === ev.id) { const f = S.rooms[0]; if (f) openChat({ kind: 'room', id: f.id }); } renderTree(); break;
    case 'role': upsert(S.roles, ev.role); renderTree(); break;
    case 'role_deleted': S.roles = S.roles.filter((r) => r.id !== ev.id); renderTree(); break;
    case 'member_removed': S.members = S.members.filter((m) => m.id !== ev.id); renderTree(); break;
    case 'server': S.server = ev.server; serverFetchedAt = Date.now(); renderStatus(); renderTop(); break;
    case 'moved': {
      const target = roomById(ev.room_id);
      toast(t('moved_by', { by: ev.by, room: ev.room_name }), 'ok');
      if (target) { openChat({ kind: 'room', id: target.id }); joinRoom(target); }
      break;
    }
    case 'server_muted':
      if (ev.muted) { toast(t('muted_by', { by: ev.by }), 'error'); voice.publishMic(false).catch(() => {}); }
      else { toast(t('released_by', { by: ev.by }), 'ok'); if (S.voiceRoom && !S.micMuted && S.settings.mode === 'voice') voice.publishMic(true).catch(() => {}); }
      renderTop(); break;
    case 'kicked': toast(t('kicked_by', { by: ev.by }), 'error'); leaveVoice(); break;
    case 'banned': toast(t('banned'), 'error'); signOut(); break;
    default: break;
  }
  if (ev.type === 'presence' && S.me && ev.member.id === S.me.id) { /* own presence echo */ }
}

// ------------------------------------------------------------------ layout

function buildLayout() {
  const root = clear($('#root'));
  R = {
    top: h('div.top'), tree: h('div.side'), stage: h('div.stage', { style: { display: 'none' } }),
    chatHead: h('div.chat-head'), msgs: h('div.msgs'), status: h('div.status'),
    pendBox: h('div.chips2'),
    ta: h('textarea', { rows: 1, placeholder: '' }),
  };
  R.ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage(); } });
  R.ta.addEventListener('input', () => { R.ta.style.height = 'auto'; R.ta.style.height = `${Math.min(140, R.ta.scrollHeight)}px`; });
  const fileInput = h('input', { type: 'file', multiple: true, style: { display: 'none' }, onchange: (e) => { [...e.target.files].forEach(addPending); e.target.value = ''; } });
  R.composer = h('div.composer', null, h('div.drop', null, t('drop_here')), R.pendBox,
    h('div.line', null, h('button.icon-btn', { title: t('attach'), onclick: () => fileInput.click() }, icon('paperclip', 20)), h('button.icon-btn', { title: t('emoji'), onclick: (e) => toggleEmoji(e.currentTarget) }, icon('smile', 20)), fileInput, R.ta,
      h('button.btn.primary', { onclick: sendMessage, title: t('send') }, icon('send', 16))),
    h('div.hint', null, t('paste_hint')));
  R.main = h('div.main', null, R.stage, R.chatHead, R.msgs, R.composer);
  root.append(h('div.app', null, R.top, h('div.body', null, R.tree, R.main), R.status));

  let depth = 0;
  R.main.addEventListener('dragenter', (e) => { if (e.dataTransfer?.types?.includes('Files')) { depth++; R.main.classList.add('dragging'); } });
  R.main.addEventListener('dragover', (e) => { if (e.dataTransfer?.types?.includes('Files')) e.preventDefault(); });
  R.main.addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); if (!depth) R.main.classList.remove('dragging'); });
  R.main.addEventListener('drop', (e) => { e.preventDefault(); depth = 0; R.main.classList.remove('dragging'); [...(e.dataTransfer?.files || [])].forEach(addPending); });
}

function renderAll() { renderTop(); renderTree(); renderStage(); renderChatHead(); renderStatus(); renderPending(); }

function renderTop() {
  if (!R) return;
  const inVoice = !!S.voiceRoom;
  const modeLabel = S.settings.mode === 'ptt' ? t('ptt') : t('mic');
  const micOn = !S.micMuted && !selfMuted() && (S.settings.mode === 'voice' || S.pttHeld);
  const ctl = (cls, ico, label, onclick, title, disabled) => h('button', { class: `ctl ${cls}`, onclick, title, disabled: disabled || null }, icon(ico), label);
  const chips = h('div.chips', null,
    h('span.chip', null, icon('wifi', 14), t('ping'), ' ', h('b', null, S.ping == null ? '—' : `${S.ping} ms`)),
    inVoice && h('span.chip', null, t('loss'), ' ', h('b', null, S.loss == null ? '—' : `${S.loss.toFixed(1)}%`)),
    inVoice && h('span.chip', null, t('codec'), ' ', h('b', null, 'Opus')),
    inVoice && S.quality && h('span.chip', null, h('span', { class: `dot ${S.quality}` }), t('quality_' + S.quality)),
    inVoice && h('span.chip', null, icon('volume', 14), h('b', null, roomById(S.voiceRoom)?.name || '')));
  fill(R.top,
    h('div.brand', null, 'VTMK ', h('b', null, 'SQUAD')), h('span.srv', null, S.server?.name && S.server.name !== 'VTMK SQUAD' ? S.server.name : ''), chips,
    h('div.controls', null,
      ctl(S.micMuted ? 'off' : micOn ? 'on' : '', S.micMuted ? 'mic-off' : 'mic', modeLabel, toggleMic, S.micMuted ? t('mic_on') : t('mic_off')),
      ctl(S.soundMuted ? 'off' : '', S.soundMuted ? 'headphones-off' : 'headphones', t('sound'), toggleSound, S.soundMuted ? t('sound_on') : t('sound_off')),
      ctl(S.camera ? 'accent' : '', S.camera ? 'video' : 'video-off', '', toggleCamera, S.camera ? t('camera_off') : t('camera_on'), !inVoice),
      ctl(S.screen ? 'hot' : '', 'monitor', '', toggleScreen, S.screen ? t('stop_screen') : t('share_screen'), !inVoice),
      inVoice && ctl('off', 'logout', t('leave_voice'), leaveVoice, t('leave_voice')),
      (can('manage_server') || can('manage_rooms') || can('manage_users') || can('manage_roles')) && h('button.icon-btn', { title: t('admin'), onclick: () => openAdmin() }, icon('shield', 20)),
      h('button.icon-btn', { title: t('settings'), onclick: () => openSettings() }, icon('sliders', 20))));
}

function badge(member) {
  const role = roleOf(member);
  if (!role || role.name === 'Member') return null;
  return h('span.rbadge', { style: { color: role.color, borderColor: role.color } }, roleLabel(role.name));
}

/** Sound cues when somebody comes online / goes offline, or enters / leaves my voice room. */
function announce(before, m) {
  if (!before) { if (m.online) cue('join', m.name); return; }
  if (!before.online && m.online) cue('join', m.name);
  else if (before.online && !m.online) cue('leave', m.name);
  if (S.voiceRoom) {
    if (m.voice_room === S.voiceRoom && before.voice_room !== S.voiceRoom) cue('room_join');
    else if (before.voice_room === S.voiceRoom && m.voice_room !== S.voiceRoom) cue('room_leave');
  }
}

function userRow(m, { inRoom }) {
  const role = roleOf(m);
  const speaking = S.speakers.has(m.id);
  const row = h('div', { class: `urow ${speaking ? 'speaking' : ''} ${!m.online && !inRoom ? 'offline' : ''}`,
    onclick: () => { if (m.id !== S.me.id) openChat({ kind: 'dm', id: m.id }); },
    oncontextmenu: (e) => { e.preventDefault(); userMenu(e, m); } },
    h('span.av', { style: { background: role?.color && role.name !== 'Member' ? role.color : colorFor(m.name) } }, initial(m.name)),
    h('span.nm', { title: m.name }, m.name), badge(m),
    h('span.flags', null, m.server_muted && h('span.sm', { title: t('muted_by_mod') }, icon('mic-off', 14)), m.mic_muted && icon('mic-off', 14), m.sound_muted && icon('headphones-off', 14)));
  return row;
}

const outranks = (m) => { const r = roleOf(m); return S.me.position >= 100 || !r || r.position < S.me.position; };
const selfMuted = () => !!(S.me && memberById(S.me.id)?.server_muted);

function volumeItem(m) {
  const cur = S.settings.userVolumes[m.id] ?? 1;
  const pct = h('span.pct', null, `${Math.round(cur * 100)}%`);
  const slider = h('input', { type: 'range', min: 0, max: 100, value: Math.round(cur * 100), oninput: (e) => {
    const v = Number(e.target.value) / 100;
    S.settings.userVolumes[m.id] = v; pct.textContent = `${Math.round(v * 100)}%`; voice.setUserVolume(m.id, v); saveSettings();
  } });
  return { node: h('div.volrow', null, h('span', null, icon('volume', 14), ' ', t('volume')), slider, pct) };
}

function userMenu(e, m) {
  const items = [];
  const other = m.id !== S.me.id;
  if (other) items.push({ label: t('send_message'), run: () => openChat({ kind: 'dm', id: m.id }) });
  if (other) {
    const quiet = (S.settings.userVolumes[m.id] ?? 1) === 0;
    items.push('-', volumeItem(m), { label: quiet ? t('unmute_me') : t('mute_me'), run: () => {
      S.settings.userVolumes[m.id] = quiet ? 1 : 0; voice.setUserVolume(m.id, quiet ? 1 : 0); saveSettings();
    } });
  }
  if (other && can('kick_voice') && outranks(m)) {
    const fail = (er) => toast(errText(er), 'error');
    items.push('-', { label: m.server_muted ? t('unmute_all') : t('mute_all'), run: () => api.post(`/api/users/${m.id}/mute`, { muted: !m.server_muted }).catch(fail) });
    if (m.voice_room != null) items.push({ label: t('kick'), danger: true, run: () => api.post(`/api/users/${m.id}/kick`).catch(fail) });
  }
  if (other && can('move_users') && outranks(m) && S.rooms.length > 1) {
    items.push('-', { label: t('move_to'), run: () => {
      const list = treeOrder().map((r) => ({ label: t('move_into', { room: r.name }), run: () => api.post(`/api/users/${m.id}/move`, { room_id: r.id }).catch((er) => toast(errText(er), 'error')) }));
      menu(e.clientX, e.clientY, list);
    } });
  }
  if (other && can('manage_users') && outranks(m)) {
    const assignable = S.roles.filter((r) => (r.position < S.me.position || S.me.position >= 100) && r.id !== m.role_id);
    if (assignable.length) items.push('-');
    for (const r of assignable.sort((a, b) => b.position - a.position)) {
      items.push({ label: t('set_role', { role: roleLabel(r.name) }), run: async () => {
        try { await api.patch(`/api/users/${m.id}`, { role_id: r.id }); toast(t('saved'), 'ok'); } catch (er) { toast(errText(er), 'error'); }
      } });
    }
    items.push('-', { label: t('users'), run: () => openAdmin('users') });
  }
  if (items.length) menu(e.clientX, e.clientY, items);
}

/** Rooms reserved for a rank are shown to everybody but only open for that rank (and room managers). */
const mayEnter = (r) => !r.min_position || r.min_position <= S.me.position || can('manage_rooms');
function treeOrder() {
  const sorted = S.rooms.slice().sort((a, b) => a.position - b.position || a.id - b.id);
  const ids = new Set(sorted.map((r) => r.id)), kids = new Map(), out = [];
  for (const r of sorted) { const p = r.parent_id != null && ids.has(r.parent_id) ? r.parent_id : 0; if (!kids.has(p)) kids.set(p, []); kids.get(p).push(r); }
  const walk = (p) => { for (const r of kids.get(p) || []) { out.push(r); walk(r.id); } };
  walk(0);
  return out;
}

function renderTree() {
  if (!R) return;
  const sorted = S.rooms.slice().sort((a, b) => a.position - b.position || a.id - b.id);
  const ids = new Set(sorted.map((r) => r.id));
  const kids = new Map();
  for (const r of sorted) { const p = r.parent_id != null && ids.has(r.parent_id) ? r.parent_id : 0; if (!kids.has(p)) kids.set(p, []); kids.get(p).push(r); }
  const box = h('div');
  const walk = (parent, depth) => {
    for (const r of kids.get(parent) || []) {
      const here = S.voiceRoom === r.id;
      const unread = S.unread[`r:${r.id}`] || 0;
      const reserved = !mayEnter(r);
      box.append(h('div', { class: `room ${S.chat.kind === 'room' && S.chat.id === r.id ? 'sel' : ''} ${here ? 'here' : ''} ${reserved ? 'reserved' : ''}`, title: reserved ? t('room_restricted_hint') : '', style: { paddingLeft: `${8 + depth * 16}px` },
        onclick: () => openChat({ kind: 'room', id: r.id }), ondblclick: () => joinRoom(r),
        oncontextmenu: (e) => { e.preventDefault(); roomMenu(e, r); } },
        icon(r.has_password || reserved ? 'lock' : 'hash', 15), h('span.nm', { title: r.topic || r.name }, r.name),
        unread > 0 && h('span.badge-unread', null, unread),
        r.voice_count > 0 && h('span.cnt', null, r.max_users ? `${r.voice_count}/${r.max_users}` : r.voice_count),
        h('button.icon-btn.join', { title: t('join_voice'), onclick: (e) => { e.stopPropagation(); joinRoom(r); } }, icon('volume', 15))));
      for (const m of S.members.filter((x) => x.voice_room === r.id)) box.append(h('div', { style: { paddingLeft: `${depth * 16 + 14}px` } }, userRow(m, { inRoom: true })));
      walk(r.id, depth + 1);
    }
  };
  walk(0, 0);
  const sec = (label, extra) => h('div.sec', null, h('span', null, label), extra);
  const online = S.members.filter((m) => m.online), offline = S.members.filter((m) => !m.online);
  fill(R.tree,
    sec(t('rooms'), can('manage_rooms') && h('button.icon-btn', { title: t('new_room'), onclick: () => openRoomDialog() }, icon('plus', 15))),
    S.rooms.length ? box : h('div.empty', null, t('no_rooms')),
    sec(`${t('online')} — ${online.length}`), online.map((m) => dmWrap(m)),
    offline.length > 0 && sec(`${t('offline')} — ${offline.length}`), offline.map((m) => dmWrap(m)));
}
function dmWrap(m) {
  const unread = S.unread[`d:${m.id}`] || 0;
  const row = userRow(m, { inRoom: false });
  if (unread) row.append(h('span.badge-unread', null, unread));
  return row;
}
function roomMenu(e, r) {
  const items = [{ label: t('join_voice'), run: () => joinRoom(r) }];
  if (can('manage_rooms')) items.push('-', { label: t('edit_room'), run: () => openRoomDialog(r) },
    { label: t('delete_room'), danger: true, run: async () => { if (await confirmBox(t('confirm_delete_room', { name: r.name }), t('delete'))) api.del(`/api/rooms/${r.id}`).catch((er) => toast(errText(er), 'error')); } });
  menu(e.clientX, e.clientY, items);
}

const tileEls = new Map();
function renderStage() {
  if (!R) return;
  const ids = new Set(S.tiles.map((x) => x.id));
  for (const [id, entry] of tileEls) if (!ids.has(id)) { try { entry.track.detach(entry.video); } catch { /* gone */ } entry.el.remove(); tileEls.delete(id); }
  for (const tile of S.tiles) {
    if (tileEls.has(tile.id)) continue;
    const video = tile.track.attach(); video.muted = true;
    const m = memberById(tile.userId);
    const label = tile.local ? (tile.kind === 'screen' ? t('you_share_screen') : t('you_share_camera')) : t(tile.kind === 'screen' ? 'screen_of' : 'camera_of', { name: m ? m.name : '?' });
    const el = h('div.tile', null, video, h('div.lab', null, label), h('button.icon-btn.fs', { title: t('fullscreen'), onclick: () => video.requestFullscreen && video.requestFullscreen() }, icon('maximize', 16)));
    video.addEventListener('dblclick', () => video.requestFullscreen && video.requestFullscreen());
    R.stage.append(el); tileEls.set(tile.id, { el, video, track: tile.track });
  }
  R.stage.style.display = S.tiles.length ? 'grid' : 'none';
}

function renderStatus() {
  if (!R) return;
  const online = S.members.filter((m) => m.online).length;
  const lic = S.server?.license;
  let licText = '';
  if (lic) {
    if (lic.state === 'trial' && lic.trial_ends_at) licText = t('trial_until', { date: new Date(lic.trial_ends_at * 1000).toLocaleDateString() });
    else if (lic.state === 'full') licText = lic.holder ? t('license_holder', { holder: lic.holder }) : t('license_full');
    else licText = lic.message || lic.state;
    if (lic.offline) licText += ` (${t('offline_lease')})`;
  }
  const up = S.server ? S.server.uptime_secs + Math.round((Date.now() - serverFetchedAt) / 1000) : 0;
  fill(R.status,
    h('span', null, h('span', { class: `dot ${S.liveUp ? 'on' : 'bad'}` }), ' ', S.liveUp ? t('connected') : t('reconnecting'), ' · ', api.base.replace(/^https?:\/\//, '')),
    h('span', null, t('online_count', { n: online, total: S.members.length })), h('span', null, t('uptime', { t: fmtUptime(up) })),
    h('span', null, licText), h('span.sp'), h('span', null, S.me ? `${S.me.name} · ${roleLabel(S.me.role)}` : ''),
    h('span', null, t('version', { v: document.querySelector('meta[name=app-version]')?.content || '' })));
}

// ------------------------------------------------------------------ chat

function renderChatHead() {
  if (!R) return;
  const c = S.chat;
  clear(R.chatHead);
  if (c.kind === 'room') {
    const r = roomById(c.id);
    add(R.chatHead, icon(r?.has_password ? 'lock' : 'hash', 18), h('h3', null, r?.name || ''), r?.topic && h('span.tp', null, r.topic), h('span', { style: { flex: 1 } }),
      r && S.voiceRoom !== r.id && h('button.btn.small', { onclick: () => joinRoom(r) }, icon('volume', 14), ' ', t('join_voice')));
    R.ta.placeholder = t('message_in', { name: r ? `# ${r.name}` : '' });
  } else {
    const m = memberById(c.id);
    add(R.chatHead, icon('user', 18), h('h3', null, t('dm_with', { name: m?.name || '?' })), h('span', { style: { flex: 1 } }),
      h('button.btn.small', { onclick: () => { const f = previousChat && previousChat.kind === 'room' ? previousChat : { kind: 'room', id: S.voiceRoom || S.rooms[0]?.id }; openChat(f); } }, t('back_to_room')));
    R.ta.placeholder = t('message_to', { name: m?.name || '' });
  }
}

async function openChat(target) {
  if (!R) return;
  if (S.chat.kind !== target.kind || S.chat.id !== target.id) previousChat = S.chat;
  S.chat = target;
  S.unread[keyOf(target)] = 0;
  renderChatHead(); renderTree();
  const cache = msgCache.get(keyOf(target));
  if (cache) { syncMsgs(true); } else { clear(R.msgs); msgEls.clear(); await loadHistory(); }
  R.ta.focus();
}

async function reloadCurrentChat() { msgCache.clear(); msgEls.clear(); if (R) { clear(R.msgs); await loadHistory(); } }

async function loadHistory(before) {
  const target = S.chat, key = keyOf(target);
  const base = target.kind === 'room' ? `/api/rooms/${target.id}/messages` : `/api/dm/${target.id}`;
  let res;
  try { res = await api.get(`${base}?limit=50${before ? `&before=${before}` : ''}`); }
  catch (e) {
    if (e.code === 'room_locked' && target.kind === 'room') {
      const r = roomById(target.id);
      const pw = await promptBox(t('join'), t('password_for_room', { name: r?.name || '' }), { type: 'password', okLabel: t('join') });
      if (pw != null) {
        try { await api.post(`/api/rooms/${target.id}/unlock`, { password: pw }); return loadHistory(before); } catch (e2) { toast(errText(e2), 'error'); }
      }
      const back = previousChat && !(previousChat.kind === 'room' && previousChat.id === target.id) ? previousChat : S.rooms.find((x) => !x.has_password);
      if (back) openChat(back.kind ? back : { kind: 'room', id: back.id });
      return;
    }
    toast(errText(e), 'error'); return;
  }
  const entry = msgCache.get(key) || { list: [], done: false };
  const known = new Set(entry.list.map((m) => m.id));
  entry.list = [...res.messages.filter((m) => !known.has(m.id)), ...entry.list].sort((a, b) => a.id - b.id);
  if (res.messages.length < 50) entry.done = true;
  msgCache.set(key, entry);
  if (keyOf(S.chat) === key) syncMsgs(!before);
}

function messageKey(m) { return m.room_id != null ? `r:${m.room_id}` : `d:${m.user_id === S.me.id ? m.to_user_id : m.user_id}`; }

function addMessage(m, fromLive) {
  const key = messageKey(m);
  const entry = msgCache.get(key);
  if (entry) { if (entry.list.some((x) => x.id === m.id)) return; entry.list.push(m); entry.list.sort((a, b) => a.id - b.id); }
  const mine = m.user_id === S.me.id;
  const viewing = keyOf(S.chat) === key;
  if (viewing) { syncMsgs(true); if (fromLive) msgEls.get(m.id)?.classList.add('fresh'); }
  if (fromLive && !mine && (!viewing || document.hidden || !document.hasFocus())) {
    if (!viewing) { S.unread[key] = (S.unread[key] || 0) + 1; renderTree(); }
    if (m.room_id == null || viewing) notify(m);
  }
}
function removeMessage(id) {
  for (const entry of msgCache.values()) entry.list = entry.list.filter((m) => m.id !== id);
  const el = msgEls.get(id); if (el) { el.remove(); msgEls.delete(id); }
  syncMsgs(false);
}
function notify(m) {
  if (!S.settings.notifications) return;
  try { if (typeof Notification !== 'undefined' && Notification.permission !== 'denied') {
    const show = () => new Notification(m.user_name, { body: m.text || m.file?.name || '' });
    if (Notification.permission === 'granted') show(); else Notification.requestPermission().then((p) => p === 'granted' && show());
  } } catch { /* ignore */ }
  vtmk.flash && vtmk.flash();
}


// ---- link previews: pictures and videos are shown directly, other links get a small card (title, text, picture)
const IMG_RE = /\.(png|jpe?g|gif|webp|avif|bmp)(\?[^#]*)?(#.*)?$/i;
const VID_RE = /\.(mp4|webm|ogv|mov)(\?[^#]*)?(#.*)?$/i;
const previews = new Map();
function youtubeId(href) {
  try {
    const u = new URL(href); let id = null;
    if (u.hostname === 'youtu.be') id = u.pathname.slice(1);
    else if (/(^|\.)youtube\.com$/.test(u.hostname)) { id = u.pathname === '/watch' ? u.searchParams.get('v') : (u.pathname.match(/^\/(?:shorts|embed|live)\/([\w-]+)/) || [])[1]; }
    return id && /^[\w-]{6,20}$/.test(id) ? id : null;
  } catch { return null; }
}
function linkPreview(href) {
  let path = '';
  try { const u = new URL(href); path = u.pathname + u.search; } catch { return null; }
  if (IMG_RE.test(path)) { const img = h('img.pic', { src: href, alt: '', loading: 'lazy', onclick: () => lightbox(href) }); img.onerror = () => img.remove(); return img; }
  if (VID_RE.test(path)) { const v = h('video.vid', { src: href, controls: true, preload: 'metadata' }); v.onerror = () => v.remove(); return v; }
  const yt = youtubeId(href);
  const thumb = yt ? `https://i.ytimg.com/vi/${yt}/hqdefault.jpg` : null;
  const img = h('img', { alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' }); img.onerror = () => img.remove();
  const site = h('div.site'), title = h('div.ttl'), desc = h('div.dsc');
  const card = h('a.lcard', { href, target: '_blank', rel: 'noopener noreferrer' }, thumb ? h('div.pic', null, img, h('span.play', null, '▶')) : img, h('div.info', null, site, title, desc));
  if (thumb) img.src = thumb; else img.style.display = 'none';
  const fill_ = (p) => {
    site.textContent = p.site || ''; title.textContent = p.title || ''; desc.textContent = p.description || '';
    if (p.image && !thumb) { img.referrerPolicy = 'no-referrer'; img.src = p.image; img.style.display = ''; }
    if (!p.title && !p.description && !p.image && !thumb) card.remove();
  };
  if (yt) site.textContent = 'YouTube';
  let job = previews.get(href);
  if (!job) { job = api.get(`/api/preview?url=${encodeURIComponent(href)}`).then((r) => r.preview).catch(() => null); previews.set(href, job); }
  job.then((p) => { if (p) fill_(p); else if (!yt) card.remove(); });
  return card;
}

const URL_RE = /(https?:\/\/[^\s<]+[^\s<.,;:!?)\]'"])/g;
function linkify(text) {
  const out = []; let last = 0; let m;
  URL_RE.lastIndex = 0;
  while ((m = URL_RE.exec(text))) { if (m.index > last) out.push(text.slice(last, m.index)); out.push(h('a', { href: m[0], target: '_blank', rel: 'noopener noreferrer' }, m[0])); last = m.index + m[0].length; }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

const EMOJI = [
  ['😀','😃','😄','😁','😆','😅','🤣','😂','🙂','😉','😊','😇','🥰','😍','🤩','😘','😋','😛','😜','🤪','😎','🤓','🥳','😏','😒','🙄','😬','😮','😲','🥺','😢','😭','😤','😡','🤬','😱','😴','🤔','🤗','🤭','🫡','🫠','😶','😐','🙃','🤤','🥵','🥶','🤯','😵','🤕','🤒','😷'],
  ['👍','👎','👌','✌️','🤞','🤟','🤘','👏','🙌','🙏','💪','👋','🤝','☝️','👆','👇','👈','👉','🖕','✊','👊','🫶','❤️','🧡','💛','💚','💙','💜','🖤','🤍','💔','💯','🔥','✨','⭐','💥','💢','💤','🎉','🎊','🏆','🥇'],
  ['🎮','🕹️','🎧','🎤','🎵','🎶','📷','📹','💻','🖥️','📱','⌨️','🖱️','💡','🔧','⚙️','🔒','🔑','📌','📎','✅','❌','⚠️','❓','❗','➕','➖','▶️','⏸️','🔊','🔇','🔔','📢','⏰','🚀','🛠️'],
  ['🐶','🐱','🐭','🐹','🐰','🦊','🐻','🐼','🐨','🐯','🦁','🐮','🐷','🐸','🐵','🐔','🐧','🐦','🦆','🦉','🐺','🐴','🦄','🐝','🦋','🐢','🐍','🐙','🐬','🐳','🦈','🌵','🌲','🌸','🌞','🌙','⛅','🌈','❄️','🌊'],
  ['🍎','🍌','🍉','🍇','🍓','🍒','🍑','🥑','🍅','🥕','🌽','🍞','🧀','🍗','🍖','🍔','🍟','🍕','🌭','🌮','🍣','🍜','🍝','🍰','🍩','🍪','🍫','🍿','☕','🍵','🍺','🍻','🥂','🍷','🥃','🧃'],
];
let emojiPop = null;
function toggleEmoji(anchor) {
  if (emojiPop) { emojiPop.remove(); emojiPop = null; return; }
  const pick = (ch) => {
    const ta = R.ta, a = ta.selectionStart ?? ta.value.length, b = ta.selectionEnd ?? a;
    ta.value = ta.value.slice(0, a) + ch + ta.value.slice(b);
    ta.selectionStart = ta.selectionEnd = a + ch.length; ta.focus();
    ta.dispatchEvent(new Event('input'));
  };
  emojiPop = h('div.emoji-pop', null, EMOJI.map((row) => h('div.emoji-row', null, row.map((ch) => h('button', { type: 'button', onclick: () => pick(ch) }, ch)))));
  document.body.append(emojiPop);
  const r = anchor.getBoundingClientRect();
  emojiPop.style.left = `${Math.max(6, Math.min(r.left, innerWidth - emojiPop.offsetWidth - 6))}px`;
  emojiPop.style.top = `${Math.max(6, r.top - emojiPop.offsetHeight - 8)}px`;
  const off = (e) => { if (emojiPop && !emojiPop.contains(e.target) && !anchor.contains(e.target)) { emojiPop.remove(); emojiPop = null; removeEventListener('mousedown', off, true); } };
  setTimeout(() => addEventListener('mousedown', off, true), 0);
}

function lightbox(src) {
  const box = h('div.lightbox', { onclick: () => box.remove() }, h('img', { src }));
  document.body.append(box);
}

function messageEl(m) {
  const member = memberById(m.user_id);
  const role = member && roleOf(member);
  const canDelete = m.user_id === S.me.id || (m.room_id != null && can('delete_messages'));
  const body = h('div', { style: { minWidth: 0 } }, h('div.meta', null, h('span.who', { style: { color: role && role.name !== 'Member' ? role.color : undefined } }, m.user_name), h('span.tm', null, fmtTime(m.created_at))));
  if (m.text) {
    body.append(h('div.txt', null, linkify(m.text)));
    URL_RE.lastIndex = 0;
    const first = URL_RE.exec(m.text);
    if (first) { const pv = linkPreview(first[0]); if (pv) body.append(pv); }
  }
  if (m.file) {
    const url = api.fileUrl(m.file.id);
    if (m.file.mime.startsWith('image/')) body.append(h('img.pic', { src: url, alt: m.file.name, loading: 'lazy', title: m.file.name, onclick: () => lightbox(url) }));
    else body.append(h('a.filecard', { href: url, download: m.file.name, title: t('download') }, icon('file', 22), h('span', null, m.file.name, h('small', null, fmtSize(m.file.size))), icon('download', 16)));
  }
  return h('div.msg', { dataset: { id: m.id, uid: m.user_id, at: m.created_at } },
    h('span.av', { style: { background: role && role.name !== 'Member' ? role.color : colorFor(m.user_name) } }, initial(m.user_name)), body,
    canDelete && h('button.icon-btn.del', { title: t('delete_message'), onclick: () => api.del(`/api/messages/${m.id}`).catch((e) => toast(errText(e), 'error')) }, icon('trash', 15)));
}

function syncMsgs(stick) {
  if (!R) return;
  const key = keyOf(S.chat), entry = msgCache.get(key);
  const box = R.msgs;
  const nearBottom = stick || box.scrollHeight - box.scrollTop - box.clientHeight < 80;
  const list = entry ? entry.list : [];
  const wanted = new Set(list.map((m) => m.id));
  for (const [id, el] of msgEls) if (!wanted.has(id)) { el.remove(); msgEls.delete(id); }
  box.querySelectorAll('.empty, .older').forEach((e) => e.remove());
  if (entry && !entry.done && list.length) box.append(h('div.older', { style: { textAlign: 'center', padding: '6px' } }, h('button.btn.small', { onclick: () => loadHistory(list[0].id) }, t('load_older'))));
  let prev = null;
  for (const m of list) {
    let el = msgEls.get(m.id);
    if (!el) { el = messageEl(m); msgEls.set(m.id, el); }
    el.classList.toggle('cont', !!prev && prev.user_id === m.user_id && m.created_at - prev.created_at < 300);
    box.append(el); prev = m;
  }
  if (!list.length) box.append(h('div.empty', null, t('no_messages')));
  const older = box.querySelector('.older'); if (older) box.prepend(older);
  if (nearBottom) box.scrollTop = box.scrollHeight;
}

function addPending(file) {
  if (!file) return;
  if (file.type.startsWith('image/') && (!file.name || /^image\.\w+$/i.test(file.name))) {
    const d = new Date(), p = (n) => String(n).padStart(2, '0');
    const ext = file.type.split('/')[1].replace('jpeg', 'jpg');
    file = new File([file], `screenshot-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.${ext}`, { type: file.type });
  }
  pending.push({ file, url: file.type.startsWith('image/') ? URL.createObjectURL(file) : null });
  renderPending();
}
function renderPending() {
  if (!R) return;
  fill(R.pendBox, pending.map((p, i) => h('div.pend', null, p.url ? h('img', { src: p.url }) : icon('file', 18), h('span', null, `${p.file.name} (${fmtSize(p.file.size)})`),
    h('button.icon-btn', { onclick: () => { if (p.url) URL.revokeObjectURL(p.url); pending.splice(i, 1); renderPending(); } }, icon('x', 14)))));
}

async function sendMessage() {
  const text = R.ta.value.trim();
  if (!text && !pending.length) return;
  const target = S.chat;
  const base = target.kind === 'room' ? `/api/rooms/${target.id}` : `/api/dm/${target.id}`;
  const files = pending.slice();
  R.ta.disabled = true;
  try {
    if (files.length) { for (let i = 0; i < files.length; i++) addMessage(await api.upload(`${base}/files`, files[i].file, i === 0 ? text : '')); }
    else addMessage(await api.post(target.kind === 'room' ? `${base}/messages` : base, { text }));
    files.forEach((p) => p.url && URL.revokeObjectURL(p.url));
    pending = []; R.ta.value = ''; R.ta.style.height = 'auto'; renderPending();
  } catch (e) { toast(`${t('send_failed')}: ${errText(e)}`, 'error'); }
  R.ta.disabled = false; R.ta.focus();
}

// Ctrl+V anywhere in the window pastes images/files from the clipboard (PrintScreen puts the screenshot there).
document.addEventListener('paste', (e) => {
  if (!R || document.querySelector('.overlay')) return;
  const files = [...(e.clipboardData?.files || [])];
  if (!files.length) return;
  e.preventDefault(); files.forEach(addPending); R.ta.focus();
});

A.openChat = openChat;
A.relayout = () => { if (!R) return; buildLayout(); renderAll(); syncMsgs(true); };
A.openAdminRooms = () => openRoomDialog();
document.addEventListener('contextmenu', (e) => { if (!e.target.closest('.urow, .room')) e.preventDefault(); });

boot();
