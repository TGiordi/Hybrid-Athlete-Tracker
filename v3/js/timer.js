// Temporizadores: cuenta regresiva (descanso, plancha) y cronómetro libre.
//
// Se calculan con la hora real (Date.now) y no contando segundos, así que si
// el celular se bloquea o cambiás de app, al volver muestran el tiempo correcto.
// El estado se guarda en el celular: al reabrir la app retoma donde estaba,
// y un temporizador terminado o reiniciado nunca reaparece con un tiempo viejo.

import { kvGet, kvSet } from './store.js';
import { isNative, scheduleAlarm, cancelAlarm, prepareAlarms, keepAwake, vibrate } from './native.js';

export const GET_READY_MS = 3000;      // 3 segundos para ponerte en posición
const DONE_VISIBLE_MS = 60 * 1000;     // un "terminado" se muestra hasta 1 minuto después

export function initialState(mode, durationMs = 60000) {
  return { mode, phase: 'idle', durationMs, readyEndsAt: 0, endsAt: 0, remainingMs: 0, startedAt: 0, elapsedMs: 0, doneAt: 0 };
}

// Lleva un estado guardado al presente (por ejemplo, después de tener la app cerrada).
export function normalize(s, now) {
  const st = { ...s };
  if (st.phase === 'ready' && now >= st.readyEndsAt) {
    st.phase = 'running';
    if (st.mode === 'stopwatch') st.startedAt = st.readyEndsAt;
  }
  if (st.mode === 'countdown' && st.phase === 'running' && now >= st.endsAt) {
    st.phase = 'done';
    st.doneAt = st.endsAt;
  }
  if (st.phase === 'done' && now - st.doneAt > DONE_VISIBLE_MS) {
    // Ya pasó un rato: vuelve a quedar listo con el tiempo elegido, sin restos.
    return { ...initialState(st.mode, st.durationMs) };
  }
  return st;
}

// Lo que hay que mostrar en pantalla.
export function view(s, now) {
  const st = normalize(s, now);
  const out = { phase: st.phase, mode: st.mode, durationMs: st.durationMs, readyLeftMs: 0, remainingMs: 0, elapsedMs: 0, progress: 0 };
  if (st.phase === 'ready') out.readyLeftMs = Math.max(0, st.readyEndsAt - now);
  if (st.mode === 'countdown') {
    if (st.phase === 'idle' || st.phase === 'ready') out.remainingMs = st.durationMs;
    else if (st.phase === 'running') out.remainingMs = Math.max(0, st.endsAt - now);
    else if (st.phase === 'paused') out.remainingMs = st.remainingMs;
    else out.remainingMs = 0;
    out.progress = st.durationMs ? 1 - out.remainingMs / st.durationMs : 0;
  } else {
    if (st.phase === 'running') out.elapsedMs = st.elapsedMs + (now - st.startedAt);
    else out.elapsedMs = st.elapsedMs;
  }
  return out;
}

// Transiciones. Todas devuelven un estado nuevo.
// readyMs: 3 s para ponerse en posición; los descansos arrancan directo (0).
export function start(s, now, durationMs = s.durationMs, readyMs = GET_READY_MS) {
  const base = initialState(s.mode, durationMs);
  if (!readyMs) return { ...base, phase: 'running', endsAt: now + durationMs, startedAt: now };
  return { ...base, phase: 'ready', readyEndsAt: now + readyMs, endsAt: now + readyMs + durationMs };
}

// Suma o resta tiempo a una cuenta regresiva en marcha o en pausa (por ejemplo, ±15 s de descanso).
export function adjust(s, now, deltaMs) {
  const st = normalize(s, now);
  if (st.mode !== 'countdown') return st;
  if (st.phase === 'running') {
    const left = Math.max(0, st.endsAt - now + deltaMs);
    return { ...st, endsAt: now + left, durationMs: Math.max(st.durationMs, left) };
  }
  if (st.phase === 'paused') {
    const left = Math.max(0, st.remainingMs + deltaMs);
    return { ...st, remainingMs: left, durationMs: Math.max(st.durationMs, left) };
  }
  return st;
}

export function pause(s, now) {
  const st = normalize(s, now);
  if (st.phase === 'ready') return initialState(st.mode, st.durationMs); // pausar en el 3-2-1 lo cancela
  if (st.phase !== 'running') return st;
  if (st.mode === 'countdown') return { ...st, phase: 'paused', remainingMs: Math.max(0, st.endsAt - now) };
  return { ...st, phase: 'paused', elapsedMs: st.elapsedMs + (now - st.startedAt) };
}

export function resume(s, now) {
  const st = normalize(s, now);
  if (st.phase !== 'paused') return st;
  if (st.mode === 'countdown') return { ...st, phase: 'running', endsAt: now + st.remainingMs };
  return { ...st, phase: 'running', startedAt: now };
}

export const reset = (s) => initialState(s.mode, s.durationMs);

export function setDuration(s, durationMs) {
  if (s.phase === 'running' || s.phase === 'paused' || s.phase === 'ready') return s;
  return initialState(s.mode, durationMs);
}

