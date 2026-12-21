// Actividad: empezar un recorrido, anotar otros entrenamientos, trayectos y últimos registros.
import { esc, toast } from '../ui.js';
import {
  KINDS, SPORTS, INTENSITIES, loadActivities, loadRoutes, saveRoute, deleteRoute, addManualActivity,
  getOpenActivity, startActivity, averages, fmtKm, fmtKmh, fmtPace, fmtHms, estimate,
} from '../activity.js';
import { selectButton, pickOption } from './picker.js';
import { openSheet } from './status.js';

export const ICON = {
  bici: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="5.5" cy="16.5" r="3.5"></circle><circle cx="18.5" cy="16.5" r="3.5"></circle><path d="M5.5 16.5L9.5 9.5L12 16.5H5.5"></path><path d="M9.5 9.5H16.2L12 16.5"></path><path d="M16.2 9.5L18.5 16.5"></path><path d="M16.2 9.5L15.6 7H18"></path><path d="M8 8H11"></path><path d="M9.5 9.5L9.1 8"></path></svg>',
  trote: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="16" cy="4.3" r="1.75" fill="currentColor" stroke="none"></circle><path d="M14.8 7.4L11.4 12.4"></path><path d="M14.2 8.4L17 10.2L19.4 9.4"></path><path d="M14.2 8.4L11 8.6L8.7 11"></path><path d="M11.4 12.4L15 14.2L15.8 19.4"></path><path d="M11.4 12.4L9.2 16.4L5 17"></path></svg>',
  caminata: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="13" cy="4.2" r="1.9" fill="currentColor"></circle><path d="M12.5 7.5L11.5 13.5"></path><path d="M12.2 9L9.5 11L9 13.5"></path><path d="M12.2 9L14.5 11.5L16 11.5"></path><path d="M11.5 13.5L13.5 16.5L13.5 20.5"></path><path d="M11.5 13.5L10 17L8.5 20.5"></path></svg>',
  deporte: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.8"></circle><g transform="rotate(0 12 12)"><path d="M12 12C12.3 8.6 10.9 5.7 8 4"></path><path d="M11.6 3.2C14.9 4.8 16.7 7.8 16.7 11.6"></path></g><g transform="rotate(120 12 12)"><path d="M12 12C12.3 8.6 10.9 5.7 8 4"></path><path d="M11.6 3.2C14.9 4.8 16.7 7.8 16.7 11.6"></path></g><g transform="rotate(240 12 12)"><path d="M12 12C12.3 8.6 10.9 5.7 8 4"></path><path d="M11.6 3.2C14.9 4.8 16.7 7.8 16.7 11.6"></path></g></svg>',
};

