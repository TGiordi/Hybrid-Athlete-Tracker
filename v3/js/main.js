// HAT v3 · punto de entrada.
import { supabase } from './config.js';
import { applyTheme } from './theme.js';
import { initLanding, startTypewriter, openAuth } from './landing.js';
import { renderHerramientas } from './views/herramientas.js';
import { renderPronto } from './views/pronto.js';
import { renderCronometro, leaveCronometro, initCronometro } from './views/cronometro.js';
import { mountSyncChip, checkRecovery } from './views/status.js';
import { initSync, flush } from './sync.js';
import './install.js';

applyTheme();

const ROUTES = {
  hoy: renderPronto,
  actividad: renderPronto,
  progreso: renderPronto,
  coach: renderPronto,
  herramientas: renderHerramientas,
  cronometro: renderCronometro
};
// Pestaña de la barra que queda marcada en cada ruta.
const TAB_OF = { cronometro: 'herramientas' };

let currentUser = null;

function currentRoute() {
  const name = (location.hash.match(/^#\/([\w-]+)/) || [])[1];
  return ROUTES[name] ? name : 'hoy';
}

async function render() {
  if (!currentUser) return;
  const route = currentRoute();
  if (route !== 'cronometro') leaveCronometro();
  const tab = TAB_OF[route] || route;
  document.querySelectorAll('.tabbar a').forEach((a) => {
    if (a.dataset.tab === tab) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  const root = document.getElementById('view');
  window.scrollTo(0, 0);
  try {
    await ROUTES[route](root, { route, user: currentUser });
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
  if (!started) {
    started = true;
    initSync();
    mountSyncChip();
    initCronometro();
  } else {
    flush();
  }
  render();
  checkRecovery(user);
}

window.addEventListener('hashchange', render);

initLanding();

supabase.auth.onAuthStateChange((event, session) => {
  if (event === 'PASSWORD_RECOVERY') { openAuth('nueva'); return; }
  if (session?.user) {
    if (currentUser?.id !== session.user.id) showApp(session.user);
  } else {
    currentUser = null;
    showLanding();
  }
});

// Service worker: scope /v3/
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch((err) => console.warn('Service worker no registrado:', err));
  });
}
