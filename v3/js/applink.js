// Links entre el mail, la página y la app de Android.
// - En el navegador de un Android, si la página se abrió desde un mail de HAT (confirmar la cuenta o cambiar la
//   contraseña), ofrece seguir en la app: le pasa la sesión con un link hat://auth.
// - En la app, recibe esos links (y los de los avisos, hat://abrir?ruta=...).
import { supabase, APP_URL } from './config.js';
import { isNative } from './native.js';
import { openSheet } from './views/status.js';

const PACKAGE = 'io.github.tgiordi.hat';
const RECOVERY_KEY = 'hat_recuperacion';
let pendingRoute = null;

const paramsOf = (text) => new URLSearchParams(String(text || '').replace(/^[#?]/, ''));

// ---------- En el navegador ----------
export function offerOpenInApp() {
  const hash = window.__authHash;
  if (!hash || isNative() || !/Android/i.test(navigator.userAgent)) return;
  window.__authHash = '';
  const p = paramsOf(hash);
  const access = p.get('access_token');
  const refresh = p.get('refresh_token');
  const type = p.get('type') || '';
  if (!access || !refresh) return;
  const recovery = type === 'recovery';
  const q = new URLSearchParams({ access_token: access, refresh_token: refresh, type }).toString();
  const fallback = encodeURIComponent(`${APP_URL}${hash}`);
  const intent = `intent://auth?${q}#Intent;scheme=hat;package=${PACKAGE};S.browser_fallback_url=${fallback};end`;
  const sheet = openSheet(`
    <h2 id="al-title">${recovery ? 'Cambiá tu contraseña en la app' : 'Tu cuenta quedó confirmada'}</h2>
    <p>${recovery ? 'Si tenés la app de HAT instalada, abrila para elegir la contraseña nueva ahí.' : 'Si tenés la app de HAT instalada, abrila para entrar directo.'}</p>
    <a class="btn btn-primary btn-block" id="al-open" href="${intent}">Abrir en la app HAT</a>
    <button type="button" class="btn btn-ghost btn-block" data-a="stay">Seguir en el navegador</button>`, { labelledBy: 'al-title' });
  sheet.el.querySelector('[data-a="stay"]').addEventListener('click', () => sheet.close());
  sheet.el.querySelector('#al-open').addEventListener('click', () => {
    // La sesión sigue en la app: el navegador la suelta (solo acá, sin cerrarla en el servidor).
    setTimeout(async () => {
      try { localStorage.removeItem(RECOVERY_KEY); } catch { /* nada */ }
      await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
      sheet.close();
      openSheet('<h2 id="al-ok">Seguí en la app</h2><p>Ya podés cerrar esta pestaña.</p>', { labelledBy: 'al-ok' });
    }, 1500);
  });
}

// ---------- En la app ----------
export async function handleLink(url, { loggedIn } = {}) {
  let u;
  try { u = new URL(url); } catch { return; }
  if (u.protocol !== 'hat:') return;
  const where = u.hostname || u.pathname.replace(/^\/+/, '');
  if (where === 'auth') {
    const p = u.searchParams;
    const access = p.get('access_token');
    const refresh = p.get('refresh_token');
    if (!access || !refresh) return;
    if (p.get('type') === 'recovery') { try { localStorage.setItem(RECOVERY_KEY, '1'); } catch { /* nada */ } }
    await supabase.auth.setSession({ access_token: access, refresh_token: refresh }).catch(() => {});
    return;
  }
  if (where === 'abrir') {
    const route = u.searchParams.get('ruta') || '#/hoy';
    if (!route.startsWith('#/')) return;
    if (loggedIn) location.hash = route; else pendingRoute = route;
  }
}

export function takePendingRoute() { const r = pendingRoute; pendingRoute = null; return r; }
