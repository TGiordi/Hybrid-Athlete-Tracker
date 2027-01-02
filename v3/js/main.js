// HAT v3 · punto de entrada.
import { supabase } from './config.js';
import { applyTheme, resolved } from './theme.js';
import { initLanding, startTypewriter, openAuth, startRecovery, recoveryPending } from './landing.js';
import { renderHerramientas } from './views/herramientas.js';
import { renderRutina } from './views/rutina.js';
import { renderActividad } from './views/actividad.js';
import { renderRecorrido } from './views/recorrido.js';
import { renderHistorial } from './views/historial.js';
import { renderProgreso } from './views/progreso.js';
import { renderCoach } from './views/coach.js';
import { renderCronometro, initCronometro } from './views/cronometro.js';
import { renderHoy } from './views/hoy.js';
import { renderComidas } from './views/comidas.js';
import { renderPlanComidas } from './views/plancomidas.js';
import { renderCompras } from './views/compras.js';
import { renderAvisos } from './views/avisos.js';
import { renderPeso } from './views/peso.js';
import { renderSalida } from './views/salida.js';
import { renderCompartir } from './views/compartir.js';
import { loadMealPlan, applyMealsTab } from './meals.js';
import { offerOpenInApp, handleLink, takePendingRoute } from './applink.js';
import { initReminders } from './reminders.js';
import { renderSesion, initSessionTimers } from './views/sesion.js';
import { renderFin } from './views/fin.js';
import { mountSyncChip, checkRecovery } from './views/status.js';
import { initSync, flush } from './sync.js';
import { autoCloseIfNeeded } from './session.js';
import { getOpenActivity } from './activity.js';
import { syncTracking } from './gps.js';
import { fmtDuration } from './data.js';
import { toast } from './ui.js';
import './install.js';
import { initNative, noteNavigation, hasLeaveGuard, canLeave, setBarsTheme } from './native.js';

applyTheme();
initNative();
setBarsTheme(resolved());
document.addEventListener('hat:theme', (e) => setBarsTheme(e.detail.theme));

const ROUTES = {
  hoy: renderHoy,
  comidas: renderComidas,
  'plan-comidas': renderPlanComidas,
  compras: renderCompras,
  avisos: renderAvisos,
  peso: renderPeso,
  sesion: renderSesion,
  fin: renderFin,
  rutina: renderRutina,
  actividad: renderActividad,
  recorrido: renderRecorrido,
  salida: renderSalida,
  compartir: renderCompartir,
  historial: renderHistorial,
  progreso: renderProgreso,
  coach: renderCoach,
  herramientas: renderHerramientas,
  cronometro: renderCronometro
};
// Pestaña de la barra que queda marcada en cada ruta.
const TAB_OF = { 'plan-comidas': 'comidas', compras: 'comidas', avisos: 'herramientas', peso: 'progreso', cronometro: 'herramientas', sesion: 'hoy', fin: 'hoy', rutina: 'hoy', recorrido: 'actividad', historial: 'actividad', salida: 'actividad', compartir: 'actividad' };
const TABS = ['hoy', 'comidas', 'actividad', 'progreso', 'coach'];

let currentUser = null;
let cleanup = null;   // lo que deja la pantalla anterior (intervalos, etc.)
let renderSeq = 0;
let shownHash = '';  // la dirección de la pantalla que está a la vista

