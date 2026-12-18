import { Api } from './api.js';
import { t } from './i18n.js';

export const api = new Api();
export const vtmk = (typeof window !== 'undefined' && window.vtmk) || {};

const DEFAULTS = { mode: 'voice', pttKey: 'F2', inputDeviceId: '', outputDeviceId: '', cameraDeviceId: '', volume: 1,
  userVolumes: {}, echoCancellation: true, noiseSuppression: true, autoGainControl: true, notifications: true, soundCues: true, autoJoin: true, speakNames: true, server: '', login: '' };

function loadSettings() {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem('vtmk.settings') || '{}') }; } catch { return { ...DEFAULTS }; }
}

export const S = {
  me: null, roles: [], rooms: [], members: [], server: null,
  settings: loadSettings(),
  liveUp: false, speakers: new Set(), tiles: [],
  voiceRoom: null, micMuted: false, soundMuted: false, pttHeld: false, camera: false, screen: false,
  ping: null, loss: null, quality: null,
  chat: { kind: 'room', id: null }, unread: {},
};

export function saveSettings() { try { localStorage.setItem('vtmk.settings', JSON.stringify(S.settings)); } catch { /* ignore */ } }

export const can = (perm) => !!S.me && S.me.perms.includes(perm);
export const roleOf = (member) => S.roles.find((r) => r.id === member.role_id);
export const memberById = (id) => S.members.find((m) => m.id === id);
export const roomById = (id) => S.rooms.find((r) => r.id === id);

const CODE_TEXT = { bad_credentials: 'bad_credentials', name_taken: 'name_taken', email_taken: 'email_taken', registration_closed: 'registration_closed',
  invite_required: 'invite_required', too_many_attempts: 'too_many_attempts', license_user_limit: 'license_user_limit', file_too_large: 'file_too_large', room_locked: 'room_locked', room_restricted: 'room_restricted' };

/** A readable, translated message for an API error. */
export function errText(e) {
  if (!e) return '';
  if (e.status === 0) return t('server_unreachable');
  if (CODE_TEXT[e.code]) return t(CODE_TEXT[e.code]);
  if (e.status === 400 && /e-mail/i.test(e.message || '')) return t('invalid_email');
  if (e.status === 403 && /disabled/i.test(e.message || '')) return t('account_disabled');
  if (e.status === 403 && /full/i.test(e.message || '')) return t('forbidden');
  if (e.status === 409 && /full/i.test(e.message || '')) return t('room_full');
  if (e.status === 403) return t('forbidden');
  return e.message || String(e);
}
export const A = {}; // hooks filled in by app.js so dialogs can call back without import cycles
