import { h, clear, icon, toast, modal, confirmBox, promptBox } from './dom.js';
import { t, setLang, getLang, LANGS, roleLabel } from './i18n.js';
import { S, A, api, vtmk, saveSettings, can, errText, roomById } from './state.js';

const PERMS = ['manage_server', 'manage_rooms', 'manage_roles', 'manage_users', 'kick_voice', 'delete_messages', 'send_messages', 'send_files', 'speak', 'video', 'screen_share'];

function select(options, value, onchange) {
  const el = h('select.field', { onchange: (e) => onchange(e.target.value) }, options.map(([v, label]) => h('option', { value: v, selected: String(v) === String(value) || null }, label)));
  return el;
}
function toggleRow(label, checked, onchange) {
  return h('label.toggle-row', null, h('span', null, label), h('input', { type: 'checkbox', checked: checked || null, onchange: (e) => onchange(e.target.checked) }));
}

// ---------------------------------------------------------------- settings

async function listDevices() {
  const out = { audioinput: [], audiooutput: [], videoinput: [] };
  try {
    try { const s = await navigator.mediaDevices.getUserMedia({ audio: true }); s.getTracks().forEach((x) => x.stop()); } catch { /* labels may stay empty */ }
    for (const d of await navigator.mediaDevices.enumerateDevices()) if (out[d.kind]) out[d.kind].push(d);
  } catch { /* no media devices */ }
  return out;
}

export function openSettings() {
  modal(t('settings'), (body, close) => {
    const st = S.settings;
    const apply = () => A.applySettings();
    body.append(
      h('label.lbl', null, t('language')),
      select(Object.entries(LANGS), getLang(), (v) => { setLang(v); close(); A.relayout(); openSettings(); }),
      h('label.lbl', null, t('input_mode')),
      select([['voice', t('mode_voice')], ['ptt', t('mode_ptt')]], st.mode, (v) => { st.mode = v; apply(); }));
    const keyBtn = h('button.btn', { onclick: () => {
      keyBtn.textContent = t('press_key');
      const on = (e) => { e.preventDefault(); e.stopPropagation(); document.removeEventListener('keydown', on, true); if (e.code !== 'Escape') { st.pttKey = e.code; apply(); } keyBtn.textContent = st.pttKey; };
      document.addEventListener('keydown', on, true);
    } }, st.pttKey);
    body.append(h('label.lbl', null, t('ptt_key')), keyBtn, h('div.dim', { style: { fontSize: '12px', marginTop: '4px' } }, t('ptt_note')));

    const inSel = h('select.field'), outSel = h('select.field'), camSel = h('select.field');
    body.append(h('label.lbl', null, t('input_device')), inSel, h('label.lbl', null, t('output_device')), outSel, h('label.lbl', null, t('camera_device')), camSel);
    listDevices().then((dev) => {
      const fill = (el, list, current, key) => {
        el.append(h('option', { value: '' }, t('default_device')), ...list.filter((d) => d.deviceId !== 'default').map((d, i) => h('option', { value: d.deviceId, selected: d.deviceId === current || null }, d.label || `${key} ${i + 1}`)));
        el.addEventListener('change', () => { st[key] = el.value; apply(); });
      };
      fill(inSel, dev.audioinput, st.inputDeviceId, 'inputDeviceId'); fill(outSel, dev.audiooutput, st.outputDeviceId, 'outputDeviceId'); fill(camSel, dev.videoinput, st.cameraDeviceId, 'cameraDeviceId');
    });
    const vol = h('input', { type: 'range', min: 0, max: 100, value: Math.round(st.volume * 100), style: { width: '100%' }, oninput: (e) => { st.volume = e.target.value / 100; apply(); } });
    body.append(h('label.lbl', null, t('output_volume')), vol,
      h('div', { style: { marginTop: '10px' } },
        toggleRow(t('echo_cancel'), st.echoCancellation, (v) => { st.echoCancellation = v; saveSettings(); }),
        toggleRow(t('noise_suppress'), st.noiseSuppression, (v) => { st.noiseSuppression = v; saveSettings(); }),
        toggleRow(t('auto_gain'), st.autoGainControl, (v) => { st.autoGainControl = v; saveSettings(); }),
        toggleRow(t('notifications'), st.notifications, (v) => { st.notifications = v; saveSettings(); }),
        toggleRow(t('sound_cues'), st.soundCues, (v) => { st.soundCues = v; saveSettings(); }),
        toggleRow(t('speak_names'), st.speakNames, (v) => { st.speakNames = v; saveSettings(); }),
        toggleRow(t('auto_join'), st.autoJoin, (v) => { st.autoJoin = v; saveSettings(); })));

    const oldPw = h('input.field', { type: 'password', placeholder: t('old_password') }), newPw = h('input.field', { type: 'password', placeholder: t('new_password') }), msg = h('p.err');
    body.append(h('label.lbl', null, t('change_password')), oldPw, h('div', { style: { height: '6px' } }), newPw, msg,
      h('div.row-end', null,
        h('button.btn', { onclick: async () => {
          msg.className = 'err'; msg.textContent = '';
          try { await api.post('/api/me/password', { old_password: oldPw.value, new_password: newPw.value }); msg.className = 'err okmsg'; msg.textContent = t('password_changed'); oldPw.value = newPw.value = ''; }
          catch (e) { msg.textContent = errText(e); }
        } }, t('change_password')),
        h('button.btn.danger', { onclick: () => { close(); A.signOut(); } }, icon('logout', 16), ' ', t('sign_out'))));
  });
}

