// Funciones del celular cuando HAT corre como app de Android (Capacitor).
// En el navegador todo esto no hace nada y la app sigue igual.

const cap = () => (typeof window !== 'undefined' && window.Capacitor?.isNativePlatform?.() ? window.Capacitor : null);
export const isNative = () => !!cap();

const cache = {};
function plugin(name) {
  const c = cap();
  if (!c) return null;
  if (!cache[name]) cache[name] = c.Plugins?.[name] || c.registerPlugin?.(name) || null;
  return cache[name];
}

export const nativePlugin = (name) => plugin(name);

// ---------- Avisos (suenan aunque el celular esté bloqueado) ----------
let channelReady = null;
async function ensureChannel() {
  const ln = plugin('LocalNotifications');
  if (!ln) return null;
  if (!channelReady) {
    channelReady = (async () => {
      try {
        let perm = await ln.checkPermissions();
        if (perm.display !== 'granted') perm = await ln.requestPermissions();
        await ln.createChannel({ id: 'descanso', name: 'Fin del descanso', description: 'Avisa cuando termina un descanso o una cuenta regresiva', importance: 5, visibility: 1, vibration: true, sound: 'default' }).catch(() => {});
        return perm.display === 'granted';
      } catch { return false; }
    })();
  }
  return (await channelReady) ? ln : null;
}

export async function scheduleAlarm(id, atMs, title, body) {
  const ln = await ensureChannel();
  if (!ln) return;
  try {
    await ln.cancel({ notifications: [{ id }] }).catch(() => {});
    if (atMs <= Date.now() + 500) return;
    await ln.schedule({ notifications: [{ id, title, body, channelId: 'descanso', schedule: { at: new Date(atMs), allowWhileIdle: true }, smallIcon: 'ic_stat_hat', autoCancel: true }] });
  } catch (err) { console.warn('No se pudo programar el aviso', err); }
}

export async function cancelAlarm(id) {
  const ln = plugin('LocalNotifications');
  if (!ln) return;
  try { await ln.cancel({ notifications: [{ id }] }); } catch { /* nada que cancelar */ }
}

// Se pide el permiso de avisos al empezar a usar los temporizadores, no al abrir la app.
export function prepareAlarms() { if (isNative()) ensureChannel(); }

// ---------- Pantalla encendida ----------
export async function keepAwake(on) {
  const ka = plugin('KeepAwake');
  if (!ka) return false;
  try { await (on ? ka.keepAwake() : ka.allowSleep()); return true; } catch { return false; }
}

// ---------- Botón atrás de Android ----------
export function initNative() {
  const c = cap();
  if (!c) return;
  document.documentElement.classList.add('native');
  const app = plugin('App');
  app?.addListener?.('backButton', () => {
    // Primero se cierra lo que esté abierto encima (hojas, guías).
    const sheet = document.querySelector('.backdrop');
    if (sheet) { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return; }
    const route = (location.hash.replace(/^#\/?/, '').split('?')[0]) || 'hoy';
    if (route !== 'hoy' && history.length > 1) history.back();
    else app.minimizeApp?.();
  });
  // Al volver a la app se sincroniza enseguida.
  app?.addListener?.('resume', () => window.dispatchEvent(new Event('online')));
}
