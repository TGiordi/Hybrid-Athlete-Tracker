// Seguimiento del GPS mientras hay un recorrido abierto, sin depender de qué pantalla esté a la vista.
// En la app de Android graba un servicio nativo propio (HatTrack): guarda cada punto en el celular aunque
// Android cierre la app, y muestra una notificación fija con los km. En el navegador usa la ubicación del
// navegador (solo con la app a la vista).
import { getOpenActivity, addPoint, pendingPoints, flushPoints, KINDS } from './activity.js';
import { isNative, nativePlugin, prepareAlarms } from './native.js';

let watch = null;          // { kind: 'hat' } | { kind: 'bg', id } | { kind: 'web', id }
let status = 'buscando';   // buscando | ok | debil | apagado | sin-permiso
let lastFix = 0;
let battery = true;        // false: Android puede cortar HAT para ahorrar batería
let chain = Promise.resolve();
let poll = null;
let nativePts = [];        // puntos que grabó el servicio nativo para el recorrido abierto
let nativeId = '';
const listeners = new Set();

const emit = () => listeners.forEach((fn) => { try { fn({ status, lastFix }); } catch { /* pantalla cerrada */ } });
const hatTrack = () => (isNative() ? nativePlugin('HatTrack') : null);

export function onGps(fn) { listeners.add(fn); fn({ status, lastFix }); return () => listeners.delete(fn); }
export const gpsStatus = () => (status === 'ok' && Date.now() - lastFix > 30000 ? 'debil' : status);
export const isTracking = () => !!watch;
export const batteryRestricted = () => !battery;

// Todos los puntos del recorrido abierto: los guardados, los que esperan guardarse y los del servicio nativo.
export function trackPoints(act) {
  if (!act) return [];
  const extra = nativeId === act.clientId ? nativePts : pendingPoints();
  return extra.length ? [...(act.points || []), ...extra] : (act.points || []);
}

// ---------- Servicio nativo de HAT ----------
async function refreshNative() {
  const ht = hatTrack();
  if (!ht) return;
  try {
    const st = await ht.status();
    battery = st.battery !== false;
    if (st.id && st.id === nativeId) {
      const { points } = await ht.points({ from: nativePts.length });
      if (points?.length) nativePts = nativePts.concat(points);
    }
    if (st.permission !== 'granted') status = 'sin-permiso';
    else if (st.gpsOn === false) status = 'apagado';
    else if (st.lastFix) {
      lastFix = st.lastFix;
      const age = Date.now() - st.lastFix;
      status = age < 15000 && st.accuracy <= 35 ? 'ok' : age < 60000 ? 'debil' : 'buscando';
    } else status = st.paused ? 'ok' : 'buscando';
  } catch { /* la app se está cerrando */ }
  emit();
}

async function loadNative(act) {
  const ht = hatTrack();
  if (!ht || !act) return;
  if (nativeId !== act.clientId) { nativeId = act.clientId; nativePts = []; }
  await refreshNative();
}

function startPoll() {
  if (poll) return;
  poll = setInterval(() => { if (document.visibilityState === 'visible') refreshNative(); }, 2500);
}
function stopPoll() { clearInterval(poll); poll = null; }

// ---------- GPS del navegador o plugin anterior ----------
function handle(pos) {
  lastFix = Date.now();
  status = pos.coords.accuracy <= 35 ? 'ok' : 'debil';
  chain = chain.then(() => addPoint(pos)).catch(() => false).then((added) => { emit(); return added; });
}

function handleError(code) {
  status = code === 'NOT_AUTHORIZED' || code === 1 ? 'sin-permiso' : 'debil';
  emit();
}