function currentRoute() {
  const name = (location.hash.match(/^#\/([\w-]+)/) || [])[1];
  return ROUTES[name] ? name : 'hoy';
}

async function render() {
  if (!currentUser) return;
  const route = currentRoute();
  const seq = ++renderSeq;
  if (typeof cleanup === 'function') cleanup();
  cleanup = null;
  const tab = TAB_OF[route] || route;
  // Herramientas vuelve a la última pestaña que se usó.
  if (TABS.includes(route)) { try { sessionStorage.setItem('hat_tab', route); } catch { /* sin almacenamiento */ } }
  document.querySelectorAll('.tabbar a').forEach((a) => {
    if (a.dataset.tab === tab) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  shownHash = location.hash;
  noteNavigation(location.hash);
  // Cada pantalla arranca con un contenedor nuevo: así los toques que escuchaba la pantalla anterior
  // (o un dibujo repetido de la misma) no quedan enganchados y se disparan dos veces.
  const old = document.getElementById('view');
  const root = old.cloneNode(false);
  old.replaceWith(root);
  window.scrollTo(0, 0);
  try {
    const result = await ROUTES[route](root, { route, user: currentUser });
    if (seq !== renderSeq) { if (typeof result === 'function') result(); return; } // ya se navegó a otra pantalla
    cleanup = result;
  } catch (error) {
    console.error(error);
    root.innerHTML = '<p class="notice notice-error">No se pudo cargar esta pantalla. Revisá la conexión y volvé a intentar.</p>';
  }
}

function showLanding() {
  document.getElementById('app').hidden = true;
  document.getElementById('landing').hidden = false;
  startTypewriter();
}

let started = false;

function showApp(user) {
  currentUser = user;
  document.getElementById('landing').hidden = true;
  document.getElementById('app').hidden = false;
  if (!location.hash) history.replaceState(null, '', '#/hoy');
  // Si la persona eligió no usar Comidas, la pestaña no se muestra.
  loadMealPlan(user.id).then(applyMealsTab).catch(() => {});
  // Avisos del día (en la app de Android) y, si se abrió desde un aviso, la pantalla que corresponde.
  initReminders(user).catch(() => {});
  const linked = takePendingRoute();
  if (linked) history.replaceState(null, '', linked);
  if (!started) {
    started = true;
    initSync();
    mountSyncChip();
    initCronometro();
    initSessionTimers();
    setInterval(autoClose, 60 * 1000);
  } else {
    flush();
  }
  autoClose().then(async () => {
    // Si quedó un recorrido grabándose (por ejemplo, se cerró la app), se vuelve a esa pantalla.
    // Ahí mismo se pregunta si sigue cuando lleva 12 horas.
    const act = await getOpenActivity();
    if (act) syncTracking(); // si la app se había cerrado en pleno recorrido, el GPS vuelve a medir
    if (act && currentRoute() !== 'recorrido') { location.hash = '#/recorrido'; return; }
    render();
    checkRecovery(user);
  });
}

// Una sesión de gimnasio abierta 12 horas seguidas se cierra sola.
async function autoClose() {
  const row = await autoCloseIfNeeded();
  if (!row) return;
  toast(`Tu sesión llevaba 12 horas abierta y se cerró sola: ${fmtDuration(row.duration_seconds * 1000)}.`);
  if (['sesion', 'fin'].includes(currentRoute())) location.hash = '#/hoy';
}

// Si la pantalla actual tiene cambios sin guardar, se pregunta antes de salir (pestañas, atrás, enlaces).
window.addEventListener('hashchange', async (e) => {
  if (hasLeaveGuard()) {
    const target = location.hash;
    let prev = shownHash;
    try { prev = new URL(e.oldURL).hash || shownHash; } catch { /* sin dirección anterior */ }
    history.replaceState(null, '', prev || '#/hoy'); // se queda mientras decide
    if (!(await canLeave())) return;
    history.replaceState(null, '', target);
  }
  render();
});

initLanding();
// Links hat:// en la app (mail de HAT, avisos) y, en el navegador de un Android, ofrecer seguir en la app.
window.addEventListener('hat:refrescar', () => { if (currentUser && ['comidas', 'hoy'].includes(currentRoute())) render(); });
window.addEventListener('hat:link', (e) => handleLink(e.detail, { loggedIn: Boolean(currentUser) }));
setTimeout(offerOpenInApp, 900);
window.addEventListener('hat:recuperada', async () => {
  const { data } = await supabase.auth.getSession();
  if (data.session?.user) showApp(data.session.user);
});

supabase.auth.onAuthStateChange((event, session) => {
  if (event === 'PASSWORD_RECOVERY') { currentUser = null; showLanding(); startRecovery(); return; }
  // Con el cambio de contraseña pendiente no se entra a la app (aunque se recargue la página).
  if (session?.user && recoveryPending()) { currentUser = null; showLanding(); openAuth('nueva'); return; }
  if (session?.user) {
    if (currentUser?.id !== session.user.id) showApp(session.user);
  } else {
    currentUser = null;
    showLanding();
  }
});

// Service worker: scope /v3/
// En la app de Android los archivos ya vienen adentro: no hace falta (y traería versiones viejas).
if ('serviceWorker' in navigator && !window.Capacitor?.isNativePlatform?.()) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch((err) => console.warn('Service worker no registrado:', err));
  });
}