// ---------------------------------------------------------------- room dialog

function descendants(id) {
  const out = new Set([id]); let grew = true;
  while (grew) { grew = false; for (const r of S.rooms) if (r.parent_id != null && out.has(r.parent_id) && !out.has(r.id)) { out.add(r.id); grew = true; } }
  return out;
}

export function openRoomDialog(room) {
  modal(room ? t('edit_room') : t('new_room'), (body, close) => {
    const banned = room ? descendants(room.id) : new Set();
    const name = h('input.field', { value: room?.name || '', maxlength: 48 }), topic = h('input.field', { value: room?.topic || '', maxlength: 200 });
    const parent = select([['', t('none')], ...S.rooms.filter((r) => !banned.has(r.id)).map((r) => [r.id, r.name])], room?.parent_id ?? '', () => {});
    const pw = h('input.field', { type: 'password', placeholder: room?.has_password ? '••••••••' : '' }), max = h('input.field', { type: 'number', min: 0, value: room?.max_users || 0 });
    const err = h('p.err');
    let removePw = false;
    const ranks = S.roles.slice().sort((a, b) => a.position - b.position);
    const rank = select([[0, t('rank_anyone')], ...ranks.map((r) => [r.position, t('rank_and_above', { role: roleLabel(r.name) })])], room?.min_position || 0, () => {});
    body.append(h('label.lbl', null, t('room_name')), name, h('label.lbl', null, t('topic')), topic, h('label.lbl', null, t('parent_room')), parent,
      h('label.lbl', null, t('room_password')), pw);
    if (room?.has_password) body.append(toggleRow(`${t('delete')}: ${t('room_password')}`, false, (v) => { removePw = v; }));
    body.append(h('label.lbl', null, t('max_users')), max, h('label.lbl', null, t('room_rank')), rank, err,
      h('div.row-end', null,
        room && h('button.btn.danger', { onclick: async () => { if (await confirmBox(t('confirm_delete_room', { name: room.name }), t('delete'))) { try { await api.del(`/api/rooms/${room.id}`); close(); } catch (e) { err.textContent = errText(e); } } } }, t('delete')),
        h('span', { style: { flex: 1 } }),
        h('button.btn', { onclick: close }, t('cancel')),
        h('button.btn.primary', { onclick: async () => {
          const payload = { name: name.value, topic: topic.value, parent_id: parent.value === '' ? null : Number(parent.value), max_users: Number(max.value) || 0, min_position: Number(rank.value) || 0 };
          if (pw.value) payload.password = pw.value; else if (removePw) payload.password = '';
          try { if (room) await api.patch(`/api/rooms/${room.id}`, payload); else await api.post('/api/rooms', payload); close(); } catch (e) { err.textContent = errText(e); }
        } }, t('save'))));
  });
}