export async function startTracking() {
  const act = await getOpenActivity();
  const ht = hatTrack();
  if (ht && act) {
    watch = { kind: 'hat' };
    prepareAlarms(); // en Android 13 o más nuevo, sin permiso de avisos no se ve la notificación del recorrido
    try {
      const res = await ht.start({ id: act.clientId, title: KINDS[act.kind]?.label || 'Recorrido', paused: Boolean(act.pausedAt) });
      if (res && res.ok === false) { status = 'sin-permiso'; emit(); }
    } catch { status = 'sin-permiso'; emit(); }
    await loadNative(act);
    startPoll();
    return;
  }
  if (watch) return;
  status = 'buscando';
  const bg = isNative() ? nativePlugin('BackgroundGeolocation') : null;
  if (bg) {
    watch = { kind: 'bg', id: null };
    prepareAlarms();
    try {
      const id = await bg.addWatcher({
        backgroundTitle: 'HAT está grabando tu recorrido',
        backgroundMessage: 'Podés apagar la pantalla. Tocá acá para volver a la app.',
        requestPermissions: true,
        stale: false,
        distanceFilter: 0,
      }, (loc, err) => {
        if (err) { handleError(err.code); return; }
        if (loc) handle({ coords: { latitude: loc.latitude, longitude: loc.longitude, accuracy: loc.accuracy ?? 99 }, timestamp: loc.time || Date.now() });
      });
      if (watch) watch.id = id; else bg.removeWatcher({ id });
    } catch (err) {
      watch = null;
      handleError(err?.code || 'NOT_AUTHORIZED');
    }
  } else if ('geolocation' in navigator) {
    const id = navigator.geolocation.watchPosition(handle, (err) => handleError(err.code), { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 });
    watch = { kind: 'web', id };
  } else {
    handleError(1);
  }
  emit();
}

// Pausa: en Android el servicio sigue con la notificación "en pausa" pero sin usar el GPS.
export async function pauseTracking() {
  const ht = hatTrack();
  if (ht) { try { await ht.pause(); } catch { /* sin servicio */ } await refreshNative(); return; }
  await stopTracking();
}

export async function stopTracking() {
  const w = watch;
  watch = null;
  stopPoll();
  const ht = hatTrack();
  if (ht) {
    try { await ht.stop(); } catch { /* ya estaba cortado */ }
    return;
  }
  if (!w) return;
  if (w.kind === 'bg') {
    const bg = nativePlugin('BackgroundGeolocation');
    if (bg && w.id) { try { await bg.removeWatcher({ id: w.id }); } catch { /* ya estaba cortado */ } }
  } else if (w.kind === 'web' && w.id != null) {
    navigator.geolocation.clearWatch(w.id);
  }
  await chain;
  await flushPoints();
}

// Todos los puntos al terminar (en Android, leídos del archivo del servicio).
export async function finalPoints(act) {
  await chain;
  if (hatTrack()) await loadNative(act);
  return trackPoints(act);
}

// Borra lo que grabó el servicio nativo (después de guardar o descartar el recorrido).
export async function clearTrack() {
  const ht = hatTrack();
  nativePts = [];
  nativeId = '';
  if (ht) { try { await ht.clear(); } catch { /* nada grabado */ } }
}

// Deja el GPS prendido, en pausa o apagado según el recorrido guardado.
export async function syncTracking() {
  const act = await getOpenActivity();
  if (act && !act.pausedAt) await startTracking();
  else if (act && hatTrack()) { await startTracking(); }
  else await stopTracking();
}

export function openLocationSettings() {
  const ht = hatTrack();
  if (ht) { (status === 'apagado' ? ht.openGps() : ht.openSettings()).catch(() => {}); return; }
  const bg = nativePlugin('BackgroundGeolocation');
  if (bg) bg.openSettings();
}

// Pide a Android que no corte HAT por ahorro de batería (así no se corta la grabación).
export async function askBattery() {
  const ht = hatTrack();
  if (!ht) return true;
  try { const r = await ht.requestBattery(); battery = r.battery !== false; } catch { /* sin cartel */ }
  return battery;
}

// Al volver a la app: si Android había cortado el servicio, vuelve a arrancarlo.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !hatTrack()) return;
  getOpenActivity().then((act) => { if (act) syncTracking(); });
});