// Controlador con guardado, refresco en pantalla, pantalla encendida y vibración.
export class Timer {
  constructor(id, { mode = 'countdown', durationMs = 60000, readyMs = GET_READY_MS, onTick = () => {}, onDone = () => {}, onPhase = () => {}, notify = null } = {}) {
    this.key = `timer_${id}`;
    this.notify = notify; // { id, title, body }: aviso del celular al terminar (solo en la app de Android)
    this.alarmAt = null;
    this.readyMs = readyMs;
    this.state = initialState(mode, durationMs);
    this.onTick = onTick;
    this.onDone = onDone;
    this.onPhase = onPhase;
    this.interval = null;
    this.wakeLock = null;
    this.lastPhase = null;
    this.onVisible = () => { if (document.visibilityState === 'visible') { this.tick(); this.syncWakeLock(); } };
  }

  async restore() {
    const saved = await kvGet(this.key);
    if (saved && saved.mode === this.state.mode) this.state = normalize(saved, Date.now());
    this.lastPhase = this.state.phase;
    document.addEventListener('visibilitychange', this.onVisible);
    this.loop();
    this.syncAlarm();
    return this;
  }

  async apply(next) {
    this.state = next;
    await kvSet(this.key, next);
    this.loop();
    this.syncAlarm();
  }

  // Con la app de Android, el fin de la cuenta queda programado en el sistema y suena con el celular bloqueado.
  syncAlarm() {
    if (!this.notify || this.state.mode !== 'countdown' || !isNative()) return;
    const at = ['ready', 'running'].includes(this.state.phase) ? this.state.endsAt : null;
    if (at === this.alarmAt) return;
    this.alarmAt = at;
    if (at) {
      prepareAlarms();
      scheduleAlarm(this.notify.id, at, this.notify.title, this.notify.body).then((ok) => { if (this.alarmAt === at) this.alarmOk = ok; });
    } else { this.alarmOk = false; cancelAlarm(this.notify.id); }
  }

  start(durationMs) { return this.apply(start(this.state, Date.now(), durationMs, this.readyMs)); }
  adjust(deltaMs) { return this.apply(adjust(this.state, Date.now(), deltaMs)); }
  pause() { return this.apply(pause(this.state, Date.now())); }
  resume() { return this.apply(resume(this.state, Date.now())); }
  reset() { return this.apply(reset(this.state)); }
  setDuration(ms) { return this.apply(setDuration(this.state, ms)); }

  loop() {
    const active = ['ready', 'running'].includes(this.state.phase);
    clearInterval(this.interval);
    this.interval = active ? setInterval(() => this.tick(), 200) : null;
    this.tick();
    this.syncWakeLock();
  }

  tick() {
    const now = Date.now();
    const normalized = normalize(this.state, now);
    if (normalized.phase !== this.state.phase) {
      this.state = normalized;
      kvSet(this.key, normalized);
      if (!['ready', 'running'].includes(normalized.phase)) { clearInterval(this.interval); this.interval = null; this.syncWakeLock(); }
    }
    const v = view(this.state, now);
    if (v.phase !== this.lastPhase) {
      const previous = this.lastPhase;
      this.lastPhase = v.phase;
      this.onPhase(v.phase, previous);
      if (v.phase === 'done' && (previous === 'running' || previous === 'ready')) {
        // En la app de Android avisa el sistema (sonido de HAT, baja la música y vibra aunque esté en silencio).
        // Si no hay permiso de avisos o es el navegador, avisa la app.
        const systemAlert = isNative() && this.alarmOk;
        if (!systemAlert) vibrate([250, 120, 250, 120, 400]);
        this.onDone({ ...v, systemAlert });
      }
    }
    this.onTick(v);
  }

  // Mantiene la pantalla encendida mientras corre, para que el aviso no se pierda.
  async syncWakeLock() {
    const want = ['ready', 'running'].includes(this.state.phase) && document.visibilityState === 'visible';
    if (isNative()) { if (want !== this.nativeAwake) { this.nativeAwake = want; keepAwake(want, this.key); } return; }
    try {
      if (want && !this.wakeLock && 'wakeLock' in navigator) {
        this.wakeLock = await navigator.wakeLock.request('screen');
        this.wakeLock.addEventListener('release', () => { this.wakeLock = null; });
      } else if (!want && this.wakeLock) {
        await this.wakeLock.release();
        this.wakeLock = null;
      }
    } catch { this.wakeLock = null; }
  }

  destroy() {
    clearInterval(this.interval);
    document.removeEventListener('visibilitychange', this.onVisible);
    if (this.wakeLock) this.wakeLock.release().catch(() => {});
  }
}

// rounding: 'ceil' para cuentas regresivas (muestra 0:01 hasta el final), 'floor' para el cronómetro.
export function formatClock(ms, rounding = 'ceil') {
  const total = Math[rounding === 'floor' ? 'floor' : 'ceil'](Math.max(0, ms) / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}