// ---------------------------------------------------------------- screen source picker

export function openSourcePicker() {
  return new Promise((resolve) => {
    let done = false;
    modal(t('choose_screen'), async (body, close) => {
      let sources = [], kind = 'screen', chosen = null;
      const grid = h('div.src-grid'), audio = h('input', { type: 'checkbox' });
      const draw = () => {
        clear(grid);
        const list = sources.filter((s) => (kind === 'screen') === s.isScreen);
        if (!list.length) grid.append(h('p.dim', null, t('no_sources')));
        for (const s of list) grid.append(h('div', { class: `src ${chosen === s.id ? 'sel' : ''}`, onclick: () => { chosen = s.id; draw(); }, ondblclick: () => start() }, h('img', { src: s.thumb }), h('div', { title: s.name }, s.name)));
      };
      const start = () => { if (!chosen) return; done = true; close(); resolve({ id: chosen, audio: audio.checked }); };
      const tabs = h('div.tabs', null, ['screen', 'window'].map((k) => h('button', { class: k === kind ? 'on' : '', onclick: (e) => { kind = k; chosen = null; tabs.querySelectorAll('button').forEach((b) => b.classList.remove('on')); e.target.classList.add('on'); draw(); } }, k === 'screen' ? t('screens') : t('windows'))));
      body.append(tabs, grid, h('label.check', null, audio, t('share_audio')),
        h('div.row-end', null, h('button.btn', { onclick: () => { done = true; close(); resolve(null); } }, t('cancel')), h('button.btn.primary', { onclick: start }, t('start_share'))));
      try { sources = await vtmk.sources(); } catch { sources = []; }
      if (!sources.some((s) => s.isScreen) && sources.length) kind = 'window';
      tabs.querySelectorAll('button').forEach((b, i) => b.classList.toggle('on', (i === 0) === (kind === 'screen')));
      const firstScreen = sources.find((s) => s.isScreen); if (kind === 'screen' && firstScreen) chosen = firstScreen.id;
      draw();
    }, { wide: true, noFocus: true, onClose: () => { if (!done) resolve(null); } });
  });
}

// ---------------------------------------------------------------- administration

export function openAdmin(startTab) {
  modal(t('admin'), (body) => {
    const tabs = [];
    if (can('manage_server')) tabs.push(['general', t('general'), generalTab]);
    if (can('manage_users')) tabs.push(['users', t('users'), usersTab]);
    if (can('manage_roles')) tabs.push(['roles', t('roles'), rolesTab]);
    if (!tabs.length) { body.append(h('p.dim', null, t('forbidden'))); return; }
    const bar = h('div.tabs'), pane = h('div');
    let current = (tabs.find((x) => x[0] === startTab) || tabs[0])[0];
    const show = (id) => { current = id; bar.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.id === id)); clear(pane); tabs.find((x) => x[0] === id)[2](pane); };
    for (const [id, label] of tabs) bar.append(h('button', { dataset: { id }, onclick: () => show(id) }, label));
    body.append(bar, pane); show(current);
  }, { wide: true, noFocus: true });
}

