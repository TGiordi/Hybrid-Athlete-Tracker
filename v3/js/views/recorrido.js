// Recorrido en curso con el GPS: tiempo, distancia, velocidad o ritmo, y dibujo del camino.
import { esc, toast } from '../ui.js';
import {
  KINDS, ASK_AFTER_MS, getOpenActivity, pauseActivity, resumeActivity, finishActivity, discardActivity,
  setActivityMeta, elapsedMs, measure, loadRoutes, fmtKm, fmtKmh, fmtPace, fmtHms,
} from '../activity.js';
import { routeMap } from '../map.js';
import { formatClock } from '../timer.js';
import { openSheet } from './status.js';
import { onGps, gpsStatus, syncTracking, stopTracking, openLocationSettings, trackPoints, finalPoints, clearTrack, batteryRestricted, askBattery } from '../gps.js';
import { isNative } from '../native.js';

const BACK = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"></path></svg>';

export async function renderRecorrido(root, { user }) {
  let act = await getOpenActivity();
  if (!act) { location.hash = '#/actividad'; return () => {}; }
  const routes = await loadRoutes(user.id);
  let gps = 'buscando';
  let wakeLock = null;
  const native = isNative();
  let askedAt = act.askedAt || 0;

  root.innerHTML = `
    <header class="session-header">
      <a class="icon-btn" href="#/actividad" aria-label="Volver a Actividad">${BACK}</a>
      <div class="segmented compact" role="radiogroup" aria-label="Tipo de recorrido">
        ${['bici', 'trote', 'caminata'].map((k) => `<button type="button" role="radio" data-kind="${k}">${KINDS[k].label}</button>`).join('')}
      </div>
      <span class="gps-pill" id="gps"><span class="dot"></span>GPS</span>
    </header>
    <section class="section track-box" aria-label="Mapa del recorrido"><div class="track-map" id="map"></div><p class="track-msg" id="track-msg"></p></section>
    <section class="section center">
      <span class="muted small">Tiempo</span>
      <div class="big-clock" id="clock">0:00</div>
      <div class="stats3" id="metrics"></div>
    </section>
    ${routes.length ? `<section class="section"><span class="muted small">Este recorrido es</span>
      <div class="chips-wrap">${routes.map((r) => `<button type="button" class="chip" data-route="${r.id}" aria-pressed="${act.routeId === r.id}">${esc(r.name)}</button>`).join('')}</div></section>` : ''}
    <p class="muted small section">${native
      ? 'Podés apagar la pantalla, guardar el celular o usar otras apps: HAT sigue midiendo y lo vas a ver en la notificación.'
      : 'En el navegador la pantalla queda encendida mientras grabás: si la bloqueás, deja de medir. Con la app de Android (Herramientas › Descargar la app) podés apagarla.'}</p>
    <div class="section card pad warn-card" id="battery" hidden>
      <p><strong>Para que no se corte la grabación</strong></p>
      <p class="muted small">Android puede frenar HAT para ahorrar batería y el recorrido queda a medias. Dejá que HAT funcione sin restricciones de batería.</p>
      <button type="button" class="btn btn-primary btn-block" id="battery-btn">Permitir</button>
    </div>
    <div class="section" id="gps-off" hidden>
      <p class="muted small">La ubicación del celular está apagada: prendela para que HAT pueda medir.</p>
      <button type="button" class="btn btn-outline btn-block" id="gps-btn">Prender la ubicación</button>
    </div>
    <div class="section" id="perm" hidden>
      <p class="muted small" id="perm-web">Para darle permiso, tocá el candado al lado de la dirección y activá la ubicación. Si no lo vas a grabar, descartalo.</p>
      <button type="button" class="btn btn-outline btn-block" id="settings">Abrir los permisos de ubicación</button>
      <button type="button" class="btn btn-ghost btn-block danger-text" id="discard-now">Descartar este recorrido</button>
    </div>
    <div class="clock-actions section">
      <button type="button" class="btn btn-outline" id="pause">Pausar</button>
      <button type="button" class="btn btn-primary" id="finish">Terminar</button>
    </div>`;
  document.body.classList.add('focus-mode', 'no-rest');

  const $ = (s) => root.querySelector(s);
  function drawKind() { root.querySelectorAll('[data-kind]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.kind === act.kind))); }

  let map = null;
  let mapPts = -1;
  routeMap($('#map'), trackPoints(act), { interactive: false, follow: true }).then((m) => { map = m; draw(); }).catch(() => {});

  function draw() {
    const ms = elapsedMs(act);
    $('#clock').textContent = formatClock(ms, 'floor');
    const pts = trackPoints(act);
    const { distanceM, movingSec } = measure(pts);
    const t = movingSec || ms / 1000;
    const speed = distanceM > 50 && t > 0 ? (distanceM / 1000) / (t / 3600) : 0;
    const rate = act.kind === 'bici' ? fmtKmh(speed) : fmtPace(distanceM > 50 ? t / (distanceM / 1000) : 0);
    $('#metrics').innerHTML = [[fmtKm(distanceM), 'distancia'], [rate, act.kind === 'bici' ? 'velocidad media' : 'ritmo medio'], [fmtHms(movingSec), 'en movimiento']]
      .map(([v, l]) => `<div><strong>${v}</strong><span>${l}</span></div>`).join('');
    if (map && pts.length !== mapPts) { map.update(pts); mapPts = pts.length; }
    const msg = gps === 'sin-permiso' ? 'HAT no tiene permiso para usar la ubicación. Sin eso no puede medir el recorrido.'
      : act.pausedAt ? 'En pausa.' : pts.length < 2 ? 'Esperando la señal del GPS…' : '';
    $('#track-msg').textContent = msg;
    $('#track-msg').hidden = !msg;
    $('#perm').hidden = gps !== 'sin-permiso';
    $('#gps-off').hidden = gps !== 'apagado';
    $('#battery').hidden = !native || !batteryRestricted();
    $('#settings').hidden = !native;
    $('#perm-web').hidden = native;
    const pill = $('#gps');
    pill.className = `gps-pill ${gps}`;
    pill.lastChild.textContent = { buscando: 'Buscando GPS', ok: 'GPS', debil: 'GPS débil', apagado: 'GPS apagado', 'sin-permiso': 'Sin GPS' }[gps];
    $('#pause').textContent = act.pausedAt ? 'Seguir' : 'Pausar';
    if (ms > ASK_AFTER_MS && Date.now() - askedAt > ASK_AFTER_MS / 2) askContinue();
  }

  // En el navegador hace falta la pantalla encendida; en la app de Android no.
  async function keepAwake() {
    if (native) return;
    try { if ('wakeLock' in navigator && document.visibilityState === 'visible') wakeLock = await navigator.wakeLock.request('screen'); } catch { /* sin bloqueo */ }
  }
  const onVisible = async () => { if (document.visibilityState === 'visible') { keepAwake(); act = (await getOpenActivity()) || act; draw(); } };

  function askContinue() {
    askedAt = Date.now();
    setActivityMeta({ askedAt });
    const sheet = openSheet(`
      <h2 id="ask-title">¿Seguís con el recorrido?</h2>
      <p class="center">Lleva ${fmtHms(elapsedMs(act) / 1000)} grabando.</p>
      <button type="button" class="btn btn-primary btn-block" data-a="keep">Sí, sigo</button>
      <button type="button" class="btn btn-outline btn-block" data-a="end">Terminarlo ahora</button>`, { labelledBy: 'ask-title' });
    sheet.el.addEventListener('click', (e) => {
      const a = e.target.closest('[data-a]')?.dataset.a;
      if (!a) return;
      sheet.close();
      if (a === 'end') openFinish();
    });
  }

  function openFinish() {
    const { distanceM } = measure(trackPoints(act));
    const sheet = openSheet(`
      <h2 id="fin-title">Terminar recorrido</h2>
      <p class="center">${fmtKm(distanceM)} en ${fmtHms(elapsedMs(act) / 1000)}</p>
      <label class="field">Nombre (opcional)<input class="input" id="f-title" value="${esc(routes.find((r) => r.id === act.routeId)?.name || '')}" placeholder="Ej.: Casa → Toscana"></label>
      <label class="field">Comentario (opcional)<input class="input" id="f-note" placeholder="Ej.: con viento en contra"></label>
      <button type="button" class="btn btn-primary btn-block" data-a="save">Guardar recorrido</button>
      <button type="button" class="btn btn-ghost" data-a="back">Seguir grabando</button>
      <button type="button" class="btn btn-ghost danger-text" data-a="discard">Descartar</button>`, { labelledBy: 'fin-title' });
    sheet.el.addEventListener('click', async (e) => {
      const a = e.target.closest('[data-a]')?.dataset.a;
      if (!a) return;
      if (a === 'back') { sheet.close(); return; }
      if (a === 'discard') { await stopTracking(); await discardActivity(); await clearTrack(); sheet.close(); toast('Recorrido descartado.'); location.hash = '#/actividad'; return; }
      await stopTracking();
      const points = await finalPoints(act);
      const row = await finishActivity({ title: sheet.el.querySelector('#f-title').value.trim(), note: sheet.el.querySelector('#f-note').value.trim(), points });
      await clearTrack();
      sheet.close();
      toast(`Recorrido guardado: ${fmtKm(row.distance_m)}.`);
      location.hash = `#/salida?id=${encodeURIComponent(row.client_id)}`;
    });
  }

  root.querySelectorAll('[data-kind]').forEach((b) => b.addEventListener('click', async () => { act = await setActivityMeta({ kind: b.dataset.kind }); drawKind(); draw(); }));
  root.querySelectorAll('[data-route]').forEach((b) => b.addEventListener('click', async () => {
    const id = act.routeId === b.dataset.route ? null : b.dataset.route;
    act = await setActivityMeta({ routeId: id });
    root.querySelectorAll('[data-route]').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.route === id)));
  }));
  $('#pause').addEventListener('click', async () => { act = act.pausedAt ? await resumeActivity() : await pauseActivity(); await syncTracking(); draw(); });
  $('#settings').addEventListener('click', openLocationSettings);
  $('#discard-now').addEventListener('click', async () => { await stopTracking(); await discardActivity(); await clearTrack(); toast('Recorrido descartado.'); location.hash = '#/actividad'; });
  $('#gps-btn').addEventListener('click', openLocationSettings);
  $('#battery-btn').addEventListener('click', async () => { await askBattery(); draw(); });
  $('#finish').addEventListener('click', openFinish);

  drawKind();
  // El GPS sigue aunque salgas de esta pantalla: se corta solo al pausar, terminar o descartar.
  const offGps = onGps(async () => { gps = gpsStatus(); act = (await getOpenActivity()) || act; draw(); });
  syncTracking();
  keepAwake();
  document.addEventListener('visibilitychange', onVisible);
  const tick = setInterval(() => { gps = gpsStatus(); draw(); }, 1000);
  draw();

  return () => {
    clearInterval(tick);
    offGps();
    if (map) map.destroy();
    document.removeEventListener('visibilitychange', onVisible);
    if (wakeLock) wakeLock.release().catch(() => {});
    document.body.classList.remove('focus-mode', 'no-rest');
  };
}
