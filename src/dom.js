import { t } from './i18n.js';

/** Tiny hyperscript: h('div.class#id', {onclick, dataset:{}}, child, ...) */
export function h(tag, props, ...children) {
  const m = tag.match(/^([a-z0-9]+)((?:[.#][\w-]+)*)$/i);
  const el = document.createElement(m ? m[1] : tag);
  if (m && m[2]) for (const part of m[2].match(/[.#][\w-]+/g)) { if (part[0] === '.') el.classList.add(part.slice(1)); else el.id = part.slice(1); }
  if (props) for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'class') v.split(' ').filter(Boolean).forEach((c) => el.classList.add(c));
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k === 'value') el.value = v;
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, String(v));
  }
  append(el, children);
  return el;
}
function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}
/** Replace the children of el (arrays are flattened, false/null skipped). */
export function fill(el, ...children) { while (el.firstChild) el.removeChild(el.firstChild); append(el, children); return el; }
/** Add children to el the same way. */
export function add(el, ...children) { append(el, children); return el; }
export function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); return el; }
export function $(sel, root = document) { return root.querySelector(sel); }

const ICONS = {
  mic: '<path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" x2="12" y1="19" y2="22"/>',
  'mic-off': '<path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" x2="12" y1="19" y2="22"/><line x1="2" x2="22" y1="2" y2="22"/>',
  headphones: '<path d="M3 14h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a9 9 0 0 1 18 0v7a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3"/>',
  'headphones-off': '<path d="M3 14h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a9 9 0 0 1 18 0v7a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3"/><line x1="2" x2="22" y1="2" y2="22"/>',
  monitor: '<rect width="20" height="14" x="2" y="3" rx="2"/><line x1="8" x2="16" y1="21" y2="21"/><line x1="12" x2="12" y1="17" y2="21"/>',
  video: '<path d="m22 8-6 4 6 4V8Z"/><rect width="14" height="12" x="2" y="6" rx="2"/>',
  'video-off': '<path d="m22 8-6 4 6 4V8Z"/><rect width="14" height="12" x="2" y="6" rx="2"/><line x1="2" x2="22" y1="2" y2="22"/>',
  sliders: '<line x1="4" x2="20" y1="7" y2="7"/><line x1="4" x2="20" y1="17" y2="17"/><circle cx="9" cy="7" r="2"/><circle cx="15" cy="17" r="2"/>',
  lock: '<rect width="18" height="11" x="3" y="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  smile: '<circle cx="12" cy="12" r="10"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><line x1="9" x2="9.01" y1="9" y2="9"/><line x1="15" x2="15.01" y1="9" y2="9"/>',
  paperclip: '<path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48"/>',
  send: '<path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/>',
  x: '<line x1="18" x2="6" y1="6" y2="18"/><line x1="6" x2="18" y1="6" y2="18"/>',
  plus: '<line x1="12" x2="12" y1="5" y2="19"/><line x1="5" x2="19" y1="12" y2="12"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" x2="9" y1="12" y2="12"/>',
  hash: '<line x1="4" x2="20" y1="9" y2="9"/><line x1="4" x2="20" y1="15" y2="15"/><line x1="10" x2="8" y1="3" y2="21"/><line x1="16" x2="14" y1="3" y2="21"/>',
  volume: '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"/><path d="m9 12 2 2 4-4"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/>',
  file: '<path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2Z"/><polyline points="14 2 14 8 20 8"/>',
  maximize: '<path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/>',
  user: '<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
  trash: '<polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
  wifi: '<path d="M5 12.55a11 11 0 0 1 14.08 0"/><path d="M1.42 9a16 16 0 0 1 21.16 0"/><path d="M8.53 16.11a6 6 0 0 1 6.95 0"/><line x1="12" x2="12.01" y1="20" y2="20"/>',
};
export function icon(name, size = 18) {
  const wrap = document.createElement('span');
  wrap.className = 'ico';
  wrap.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICONS[name] || ''}</svg>`;
  return wrap;
}

let toastBox;
export function toast(text, kind = 'info', ms = 4500) {
  if (!toastBox) { toastBox = h('div#toasts'); document.body.append(toastBox); }
  const el = h('div', { class: `toast ${kind}` }, text);
  toastBox.append(el);
  setTimeout(() => el.remove(), ms);
}

/** Modal dialog. Returns {close, body}. */
export function modal(title, build, opts = {}) {
  const overlay = h('div.overlay');
  const box = h('div', { class: `dialog ${opts.wide ? 'wide' : ''}` });
  const close = () => { overlay.remove(); document.removeEventListener('keydown', onKey, true); opts.onClose?.(); };
  const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  document.addEventListener('keydown', onKey, true);
  const head = h('div.dialog-head', null, h('h2', null, title), h('button.icon-btn', { title: t('close'), onclick: close }, icon('x')));
  const body = h('div.dialog-body');
  box.append(head, body);
  overlay.append(box);
  overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) close(); });
  document.body.append(overlay);
  build(body, close);
  const first = body.querySelector('input, select, textarea');
  if (first && !opts.noFocus) first.focus();
  return { close, body };
}

export function confirmBox(text, okLabel, danger = true) {
  return new Promise((resolve) => {
    let answered = false;
    const { close } = modal(t('ok'), (body, close2) => {
      body.append(h('p', null, text), h('div.row-end', null,
        h('button.btn', { onclick: () => { answered = true; close2(); resolve(false); } }, t('cancel')),
        h('button', { class: `btn ${danger ? 'danger' : 'primary'}`, onclick: () => { answered = true; close2(); resolve(true); } }, okLabel || t('ok'))));
    }, { onClose: () => { if (!answered) resolve(false); }, noFocus: true });
    void close;
  });
}

export function promptBox(title, label, { type = 'text', value = '', okLabel } = {}) {
  return new Promise((resolve) => {
    let done = false;
    modal(title, (body, close) => {
      const input = h('input', { type, value, class: 'field', autocomplete: 'off' });
      const submit = () => { done = true; close(); resolve(input.value); };
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
      body.append(h('label.lbl', null, label), input, h('div.row-end', null,
        h('button.btn', { onclick: () => { done = true; close(); resolve(null); } }, t('cancel')),
        h('button.btn.primary', { onclick: submit }, okLabel || t('ok'))));
    }, { onClose: () => { if (!done) resolve(null); } });
  });
}

export function menu(x, y, items) {
  document.querySelectorAll('.ctxmenu').forEach((m) => m.remove());
  const el = h('div.ctxmenu', null, items.filter(Boolean).map((it) => it === '-' ? h('div.sep') :
    it.node ? it.node : h('button', { class: it.danger ? 'danger' : '', onclick: () => { el.remove(); it.run(); } }, it.label)));
  document.body.append(el);
  const r = el.getBoundingClientRect();
  el.style.left = `${Math.min(x, innerWidth - r.width - 6)}px`;
  el.style.top = `${Math.min(y, innerHeight - r.height - 6)}px`;
  const off = (e) => { if (!el.contains(e.target)) { el.remove(); removeEventListener('mousedown', off, true); } };
  setTimeout(() => addEventListener('mousedown', off, true), 0);
}

export function fmtTime(sec) {
  const d = new Date(sec * 1000), now = new Date();
  const hm = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const same = (a, b) => a.toDateString() === b.toDateString();
  if (same(d, now)) return hm;
  const y = new Date(now); y.setDate(now.getDate() - 1);
  return same(d, y) ? `${t('yesterday')} ${hm}` : `${d.toLocaleDateString()} ${hm}`;
}
export function fmtSize(n) { return n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`; }
export function fmtUptime(s) { const d = Math.floor(s / 86400), hh = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60); return d ? `${d}d ${hh}h` : hh ? `${hh}h ${m}m` : `${m}m`; }
export function initial(name) { return (name || '?').trim().charAt(0).toUpperCase(); }
export function colorFor(name) { let x = 0; for (const c of name) x = (x * 31 + c.charCodeAt(0)) >>> 0; return `hsl(${x % 360} 55% 45%)`; }