function generalTab(pane) {
  const srv = S.server;
  const name = h('input.field', { value: srv.name }), welcome = h('textarea.field', { rows: 3 }, srv.welcome || '');
  const reg = select([['open', t('reg_open')], ['closed', t('reg_closed')]], srv.registration === 'closed' ? 'closed' : 'open', () => {});
  const msg = h('p.err');
  const lic = srv.license || {};
  pane.append(h('label.lbl', null, t('server_name')), name, h('label.lbl', null, t('welcome')), welcome, h('label.lbl', null, t('registration')), reg, msg,
    h('div.row-end', null, h('button.btn.primary', { onclick: async () => {
      msg.className = 'err';
      try { S.server = await api.patch('/api/server', { name: name.value, welcome: welcome.value, registration: reg.value }); msg.className = 'err okmsg'; msg.textContent = t('saved'); A.renderAll(); }
      catch (e) { msg.textContent = errText(e); }
    } }, t('save'))),
    h('h3', { style: { marginTop: '22px' } }, t('license')),
    h('p.dim', null, `${lic.state || ''}${lic.message ? ' — ' + lic.message : ''}`, lic.trial_ends_at ? ` (${t('trial_until', { date: new Date(lic.trial_ends_at * 1000).toLocaleDateString() })})` : '',
      lic.holder ? ` · ${t('license_holder', { holder: lic.holder })}` : '', srv.max_users ? ` · max ${srv.max_users}` : ''),
    h('p.dim', { style: { fontSize: '12px' } }, `install id: ${srv.install_id}`));
  const key = h('input.field', { placeholder: 'VTMK-XXXXX-XXXXX-XXXXX-XXXXX' }), kmsg = h('p.err');
  pane.append(h('label.lbl', null, t('license_key')), key, kmsg, h('div.row-end', null, h('button.btn', { onclick: async () => {
    kmsg.className = 'err';
    const pw = await promptBox(t('activate'), t('password'), { type: 'password', okLabel: t('activate') });
    if (pw == null) return;
    try {
      const res = await api.post('/api/license/activate', { name: S.me.name, password: pw, key: key.value });
      if (res.activated) { kmsg.className = 'err okmsg'; kmsg.textContent = t('activated'); A.refreshState(); } else kmsg.textContent = t('not_activated', { state: res.license?.message || res.license?.state });
    } catch (e) { kmsg.textContent = errText(e); }
  } }, t('activate'))));
}

async function usersTab(pane) {
  clear(pane);
  let users;
  try { users = (await api.get('/api/users')).users; } catch (e) { pane.append(h('p.err', null, errText(e))); return; }
  const assignable = S.roles.filter((r) => r.position < S.me.position || S.me.position >= 100);
  const rows = users.map((u) => {
    const mine = u.id === S.me.id;
    const urole = S.roles.find((r) => r.id === u.role_id);
    const locked = mine || (urole && urole.position >= S.me.position && S.me.position < 100);
    return h('tr', null, h('td', null, u.name, u.disabled && h('span.dim', null, ' ⛔')), h('td.dim', null, u.email),
      h('td', null, locked ? roleLabel(urole?.name || '') : select(assignable.map((r) => [r.id, roleLabel(r.name)]), u.role_id, async (v) => {
        try { await api.patch(`/api/users/${u.id}`, { role_id: Number(v) }); toast(t('saved'), 'ok'); } catch (e) { toast(errText(e), 'error'); usersTab(pane); }
      })),
      h('td', { style: { whiteSpace: 'nowrap', textAlign: 'right' } }, !locked && [
        h('button.btn.small', { onclick: async () => { const pw = await promptBox(t('reset_password'), `${u.name}: ${t('new_password')}`, { type: 'password' }); if (pw) { try { await api.patch(`/api/users/${u.id}`, { password: pw }); toast(t('saved'), 'ok'); } catch (e) { toast(errText(e), 'error'); } } } }, t('reset_password')), ' ',
        h('button.btn.small', { onclick: async () => { try { await api.patch(`/api/users/${u.id}`, u.disabled ? { disabled: false } : { disabled: true, reason: (await promptBox(t('disable'), t('disabled_reason'))) || undefined }); usersTab(pane); } catch (e) { toast(errText(e), 'error'); } } }, u.disabled ? t('enable') : t('disable')), ' ',
        h('button.btn.small.danger', { onclick: async () => { if (await confirmBox(t('confirm_delete_user', { name: u.name }), t('delete'))) { try { await api.del(`/api/users/${u.id}`); usersTab(pane); } catch (e) { toast(errText(e), 'error'); } } } }, t('delete'))]));
  });
  pane.append(h('table.tbl', null, h('thead', null, h('tr', null, h('th', null, t('name')), h('th', null, t('email')), h('th', null, t('role')), h('th'))), h('tbody', null, rows)));
  const f = { name: h('input.field', { placeholder: t('name') }), email: h('input.field', { placeholder: t('email'), type: 'email' }), password: h('input.field', { placeholder: t('password'), type: 'password' }) };
  const role = select(assignable.map((r) => [r.id, roleLabel(r.name)]), (S.roles.find((r) => r.name === 'Member') || assignable[0] || {}).id, () => {});
  const err = h('p.err');
  pane.append(h('h3', { style: { marginTop: '20px' } }, t('add_user')), h('div.row', null, f.name, f.email), h('div', { style: { height: '6px' } }), h('div.row', null, f.password, role), err,
    h('div.row-end', null, h('button.btn.primary', { onclick: async () => {
      try { await api.post('/api/users', { name: f.name.value, email: f.email.value, password: f.password.value, role_id: Number(role.value) }); usersTab(pane); } catch (e) { err.textContent = errText(e); }
    } }, t('add_user'))));
}

