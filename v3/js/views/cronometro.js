// Cronómetro: cuenta regresiva (plancha, descanso) o libre, con 3 s para ponerte en posición.
import { Timer, formatClock } from '../timer.js';
import { playSound, unlockAudio } from '../sound.js';
import { esc } from '../ui.js';

const PREFS_KEY = 'hat_crono';
const PRESETS = [45, 60, 90];
const R = 110;
const CIRC = 2 * Math.PI * R;

function prefs() {
  try { return { mode: 'countdown', target: 60, custom: false, customValue: 75, ...JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') }; }
  catch { return { mode: 'countdown', target: 60, custom: false, customValue: 75 }; }
}
function savePrefs(p) { try { localStorage.setItem(PREFS_KEY, JSON.stringify(p)); } catch { /* sin almacenamiento */ } }

// Los temporizadores siguen vivos aunque cambies de pantalla: el aviso suena igual.
let timers = null;
let ui = null; // callbacks de la pantalla abierta
const cues = { countdown: {}, stopwatch: {} };

function cueSounds(mode, v) {
  const c = cues[mode];
  if (v.phase === 'ready') {
    const n = Math.ceil(v.readyLeftMs / 1000);
    if (n !== c.ready && n >= 1 && n <= 3) { c.ready = n; playSound('tick'); }
    return;
  }
  c.ready = null;
  if (v.phase !== 'running') { c.last10 = false; c.target = false; return; }
  if (mode === 'countdown' && v.durationMs >= 20000 && v.remainingMs <= 10000 && !c.last10) { c.last10 = true; playSound('last10'); }
}

// Una sola preparación compartida: si la app la arrancó al abrir y entrás enseguida,
// la pantalla espera a que termine en vez de dibujarse con los temporizadores a medio cargar.
let timersReady = null;
function ensureTimers() {
  if (!timersReady) {
    timersReady = (async () => {
      const p = prefs();
      const make = (mode) => new Timer(mode === 'countdown' ? 'regresiva' : 'libre', {
        mode, durationMs: p.target * 1000,
        notify: mode === 'countdown' ? { id: 103, title: 'Terminó la cuenta regresiva', body: 'Tocá para volver a HAT.' } : null,
        onTick: (v) => { cueSounds(mode, v); if (ui && ui.mode === mode) ui.tick(v); },
        onPhase: (phase, prev) => { if (phase === 'running' && prev === 'ready') playSound('go'); },
        onDone: (v) => playSound('restEnd', v),
      });
      const t = { countdown: make('countdown'), stopwatch: make('stopwatch') };
      await Promise.all([t.countdown.restore(), t.stopwatch.restore()]);
      timers = t;
      return t;
    })().catch((err) => { timersReady = null; throw err; });
  }
  return timersReady;
}

export async function renderCronometro(root) {
  const t = await ensureTimers();
  let p = prefs();

  root.innerHTML = `
    <header class="view-header">
      <a class="icon-btn" href="#/herramientas" aria-label="Volver a Herramientas"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"></path></svg></a>
      <h1 class="h1 grow">Cronómetro</h1>
    </header>
    <div class="segmented section" role="radiogroup" aria-label="Modo">
      <button type="button" role="radio" data-mode="countdown">Cuenta regresiva</button>
      <button type="button" role="radio" data-mode="stopwatch">Cronómetro</button>
    </div>
    <section class="clock" aria-label="Tiempo">
      <div class="clock-ring">
        <svg viewBox="0 0 250 250" aria-hidden="true">
          <circle class="ring-bg" cx="125" cy="125" r="${R}"></circle>
          <circle class="ring-fg" cx="125" cy="125" r="${R}" transform="rotate(-90 125 125)" stroke-dasharray="0 ${CIRC}"></circle>
        </svg>
        <div class="clock-face" aria-live="polite">
          <span class="clock-prep" hidden></span>
          <span class="clock-time"></span>
          <span class="clock-sub muted"></span>
        </div>
      </div>
      <div class="clock-actions">
        <button type="button" class="btn btn-primary clock-main"></button>
        <button type="button" class="btn clock-reset">Reiniciar</button>
      </div>
    </section>
    <section class="section">
      <p class="muted small clock-target-label"></p>
      <div class="presets" role="group" aria-label="Tiempo objetivo"></div>
      <label class="field custom-field" hidden>Segundos
        <input class="input" type="number" inputmode="numeric" min="5" max="3600">
      </label>
      <p class="muted small clock-help"></p>
    </section>`;

  const $ = (sel) => root.querySelector(sel);
  const ring = $('.ring-fg');
  const prepEl = $('.clock-prep');
  const timeEl = $('.clock-time');
  const subEl = $('.clock-sub');
  const mainBtn = $('.clock-main');
  const customField = $('.custom-field');
  const customInput = customField.querySelector('input');
  let lastPrep = null;

  const current = () => t[p.mode];

  function renderControls() {
    root.querySelectorAll('[data-mode]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.mode === p.mode)));
    const countdown = p.mode === 'countdown';
    $('.clock-target-label').hidden = !countdown;
    $('.presets').hidden = !countdown;
    $('.clock-target-label').textContent = 'Duración';
    const presets = PRESETS.map((s) => `<button type="button" class="preset" data-secs="${s}" aria-pressed="${!p.custom && p.target === s}">${s} s</button>`).join('')
      + `<button type="button" class="preset" data-custom aria-pressed="${p.custom}">${p.custom ? `${esc(p.target)} s` : 'Otro'}</button>`;
    $('.presets').innerHTML = presets;
    customField.hidden = !p.custom || !countdown;
    $('.clock-help').textContent = countdown
      ? 'Al tocar Empezar hay una cuenta de 3 segundos antes de arrancar. Mientras corre, la pantalla queda encendida.'
      : 'Cuenta sin límite hasta que lo detengas. Al tocar Empezar hay una cuenta de 3 segundos antes de arrancar.';
    customInput.value = p.customValue;
  }

  function tick(v) {
    const ready = v.phase === 'ready';
    const n = Math.max(1, Math.ceil(v.readyLeftMs / 1000));
    prepEl.hidden = !ready;
    timeEl.hidden = ready;
    if (ready && n !== lastPrep) {
      lastPrep = n;
      prepEl.textContent = n;
      prepEl.classList.remove('pop');
      void prepEl.offsetWidth; // reinicia la animación de cada número
      prepEl.classList.add('pop');
    }
    if (!ready) lastPrep = null;
    const ms = p.mode === 'countdown' ? v.remainingMs : v.elapsedMs;
    timeEl.textContent = formatClock(ms, p.mode === 'countdown' ? 'ceil' : 'floor');
    const targetMs = p.target * 1000;
    // En el cronómetro el anillo da una vuelta por minuto.
    const frac = p.mode === 'countdown' ? v.progress : (v.elapsedMs % 60000) / 60000;
    ring.setAttribute('stroke-dasharray', `${(frac * CIRC).toFixed(1)} ${CIRC}`);
    ring.style.opacity = frac > 0 ? '1' : '0';
    ring.classList.toggle('done', v.phase === 'done');
    const sub = {
      idle: p.mode === 'countdown' ? `de ${formatClock(targetMs)}` : 'sin límite',
      ready: '',
      running: p.mode === 'countdown' ? `de ${formatClock(targetMs)}` : '',
      paused: 'En pausa',
      done: '¡Listo!',
    };
    subEl.textContent = sub[v.phase];
    mainBtn.textContent = { idle: 'Empezar', ready: 'Cancelar', running: p.mode === 'countdown' ? 'Pausar' : 'Detener', paused: 'Seguir', done: 'Empezar de nuevo' }[v.phase];
  }

  ui = { mode: p.mode, tick };
  renderControls();
  current().tick();

  root.addEventListener('click', async (e) => {
    const modeBtn = e.target.closest('[data-mode]');
    if (modeBtn && modeBtn.dataset.mode !== p.mode) {
      p = { ...p, mode: modeBtn.dataset.mode };
      savePrefs(p);
      ui.mode = p.mode;
      renderControls();
      current().tick();
      return;
    }
    const preset = e.target.closest('.preset');
    if (preset) {
      if (preset.hasAttribute('data-custom')) p = { ...p, custom: true, target: p.customValue };
      else p = { ...p, custom: false, target: Number(preset.dataset.secs) };
      savePrefs(p);
      await t.countdown.reset(); await t.countdown.setDuration(p.target * 1000);
      await t.stopwatch.reset();
      renderControls();
      if (p.custom) customInput.focus();
      return;
    }
    if (e.target.closest('.clock-main')) {
      unlockAudio();
      const timer = current();
      const phase = timer.state.phase;
      if (phase === 'idle' || phase === 'done') await timer.start(p.mode === 'countdown' ? p.target * 1000 : 0);
      else if (phase === 'running' || phase === 'ready') await timer.pause();
      else if (phase === 'paused') await timer.resume();
      return;
    }
    if (e.target.closest('.clock-reset')) {
      await current().reset();
      if (p.mode === 'countdown') await t.countdown.setDuration(p.target * 1000);
    }
  });

  customInput.addEventListener('change', async () => {
    const v = Math.max(5, Math.min(3600, parseInt(customInput.value, 10) || 0));
    p = { ...p, custom: true, customValue: v, target: v };
    savePrefs(p);
    await t.countdown.reset(); await t.countdown.setDuration(v * 1000);
    await t.stopwatch.reset();
    renderControls();
  });

  return leaveCronometro;
}

// Se llama al entrar a la app para que un temporizador que quedó corriendo siga sonando.
export const initCronometro = ensureTimers;

// Al salir de la pantalla se desconecta el dibujo, pero los temporizadores siguen.
export function leaveCronometro() { ui = null; }
