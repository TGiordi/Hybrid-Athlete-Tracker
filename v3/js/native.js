// Funciones del celular cuando HAT corre como app de Android (Capacitor).
// En el navegador todo esto no hace nada y la app sigue igual.
// Los plugins se registran con el núcleo de Capacitor (vendor/capacitor.js, que solo trae el APK).

const cap = () => (typeof window !== 'undefined' && window.Capacitor?.isNativePlatform?.() ? window.Capacitor : null);
export const isNative = () => !!cap();

const cache = {};
function plugin(name) {
  const c = cap();
  if (!c) return null;
  if (!cache[name]) {
    try { cache[name] = typeof c.registerPlugin === 'function' ? c.registerPlugin(name) : (c.Plugins?.[name] || null); } catch { cache[name] = c.Plugins?.[name] || null; }
  }
  return cache[name];
}
export const nativePlugin = (name) => plugin(name);

// ---------- Vibración ----------
// En la app usa el vibrador del sistema (funciona en modo "solo vibrar"); en el navegador, la API web.
export function vibrate(pattern) {
  const list = Array.isArray(pattern) ? pattern : [pattern];
  const hp = plugin('Haptics');
  if (hp) {
    // Haptics vibra de a un pulso: se arma el patrón con pausas.
    let at = 0;
    list.forEach((ms, i) => { if (i % 2 === 0) setTimeout(() => hp.vibrate({ duration: ms }).catch(() => {}), at); at += ms; });
    return;
  }
  try { if (navigator.vibrate) navigator.vibrate(list); } catch { /* sin vibrador */ }
}

// Toque corto de confirmación (al guardar una serie, por ejemplo).
export function tap(strength = 'MEDIUM') {
  const hp = plugin('Haptics');
  if (hp) { hp.impact({ style: strength }).catch(() => {}); return; }
  try { if (navigator.vibrate) navigator.vibrate(strength === 'HEAVY' ? 60 : 30); } catch { /* sin vibrador */ }
}

// ---------- Avisos (suenan aunque el celular esté bloqueado) ----------
// Canal propio: sonido de HAT, importancia alta (baja la música mientras suena) y vibración.
const CHANNEL = 'hat-fin-descanso';
let channelReady = null;
async function ensureChannel() {
  const ln = plugin('LocalNotifications');
  if (!ln) return null;
  if (!channelReady) {
    channelReady = (async () => {
      try {
        let perm = await ln.checkPermissions();
        if (perm.display !== 'granted') perm = await ln.requestPermissions();
        await ln.createChannel({
          id: CHANNEL, name: 'Fin del descanso', description: 'Avisa cuando termina un descanso, una serie por tiempo o una cuenta regresiva',
          importance: 5, visibility: 1, vibration: true, sound: 'hat_fin.wav', lights: true, lightColor: '#86A9D6',
        }).catch(() => {});
        return perm.display === 'granted';
      } catch { return false; }
    })();
  }
  const ok = await channelReady;
  if (!ok) channelReady = null; // si no dio permiso, se vuelve a preguntar la próxima vez
  return ok ? ln : null;
}

// Alarma nativa de HAT (APK 3.0.7 en adelante): suena a horario con el celular bloqueado,
// baja la música mientras suena y vibra. Si el APK es más viejo, se usa el aviso de antes.
let hatAlarmOk = null;
async function hatAlarm() {
  const ha = plugin('HatAlarm');
  if (!ha) return null;
  if (hatAlarmOk === false) return null;
  try {
    const r = await ha.ensurePermission();
    hatAlarmOk = true;
    return r && r.granted === false ? { plugin: ha, granted: false } : { plugin: ha, granted: true };
  } catch { hatAlarmOk = false; return null; } // el APK no trae la alarma nativa
}

export async function scheduleAlarm(id, atMs, title, body) {
  const ha = await hatAlarm();
  if (ha) {
    if (atMs <= Date.now() + 300) { await cancelAlarm(id); return false; }
    // "Bajar la música" (por defecto) o "Sonar encima", según Herramientas › Sonidos.
    let duck = true;
    try { duck = JSON.parse(localStorage.getItem('hat_sonido') || '{}').mix !== 'encima'; } catch { /* por defecto baja */ }
    try { await ha.plugin.schedule({ id, at: Math.round(atMs), title, body, duck }); } catch { return false; }
    // Sin permiso de notificaciones igual suena y vibra; solo no se ve el cartel.
    return true;
  }
  const ln = await ensureChannel();
  if (!ln) return false;
  try {
    await ln.cancel({ notifications: [{ id }] }).catch(() => {});
    if (atMs <= Date.now() + 300) return false;
    await ln.schedule({ notifications: [{
      id, title, body, channelId: CHANNEL, sound: 'hat_fin.wav',
      schedule: { at: new Date(atMs), allowWhileIdle: true },
      smallIcon: 'ic_stat_hat', iconColor: '#1F3A5F', autoCancel: true,
    }] });
    return true;
  } catch (err) { console.warn('No se pudo programar el aviso', err); return false; }
}

export async function cancelAlarm(id) {
  if (hatAlarmOk) { try { await plugin('HatAlarm').cancel({ id }); } catch { /* nada */ } return; }
  const ln = plugin('LocalNotifications');
  if (!ln) return;
  try { await ln.cancel({ notifications: [{ id }] }); } catch { /* nada que cancelar */ }
}

// Se pide el permiso de avisos al empezar a usar los temporizadores, no al abrir la app.
export function prepareAlarms() { if (isNative()) hatAlarm().then((ha) => { if (!ha) ensureChannel(); }); }

