// Recorrido en curso con el GPS: tiempo, distancia, velocidad o ritmo, y dibujo del camino.
import { esc, toast } from '../ui.js';
import {
  KINDS, ASK_AFTER_MS, getOpenActivity, addPoint, pauseActivity, resumeActivity, finishActivity, discardActivity,
  setActivityMeta, elapsedMs, measure, trackSvg, loadRoutes, fmtKm, fmtKmh, fmtPace, fmtHms,
} from '../activity.js';
import { formatClock } from '../timer.js';
import { openSheet } from './status.js';

const BACK = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"></path></svg>';

export async function renderRecorrido(root, { user }) {
  let act = await getOpenActivity();
  if (!act) { location.hash = '#/actividad'; return () => {}; }
  const routes = await loadRoutes(user.id);
  let gps = 'buscando';
  let watchId = null;
  let wakeLock = null;
  let lastFix = 0;
  let askedAt = act.askedAt || 0;

  root.innerHTML = `
    <header class="session-header">
      <a class="icon-btn" href="#/actividad" aria-label="Volver a Actividad">${BACK}</a>
      <div class="segmented compact" role="radiogroup" aria-label="Tipo de recorrido">
        ${['bici', 'trote', 'caminata'].map((k) => `<button type="button" role="radio" data-kind="${k}">${KINDS[k].label}</button>`).join('')}
      </div>
      <span class="gps-pill" id="gps"><span class="dot"></span>GPS</span>
    </header>
    <section class="section track-box" id="track" aria-label="Dibujo del recorrido"></section>
    <section class="section center">
      <span class="muted small">Tiempo</span>
      <div class="big-clock" id="clock">0:00</div>
      <div class="stats3" id="metrics"></div>
    </section>
    ${routes.length ? `<section class="section"><span class="muted small">Este recorrido es</span>
      <div class="chips-wrap">${routes.map((r) => `<button type="button" class="chip" data-route="${r.id}" aria-pressed="${act.routeId === r.id}">${esc(r.name)}</button>`).join('')}</div></section>` : ''}
    <p class="muted small section">La pantalla queda encendida mientras grabás. Si la bloqueás o cambiás de app, el celular puede dejar de medir.</p>
    <div class="clock-actions section">
      <button type="button" class="btn btn-outline" id="pause">Pausar</button>
      <button type="button" class="btn btn-primary" id="finish">Terminar</button>
    </div>`;
  document.body.classList.add('focus-mode', 'no-rest');

  const $ = (s) => root.querySelector(s);
  function drawKind() { root.querySelectorAll('[data-kind]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.kind === act.kind))); }

  function draw() {
    const ms = elapsedMs(act);
    $('#clock').textContent = formatClock(ms, 'floor');
    const { distanceM, movingSec } = measure(act.points);
    const t = movingSec || ms / 1000;
    const speed = distanceM > 50 && t > 0 ? (distanceM / 1000) / (t / 3600) : 0;
    const rate = act.kind === 'bici' ? fmtKmh(speed) : fmtPace(distanceM > 50 ? t / (distanceM / 1000) : 0);
    $('#metrics').innerHTML = [[fmtKm(distanceM), 'distancia'], [rate, act.kind === 'bici' ? 'velocidad media' : 'ritmo medio'], [fmtHms(movingSec), 'en movimiento']]
      .map(([v, l]) => `<div><strong>${v}</strong><span>${l}</span></div>`).join('');
    $('#track').innerHTML = trackSvg(act.points) || `<p class="muted center">${gps === 'sin-permiso' ? 'Sin permiso de ubicación. Activalo en los ajustes del navegador o de la app.' : 'Esperando la señal del GPS…'}</p>`;
    const pill = $('#gps');
    pill.className = `gps-pill ${gps}`;
    pill.lastChild.textContent = { buscando: 'Buscando GPS', ok: 'GPS', debil: 'GPS débil', 'sin-permiso': 'Sin GPS' }[gps];
    $('#pause').textContent = act.pausedAt ? 'Seguir' : 'Pausar';
    if (ms > ASK_AFTER_MS && Date.now() - askedAt > ASK_AFTER_MS / 2) askContinue();
  }

  function startGps() {
    if (!('geolocation' in navigator)) { gps = 'sin-permiso'; draw(); return; }
    watchId = navigator.geolocation.watchPosition(async (pos) => {
      lastFix = Date.now();
      gps = pos.coords.accuracy <= 35 ? 'ok' : 'debil';
      if (await addPoint(pos)) act = await getOpenActivity();
      draw();
    }, (err) => {
      gps = err.code === 1 ? 'sin-permiso' : 'debil';
      draw();
    }, { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 });
  }

  async function keepAwake() {
    try { if ('wakeLock' in navigator && document.visibilityState === 'visible') wakeLock = await navigator.wakeLock.request('screen'); } catch { /* sin bloqueo */ }
  }
  const onVisible = () => { if (document.visibilityState === 'visible') { keepAwake(); draw(); } };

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
    const { distanceM } = measure(act.points);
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
      if (a === 'discard') { await discardActivity(); sheet.close(); toast('Recorrido descartado.'); location.hash = '#/actividad'; return; }
      const row = await finishActivity({ title: sheet.el.querySelector('#f-title').value.trim(), note: sheet.el.querySelector('#f-note').value.trim() });
      sheet.close();
      toast(`Recorrido guardado: ${fmtKm(row.distance_m)}.`);
      location.hash = '#/actividad';
    });
  }

  root.querySelectorAll('[data-kind]').forEach((b) => b.addEventListener('click', async () => { act = await setActivityMeta({ kind: b.dataset.kind }); drawKind(); draw(); }));
  root.querySelectorAll('[data-route]').forEach((b) => b.addEventListener('click', async () => {
    const id = act.routeId === b.dataset.route ? null : b.dataset.route;
    act = await setActivityMeta({ routeId: id });
    root.querySelectorAll('[data-route]').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.route === id)));
  }));
  $('#pause').addEventListener('click', async () => { act = act.pausedAt ? await resumeActivity() : await pauseActivity(); draw(); });
  $('#finish').addEventListener('click', openFinish);

  drawKind();
  startGps();
  keepAwake();
  document.addEventListener('visibilitychange', onVisible);
  const tick = setInterval(() => { if (Date.now() - lastFix > 30000 && gps === 'ok') gps = 'debil'; draw(); }, 1000);
  draw();

  return () => {
    clearInterval(tick);
    if (watchId !== null) navigator.geolocation.clearWatch(watchId);
    document.removeEventListener('visibilitychange', onVisible);
    if (wakeLock) wakeLock.release().catch(() => {});
    document.body.classList.remove('focus-mode', 'no-rest');
  };
}
