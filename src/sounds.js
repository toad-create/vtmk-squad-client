// Sound cues for people coming and going: a short chime, and the name read aloud with the system voice.
import { S } from './state.js';
import { t, getLang } from './i18n.js';

let ctx = null;
const recent = [];
const SEQ = {
  join: [[659, 0, 0.11], [880, 0.11, 0.2]],
  leave: [[740, 0, 0.11], [494, 0.11, 0.24]],
  room_join: [[784, 0, 0.09]],
  room_leave: [[523, 0, 0.09]],
};
const LOCALE = { hu: 'hu-HU', en: 'en-US', de: 'de-DE' };

function audio() {
  try {
    ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  } catch { return null; }
}

function chime(kind) {
  const ac = audio();
  if (!ac) return;
  const level = 0.16 * Math.max(0.15, Math.min(1, S.settings.volume ?? 1));
  const t0 = ac.currentTime + 0.02;
  for (const [freq, at, dur] of SEQ[kind]) {
    const osc = ac.createOscillator(), gain = ac.createGain();
    osc.type = 'sine'; osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, t0 + at);
    gain.gain.exponentialRampToValueAtTime(level, t0 + at + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + at + dur + 0.08);
    osc.connect(gain).connect(ac.destination);
    osc.start(t0 + at); osc.stop(t0 + at + dur + 0.1);
  }
}

function speak(text) {
  try {
    if (!('speechSynthesis' in window)) return;
    const u = new SpeechSynthesisUtterance(text);
    u.lang = LOCALE[getLang()] || 'en-US';
    u.volume = Math.max(0.2, Math.min(1, S.settings.volume ?? 1));
    window.speechSynthesis.speak(u);
  } catch { /* no voice installed */ }
}

/** kind: 'join' | 'leave' (server) or 'room_join' | 'room_leave' (my voice room). */
export function cue(kind, name) {
  if (!S.settings.soundCues) return;
  const now = Date.now();
  while (recent.length && now - recent[0] > 4000) recent.shift();
  recent.push(now);
  chime(kind);
  // many people at once (e.g. the server restarted): chimes only, no chatter
  if (!S.settings.speakNames || !name || (kind !== 'join' && kind !== 'leave') || recent.length > 3) return;
  setTimeout(() => speak(t(kind === 'join' ? 'says_join' : 'says_leave', { name })), 420);
}