// ---------- Pantalla encendida ----------
// Cada temporizador pide la pantalla con su nombre; se apaga recién cuando ninguno la necesita.
// (Antes, al terminar el cronómetro se apagaba aunque siguiera corriendo la serie.)
const awakeHolders = new Set();
export async function keepAwake(on, who = 'app') {
  const before = awakeHolders.size > 0;
  if (on) awakeHolders.add(who); else awakeHolders.delete(who);
  const after = awakeHolders.size > 0;
  if (before === after) return true;
  const ka = plugin('KeepAwake');
  if (!ka) return false;
  try { await (after ? ka.keepAwake() : ka.allowSleep()); return true; } catch { return false; }
}

// ---------- Enlaces externos ----------
// En la app de Android, una dirección de afuera se abre en la app que corresponda (YouTube, el navegador).
// En el navegador, en una pestaña nueva.
export function openExternal(url) {
  if (isNative()) { window.location.href = url; return; }
  const w = window.open(url, '_blank', 'noopener');
  if (!w) window.location.href = url;
}

// ---------- Barra de estado ----------
// Íconos claros sobre el tema oscuro y oscuros sobre el claro.
export function setBarsTheme(theme) {
  const sb = plugin('SystemBars');
  if (!sb) return;
  sb.setStyle({ style: theme === 'oscuro' ? 'DARK' : 'LIGHT' }).catch(() => {});
}

// ---------- Volver atrás (botón del celular y Escape en la compu) ----------
// Una pantalla puede pedir ser consultada antes de salir (por ejemplo, Editar rutina con cambios sin guardar).
let leaveGuard = null;
export function setLeaveGuard(fn) { leaveGuard = fn; return () => { if (leaveGuard === fn) leaveGuard = null; }; }
export const hasLeaveGuard = () => !!leaveGuard;
export async function canLeave() {
  if (!leaveGuard) return true;
  let ok = true;
  try { ok = (await leaveGuard()) !== false; } catch { ok = true; }
  if (ok) leaveGuard = null; // ya se guardó o descartó: no se vuelve a preguntar
  return ok;
}

const ROOT = 'hoy';
const currentRoute = () => (location.hash.replace(/^#\/?/, '').split('?')[0]) || ROOT;

// Hojas abiertas y visibles (selectores, confirmaciones): atrás las cierra primero.
// (La ventana de ingreso de la pantalla de inicio también es una .backdrop, pero queda oculta.)
export const openSheets = () => [...document.querySelectorAll('.backdrop')].filter((b) => b.getClientRects().length > 0);
function closeTopSheet() {
  if (!openSheets().length) return false;
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  return true;
}

// Pila propia de pantallas visitadas, para que "atrás" nunca saque de la app sin querer.
const stack = [];
let goingBack = false;
// La llama el enrutador cada vez que se muestra una pantalla.
export function noteNavigation(hash) {
  const h = hash || `#/${ROOT}`;
  if (!stack.length) { stack.push(h); return; }
  if (goingBack) { goingBack = false; return; }
  if (stack[stack.length - 2] === h) stack.pop(); // el navegador fue para atrás solo
  else if (stack[stack.length - 1] !== h) stack.push(h);
}

export async function goBack() {
  if (closeTopSheet()) return;
  if (!(await canLeave())) return;
  if (stack.length > 1) {
    stack.pop();
    goingBack = true;
    location.replace(stack[stack.length - 1]);
    return;
  }
  if (currentRoute() !== ROOT) { goingBack = true; stack[0] = `#/${ROOT}`; location.replace(`#/${ROOT}`); return; }
  try { await plugin('App')?.minimizeApp?.(); } catch { /* en el navegador no hay nada que minimizar */ }
}

export function initNative() {
  // Escape en la compu: igual que el botón atrás del celular, cuando no se está escribiendo.
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !e.isTrusted) return;
    if (openSheets().length) return; // la hoja abierta se cierra sola
    const tag = (e.target?.tagName || '').toLowerCase();
    if (['input', 'textarea', 'select'].includes(tag)) { e.target.blur(); return; }
    goBack();
  });
  const c = cap();
  if (!c) return;
  document.documentElement.classList.add('native');
  const app = plugin('App');
  try {
    app?.addListener('backButton', () => { goBack(); });
    // Al volver a la app se sincroniza enseguida y se redibuja.
    app?.addListener('resume', () => { window.dispatchEvent(new Event('online')); document.dispatchEvent(new Event('hat:resume')); });
    // Links hat:// (desde el mail de HAT o al tocar un aviso).
    app?.addListener('appUrlOpen', (e) => { if (e?.url) window.dispatchEvent(new CustomEvent('hat:link', { detail: e.url })); });
    app?.getLaunchUrl?.().then((r) => { if (r?.url) setTimeout(() => window.dispatchEvent(new CustomEvent('hat:link', { detail: r.url })), 0); }).catch(() => {});
  } catch { /* sin plugin App */ }
}

// ---------- Avisos del día (solo en la app de Android) ----------
export async function setNativeReminders(items) {
  const p = plugin('HatAlarm');
  if (!p?.setReminders) return null;
  try { return await p.setReminders({ items }); } catch { return null; }
}
export async function takeReminderDone() {
  const p = plugin('HatAlarm');
  if (!p?.takeDone) return [];
  try { const r = await p.takeDone(); return Array.isArray(r?.items) ? r.items : []; } catch { return []; }
}
export async function ensureNotifyPermission() {
  const p = plugin('HatAlarm');
  if (!p?.ensurePermission) return false;
  try { return Boolean((await p.ensurePermission())?.granted); } catch { return false; }
}
