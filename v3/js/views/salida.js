// Detalle de un recorrido o entrenamiento anotado: mapa, números, editar y compartir.
import { esc } from '../ui.js';
import { loadActivities, loadRoutes, fmtKm, fmtKmh, fmtPace, fmtHms } from '../activity.js';
import { activityTitle, editActivity, ICON } from './actividad.js';
import { routeMap, maxSpeedKmh } from '../map.js';

const BACK = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"></path></svg>';
const SHARE = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V3M7 8l5-5 5 5"></path><path d="M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"></path></svg>';

export const idFromHash = () => decodeURIComponent((location.hash.match(/[?&]id=([^&]+)/) || [])[1] || '');

export function longWhen(iso) {
  const d = new Date(iso);
  const day = d.toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long' });
  return `${day.charAt(0).toUpperCase()}${day.slice(1)}, ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

// Números de un recorrido, listos para mostrar (también los usa la imagen para compartir).
export function rideNumbers(r) {
  const m = Number(r.distance_m) || 0;
  const t = r.moving_seconds || r.duration_seconds || 0;
  const track = Array.isArray(r.track) ? r.track : [];
  const out = [];
  if (m) out.push({ key: 'distancia', label: 'Distancia', value: fmtKm(m) });
  if (r.kind === 'deporte') out.push({ key: 'tiempo', label: 'Duración', value: fmtHms(r.duration_seconds) });
  else out.push({ key: 'tiempo', label: 'En movimiento', value: fmtHms(t) });
  if (r.kind !== 'deporte' && r.duration_seconds && Math.abs(r.duration_seconds - t) > 60) out.push({ key: 'total', label: 'Tiempo total', value: fmtHms(r.duration_seconds) });
  if (m && t) {
    if (r.kind === 'bici') out.push({ key: 'velocidad', label: 'Velocidad media', value: fmtKmh((m / 1000) / (t / 3600)) });
    else out.push({ key: 'ritmo', label: 'Ritmo medio', value: fmtPace(t / (m / 1000)) });
  }
  const top = maxSpeedKmh(track);
  if (top && r.kind === 'bici') out.push({ key: 'maxima', label: 'Velocidad máxima', value: fmtKmh(top) });
  if (r.kind === 'deporte' && r.intensity) out.push({ key: 'intensidad', label: 'Intensidad', value: r.intensity });
  return out;
}

export async function renderSalida(root, { user }) {
  const id = idFromHash();
  const [list, routes] = await Promise.all([loadActivities(user.id), loadRoutes(user.id)]);
  let row = list.find((r) => r.client_id === id);
  if (!row) {
    root.innerHTML = `<header class="view-header"><a class="icon-btn" href="#/actividad" aria-label="Volver">${BACK}</a><h1 class="h1 grow">Registro</h1></header>
      <p class="muted section">No encontramos este registro. Puede que lo hayas borrado.</p>`;
    return () => {};
  }
  let map = null;

  function draw() {
    if (map) { map.destroy(); map = null; }
    const track = Array.isArray(row.track) && row.track.length > 1 ? row.track : null;
    const nums = rideNumbers(row);
    const shareable = row.kind !== 'deporte';
    root.innerHTML = `
      <header class="view-header">
        <a class="icon-btn" href="#/actividad" aria-label="Volver a Actividad">${BACK}</a>
        <div class="grow title-block"><h1 class="h2">${esc(activityTitle(row))}</h1><span class="muted small">${esc(longWhen(row.started_at))}</span></div>
        <span class="kind-badge" aria-hidden="true">${ICON[row.kind] || ''}</span>
      </header>
      ${track ? '<section class="section ride-map" aria-label="Mapa del recorrido"><div class="track-map" id="ride-map"></div></section>'
        : row.kind !== 'deporte' ? '<p class="muted small section">Este registro se cargó a mano, sin el GPS: no tiene mapa.</p>' : ''}
      <section class="section ride-stats">${nums.map((n) => `<div><span>${esc(n.label)}</span><strong>${esc(n.value)}</strong></div>`).join('')}</section>
      ${row.note ? `<p class="section ride-note">${esc(row.note)}</p>` : ''}
      <section class="section stack">
        ${shareable ? `<a class="btn btn-primary btn-block" href="#/compartir?id=${encodeURIComponent(row.client_id)}">${SHARE}Compartir en Instagram</a>` : ''}
        <button type="button" class="btn btn-outline btn-block" id="edit">Editar</button>
      </section>`;
    root.querySelector('#edit').addEventListener('click', () => editActivity(user, routes, row, (saved) => { row = { ...row, ...(saved || {}) }; reload(); }, () => { location.hash = '#/actividad'; }));
    if (track) routeMap(root.querySelector('#ride-map'), track, { interactive: true }).then((m) => { map = m; }).catch(() => {});
  }

  async function reload() {
    const fresh = await loadActivities(user.id);
    row = fresh.find((r) => r.client_id === id) || row;
    draw();
  }

  draw();
  return () => { if (map) map.destroy(); };
}