function rolesTab(pane) {
  clear(pane);
  const editable = (r) => r.name !== 'Owner' && (r.position < S.me.position || S.me.position >= 100);
  const list = h('div', { style: { marginBottom: '14px' } });
  const form = h('div');
  const edit = (role) => {
    clear(form);
    const builtin = role?.builtin;
    const name = h('input.field', { value: role?.name || '', disabled: builtin || null }), color = h('input', { type: 'color', value: role?.color || '#8aa4c8' });
    const pos = h('input.field', { type: 'number', min: 0, max: 99, value: role?.position ?? 20, disabled: builtin || null });
    const checks = PERMS.map((p) => ({ p, el: h('input', { type: 'checkbox', checked: (role?.perms || ['send_messages', 'send_files', 'speak']).includes(p) || null, disabled: !S.me.perms.includes(p) || null }) }));
    const err = h('p.err');
    form.append(h('h3', null, role ? role.name : t('new_role')), h('label.lbl', null, t('name')), name, h('div.row', null, h('div', { style: { flex: 1 } }, h('label.lbl', null, t('position')), pos), h('div', null, h('label.lbl', null, t('color')), color)),
      h('label.lbl', null, t('permissions')), h('div.perm-grid', null, checks.map(({ p, el }) => h('label.check', null, el, t(`perm.${p}`)))), err,
      h('div.row-end', null,
        role && !builtin && h('button.btn.danger', { onclick: async () => { if (await confirmBox(t('confirm_delete_role', { name: role.name }), t('delete'))) { try { await api.del(`/api/roles/${role.id}`); await A.refreshState(); rolesTab(pane); } catch (e) { err.textContent = errText(e); } } } }, t('delete')),
        h('button.btn.primary', { onclick: async () => {
          const payload = { name: name.value, color: color.value, position: Number(pos.value), perms: checks.filter((c) => c.el.checked).map((c) => c.p) };
          try { if (role) await api.patch(`/api/roles/${role.id}`, payload); else await api.post('/api/roles', payload); await A.refreshState(); rolesTab(pane); } catch (e) { err.textContent = errText(e); }
        } }, t('save'))));
  };
  for (const r of S.roles.slice().sort((a, b) => b.position - a.position)) {
    list.append(h('div.urow', { onclick: () => { if (editable(r)) edit(r); } }, h('span.av', { style: { background: r.color } }, r.name[0]), h('span.nm', null, roleLabel(r.name)), h('span.dim', null, r.position), !editable(r) && icon('lock', 14)));
  }
  pane.append(list, h('button.btn.small', { onclick: () => edit(null) }, icon('plus', 14), ' ', t('new_role')), form);
}