const pad = (n) => String(n).padStart(2, '0');
const toLocalInput = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
export const whenText = (iso) => {
  const d = new Date(iso);
  return `${d.toLocaleDateString('es-AR', { weekday: 'short', day: 'numeric', month: 'numeric' })} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
export function activityTitle(r) {
  if (r.title) return r.title;
  return { bici: 'Bici', trote: 'Correr', caminata: 'Caminata', deporte: 'Entrenamiento' }[r.kind] || 'Actividad';
}
export function activityDetail(r) {
  if (r.kind === 'deporte') return `${fmtHms(r.duration_seconds)}${r.intensity ? `, ${r.intensity.toLowerCase()}` : ''}`;
  const t = r.moving_seconds || r.duration_seconds;
  const m = Number(r.distance_m) || 0;
  if (!m) return fmtHms(r.duration_seconds);
  return r.kind === 'bici' ? `${fmtHms(t)}, ${fmtKmh((m / 1000) / (t / 3600))}` : `${fmtHms(t)}, ${fmtPace(t / (m / 1000))}`;
}

export async function renderActividad(root, { user }) {
  const open = await getOpenActivity();
  if (open) { location.hash = '#/recorrido'; return; }
  root.innerHTML = '<p class="muted" aria-busy="true">Cargando…</p>';
  const [list, routes] = await Promise.all([loadActivities(user.id), loadRoutes(user.id)]);
  let filter = 'bici';
  let editing = null;

  function draw() {
    const avg = averages(list);
    const since = Date.now() - 30 * 864e5;
    const recent30 = list.filter((r) => new Date(r.started_at).getTime() >= since);
    const ofKind = recent30.filter((r) => r.kind === filter);
    const km = ofKind.reduce((s, r) => s + (Number(r.distance_m) || 0), 0);
    const secs = ofKind.reduce((s, r) => s + (r.duration_seconds || 0), 0);
    const stats = filter === 'deporte'
      ? [[ofKind.length, 'sesiones'], [fmtHms(secs), 'en total'], [ofKind.length ? fmtHms(secs / ofKind.length) : '—', 'promedio']]
      : [[fmtKm(km), 'recorridos'], [ofKind.length, 'salidas'], [filter === 'bici' ? fmtKmh(avg.bici?.kmh) : fmtPace(avg[filter]?.paceSecKm), filter === 'bici' ? 'velocidad media' : 'ritmo medio']];

    const routeRows = routes.map((r) => (editing === r.id ? `
      <li class="route edit">
        <label class="field">Nombre<input class="input" data-rname value="${esc(r.name)}"></label>
        <div class="two"><label class="field">Distancia en km<input class="input" data-rkm type="number" inputmode="decimal" step="0.1" min="0.1" value="${(r.distance_m / 1000).toFixed(1)}"></label>
        <div class="route-btns"><button type="button" class="btn btn-ghost danger-text" data-rdel="${r.id}">Borrar</button><button type="button" class="btn btn-primary" data-rsave="${r.id}">Listo</button></div></div>
      </li>` : `
      <li class="route">
        <div class="route-info"><span class="ex-name">${esc(r.name)}</span><span class="ex-meta">${fmtKm(r.distance_m)}</span></div>
        <div class="route-times"><span>${ICON.bici}${estimate(r.distance_m, avg.bici, 18)}</span><span>${ICON.trote}${estimate(r.distance_m, avg.trote, 10)}</span></div>
        <button type="button" class="icon-btn sm" data-redit="${r.id}" aria-label="Editar ${esc(r.name)}"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4z"></path></svg></button>
      </li>`)).join('');

    const recent = list.slice(0, 6).map((r) => `
      <li class="act-row">${ICON[r.kind] || ''}<div class="grow"><span class="ex-name">${esc(activityTitle(r))}</span><span class="ex-meta">${whenText(r.started_at)}</span></div>
        <div class="act-num"><strong>${r.kind === 'deporte' || !Number(r.distance_m) ? fmtHms(r.duration_seconds) : fmtKm(r.distance_m)}</strong><span class="ex-meta">${esc(activityDetail(r))}</span></div></li>`).join('');

    root.innerHTML = `
      <section>
        <h1 class="h1">Actividad</h1>
        <p class="muted">Recorridos con el GPS del celular y otros entrenamientos.</p>
        <div class="start-grid">
          <button type="button" class="start-btn" data-start="bici">${ICON.bici}<span>Salir en bici</span></button>
          <button type="button" class="start-btn" data-start="trote">${ICON.trote}<span>Salir a correr</span></button>
          <button type="button" class="start-btn" data-start="caminata">${ICON.caminata}<span>Salir a caminar</span></button>
          <button type="button" class="start-btn alt" id="manual">${ICON.deporte}<span>Anotar un partido u otro entrenamiento</span></button>
        </div>
      </section>
      <section class="section">
        <div class="segmented" role="tablist" aria-label="Tipo">
          ${['bici', 'trote', 'caminata', 'deporte'].map((k) => `<button type="button" role="tab" data-filter="${k}" aria-selected="${k === filter}">${KINDS[k].label}</button>`).join('')}
        </div>
        <p class="muted small">Últimos 30 días</p>
        <div class="stats3">${stats.map(([v, l]) => `<div><strong>${esc(String(v))}</strong><span>${l}</span></div>`).join('')}</div>
      </section>
      <section class="section">
        <h2 class="h2">Mis trayectos</h2>
        <p class="muted small">Tiempos estimados con tu velocidad en bici (${fmtKmh(avg.bici?.kmh || 18)}) y tu ritmo corriendo (${fmtPace(avg.trote?.paceSecKm || 360)}).${avg.bici ? '' : ' Hasta que registres recorridos se usan valores típicos.'}</p>
        <ul class="routes">${routeRows || '<li class="muted small">Guardá los recorridos que hacés seguido, por ejemplo Casa → Trabajo.</li>'}</ul>
        <button type="button" class="btn btn-outline" id="route-add">Agregar trayecto</button>
      </section>
      <section class="section">
        <h2 class="h2">Últimos registros</h2>
        <ul class="acts">${recent || '<li class="muted small">Todavía no registraste nada.</li>'}</ul>
        <a class="btn btn-ghost" href="#/historial">Ver el historial completo</a>
      </section>`;
    bind();
  }

  function bind() {
    root.querySelectorAll('[data-start]').forEach((b) => b.addEventListener('click', () => chooseStart(b.dataset.start)));
    root.querySelector('#manual').addEventListener('click', () => openManual(user, routes, (row) => { list.unshift(row); draw(); }));
    root.querySelectorAll('[data-filter]').forEach((b) => b.addEventListener('click', () => { filter = b.dataset.filter; draw(); }));
    root.querySelector('#route-add').addEventListener('click', async () => {
      const r = await saveRoute(user.id, { name: 'Nuevo trayecto', km: 5, kind: 'bici' });
      routes.push(r);
      editing = r.id;
      draw();
      root.querySelector('[data-rname]')?.select();
    });
    root.querySelectorAll('[data-redit]').forEach((b) => b.addEventListener('click', () => { editing = b.dataset.redit; draw(); }));
    root.querySelectorAll('[data-rsave]').forEach((b) => b.addEventListener('click', async () => {
      const name = root.querySelector('[data-rname]').value.trim() || 'Trayecto';
      const km = Math.max(0.1, parseFloat(String(root.querySelector('[data-rkm]').value).replace(',', '.')) || 0.1);
      const saved = await saveRoute(user.id, { id: b.dataset.rsave, name, km });
      const i = routes.findIndex((r) => r.id === saved.id);
      routes[i] = saved;
      editing = null;
      draw();
    }));
    root.querySelectorAll('[data-rdel]').forEach((b) => b.addEventListener('click', async () => {
      await deleteRoute(user.id, b.dataset.rdel);
      routes.splice(routes.findIndex((r) => r.id === b.dataset.rdel), 1);
      editing = null;
      draw();
    }));
  }

  async function chooseStart(kind) {
    await startActivity({ userId: user.id, kind });
    location.hash = '#/recorrido';
  }

  draw();
}

// Hoja para anotar a mano: un partido, otro deporte o un trayecto hecho sin GPS.
export function openManual(user, routes, onSaved, onDate = null) {
  let kind = 'deporte';
  let sport = SPORTS[0];
  let intensity = 'Media';
  const now = new Date();
  const today = new Date();
  let startDefault = new Date(now.getTime() - 3600e3);
  if (onDate && new Date(onDate).toDateString() !== today.toDateString()) { startDefault = new Date(onDate); startDefault.setHours(19, 0, 0, 0); }
  const sheet = openSheet(`
    <h2 id="man-title">Anotar entrenamiento</h2>
    <div class="segmented" role="radiogroup" aria-label="Tipo">
      ${['deporte', 'bici', 'trote', 'caminata'].map((k) => `<button type="button" role="radio" data-mkind="${k}" aria-checked="${k === kind}">${KINDS[k].label}</button>`).join('')}
    </div>
    <div class="man-sport">
      <div class="chips-wrap" role="radiogroup" aria-label="Deporte">${SPORTS.map((s) => `<button type="button" role="radio" class="chip" data-sport="${esc(s)}" aria-checked="${s === sport}">${esc(s)}</button>`).join('')}</div>
      <label class="field">Nombre (opcional)<input class="input" id="m-title" placeholder="Ej.: Copa Roberto Micheli, fecha 2"></label>
    </div>
    <div class="man-route" hidden>
      <div class="field"><span>Trayecto</span>
        ${selectButton('m-route', 'Sin trayecto guardado', 'Trayecto')}</div>
      <label class="field">Distancia en km<input class="input" id="m-km" type="number" inputmode="decimal" step="0.1" min="0"></label>
    </div>
    <div class="two date-dur">
      <label class="field">Cuándo empezó<input class="input" id="m-start" type="datetime-local" value="${toLocalInput(startDefault)}"></label>
      <label class="field">Duración (min)<input class="input" id="m-dur" type="number" inputmode="numeric" min="1" value="60"></label>
    </div>
    <div class="man-sport"><span class="muted small">Intensidad</span>
      <div class="segmented" role="radiogroup" aria-label="Intensidad">${INTENSITIES.map((i) => `<button type="button" role="radio" data-int="${i}" aria-checked="${i === intensity}">${i}</button>`).join('')}</div></div>
    <label class="field">Comentario (opcional)<input class="input" id="m-note" placeholder="Ej.: jugué de central, terminé con molestia en la rodilla"></label>
    <button type="button" class="btn btn-primary btn-block" data-save>Guardar</button>
    <button type="button" class="btn btn-ghost" data-close>Cancelar</button>`, { labelledBy: 'man-title' });
  const el = sheet.el;
  const $ = (s) => el.querySelector(s);
  const sync = () => {
    el.querySelectorAll('.man-sport').forEach((x) => { x.hidden = kind !== 'deporte'; });
    $('.man-route').hidden = kind === 'deporte';
    el.querySelectorAll('[data-mkind]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.mkind === kind)));
  };
  el.querySelectorAll('[data-mkind]').forEach((b) => b.addEventListener('click', () => { kind = b.dataset.mkind; sync(); }));
  el.querySelectorAll('[data-sport]').forEach((b) => b.addEventListener('click', () => {
    sport = b.dataset.sport;
    el.querySelectorAll('[data-sport]').forEach((x) => x.setAttribute('aria-checked', String(x.dataset.sport === sport)));
  }));
  el.querySelectorAll('[data-int]').forEach((b) => b.addEventListener('click', () => {
    intensity = b.dataset.int;
    el.querySelectorAll('[data-int]').forEach((x) => x.setAttribute('aria-checked', String(x.dataset.int === intensity)));
  }));
  let routeId = '';
  $('#m-route').addEventListener('click', async () => {
    const v = await pickOption({ title: 'Trayecto', value: routeId, options: [{ value: '', label: 'Sin trayecto guardado' }, ...routes.map((r) => ({ value: r.id, label: r.name, meta: fmtKm(r.distance_m) }))] });
    if (v == null) return;
    routeId = v;
    const r = routes.find((x) => x.id === v);
    $('#m-route').querySelector('span').textContent = r ? `${r.name} (${fmtKm(r.distance_m)})` : 'Sin trayecto guardado';
    if (r) $('#m-km').value = (r.distance_m / 1000).toFixed(1);
  });
  $('[data-close]').addEventListener('click', sheet.close);
  $('[data-save]').addEventListener('click', async () => {
    const dur = parseInt($('#m-dur').value, 10);
    if (!dur || dur < 1) { toast('Poné cuántos minutos duró.'); return; }
    const start = new Date($('#m-start').value);
    if (Number.isNaN(start.getTime())) { toast('Revisá la fecha y hora.'); return; }
    const custom = $('#m-title').value.trim();
    const row = await addManualActivity({
      userId: user.id, kind,
      title: kind === 'deporte' ? (custom ? `${sport}: ${custom}` : sport) : (routes.find((r) => r.id === routeId)?.name || ''),
      startedAt: start, durationMin: dur,
      distanceKm: kind === 'deporte' ? null : parseFloat(String($('#m-km').value).replace(',', '.')) || null,
      routeId: kind === 'deporte' ? null : (routeId || null),
      intensity: kind === 'deporte' ? intensity : null,
      note: $('#m-note').value.trim(),
    });
    sheet.close();
    toast('Guardado.');
    if (onSaved) onSaved(row);
  });
  sync();
}
