// Seguimiento del GPS mientras hay un recorrido abierto, sin depender de qué pantalla esté a la vista.
// En la app de Android usa un servicio nativo con una notificación fija: sigue midiendo con la pantalla
// apagada o en otra app. En el navegador usa la ubicación del navegador (solo con la app a la vista).
import { getOpenActivity, addPoint } from './activity.js';
import { isNative, nativePlugin, prepareAlarms } from './native.js';

let watch = null;          // { native: true, id } o { native: false, id }
let status = 'buscando';   // buscando | ok | debil | sin-permiso
let lastFix = 0;
let chain = Promise.resolve();
const listeners = new Set();

const emit = () => listeners.forEach((fn) => { try { fn({ status, lastFix }); } catch { /* pantalla cerrada */ } });

export function onGps(fn) { listeners.add(fn); fn({ status, lastFix }); return () => listeners.delete(fn); }
export const gpsStatus = () => (status === 'ok' && Date.now() - lastFix > 30000 ? 'debil' : status);
export const isTracking = () => !!watch;

// Los puntos se guardan de a uno, en orden, para que no se pisen dos escrituras.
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
  if (watch) return;
  status = 'buscando';
  const bg = isNative() ? nativePlugin('BackgroundGeolocation') : null;
  if (bg) {
    watch = { native: true, id: null };
    prepareAlarms(); // en Android 13 o más nuevo, sin permiso de avisos no se ve la notificación del recorrido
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
    watch = { native: false, id };
  } else {
    handleError(1);
  }
  emit();
}

export async function stopTracking() {
  const w = watch;
  watch = null;
  if (!w) return;
  if (w.native) {
    const bg = nativePlugin('BackgroundGeolocation');
    if (bg && w.id) { try { await bg.removeWatcher({ id: w.id }); } catch { /* ya estaba cortado */ } }
  } else if (w.id != null) {
    navigator.geolocation.clearWatch(w.id);
  }
  await chain;
}

// Deja el GPS prendido o apagado según el recorrido guardado (abierto y sin pausa = midiendo).
export async function syncTracking() {
  const act = await getOpenActivity();
  if (act && !act.pausedAt) await startTracking();
  else await stopTracking();
}

export function openLocationSettings() {
  const bg = nativePlugin('BackgroundGeolocation');
  if (bg) bg.openSettings();
}
