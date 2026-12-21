// Sonidos de la app, sintetizados en el momento (no hay archivos de audio).
// Notas con ataque y caída suaves, para que no hagan "clic".
// Estilo y volumen se guardan en el celular (Herramientas › Sonidos).
import { vibrate } from './native.js';

const SETTINGS_KEY = 'hat_sonido';
let ac = null;

export function soundSettings() {
  try {
    return { style: 'suave', level: 0.7, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') };
  } catch {
    return { style: 'suave', level: 0.7 };
  }
}

export function setSoundSettings(next) {
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify({ ...soundSettings(), ...next })); } catch { /* sin almacenamiento */ }
}

// El navegador solo deja sonar después de un toque del usuario: llamar esto en el primer botón.
export function unlockAudio() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    ac = ac || new Ctx();
    if (ac.state === 'suspended') ac.resume();
  } catch { /* sin audio */ }
}

const N = { C5: 523.25, E5: 659.25, G5: 783.99, A5: 880, C6: 1046.5, E6: 1318.5, G6: 1568 };

// opts.systemAlert: el fin ya lo avisa una notificación del sistema (app de Android), así que no suena dos veces.
export function playSound(kind, opts = {}) {
  if (kind === 'restEnd' && opts.systemAlert) return;
  const { style, level } = soundSettings();
  try {
    if (style === 'vibrar') {
      vibrate(kind === 'go' ? [70, 50, 70] : kind === 'restEnd' ? [250, 120, 250] : 35);
      return;
    }
    if (style === 'silencio') return;
    unlockAudio();
    if (!ac) return;
    const vol = level * 0.4;
    const note = (freq, at, dur, gain = 1) => {
      const t = ac.currentTime + 0.02 + at;
      const out = ac.createGain();
      out.gain.setValueAtTime(0.0001, t);
      out.gain.linearRampToValueAtTime(vol * gain, t + 0.01);
      out.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      out.connect(ac.destination);
      const o1 = ac.createOscillator();
      o1.type = style === 'claro' ? 'triangle' : 'sine';
      o1.frequency.value = freq;
      o1.connect(out);
      const h = ac.createGain();
      h.gain.value = style === 'claro' ? 0.22 : 0.1;
      h.connect(out);
      const o2 = ac.createOscillator();
      o2.type = 'sine';
      o2.frequency.value = freq * 2;
      o2.connect(h);
      [o1, o2].forEach((o) => { o.start(t); o.stop(t + dur + 0.05); });
    };
    if (kind === 'tick') note(N.A5, 0, 0.14, 0.6);
    else if (kind === 'go') { note(N.C6, 0, 0.35, 0.9); note(N.G6, 0, 0.35, 0.35); }
    else if (kind === 'last10') { note(N.E5, 0, 0.16, 0.55); note(N.E5, 0.2, 0.16, 0.55); }
    else if (kind === 'restEnd') { note(N.C5, 0, 0.55); note(N.E5, 0.13, 0.55); note(N.G5, 0.26, 0.9); }
    else if (kind === 'saved') { note(N.G5, 0, 0.2, 0.7); note(N.C6, 0.09, 0.32, 0.7); }
    else if (kind === 'record') { [N.C5, N.E5, N.G5, N.C6].forEach((f, i) => note(f, i * 0.09, 0.6, 0.8)); note(N.E6, 0.38, 1.0, 0.45); }
  } catch { /* sin audio disponible */ }
}
