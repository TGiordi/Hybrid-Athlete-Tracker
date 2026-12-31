// Historial de recorridos y otros entrenamientos, por mes, con edición.
import { selectButton, pickOption } from './picker.js';
import { esc, toast } from '../ui.js';
import { loadActivities, loadRoutes, fmtKm, fmtHms } from '../activity.js';
import { MONTHS } from '../data.js';
import { activityRow, editActivity } from './actividad.js';

const BACK = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"></path></svg>';
const FILTERS = [['todo', 'Todo'], ['bici', 'Bici'], ['trote', 'Correr'], ['caminata', 'Caminata'], ['deporte', 'Deportes']];
const PERIODS = [['3m', 'Últimos 3 meses'], ['mes', 'Este mes'], ['todo', 'Todo']];

export async function renderHistorial(root, { user }) {
  const list = await loadActivities(user.id);
  let filter = 'todo';
  let period = '3m';

  function draw() {
    const now = new Date();
    const from = period === 'mes' ? new Date(now.getFullYear(), now.getMonth(), 1).getTime() : period === '3m' ? Date.now() - 92 * 864e5 : 0;
    const rows = list.filter((r) => (filter === 'todo' || r.kind === filter) && new Date(r.started_at).getTime() >= from);
    const months = [];
    for (const r of rows) {
      const d = new Date(r.started_at);
      const key = `${d.getFullYear()}-${d.getMonth()}`;
      let m = months.find((x) => x.key === key);
      if (!m) { m = { key, title: `${MONTHS[d.getMonth()][0].toUpperCase()}${MONTHS[d.getMonth()].slice(1)} ${d.getFullYear()}`, items: [] }; months.push(m); }
      m.items.push(r);
    }
    root.innerHTML = `
      <header class="view-header">
        <a class="icon-btn" href="#/actividad" aria-label="Volver a Actividad">${BACK}</a>
        <h1 class="h1 grow">Historial</h1>
      </header>
      <div class="segmented scroll" role="tablist" aria-label="Tipo">${FILTERS.map(([k, l]) => `<button type="button" role="tab" data-f="${k}" aria-selected="${k === filter}">${l}</button>`).join('')}</div>
      <div class="field section"><span>Período</span>${selectButton('period', PERIODS.find(([k]) => k === period)?.[1] || '', 'Período')}</div>
      ${months.map((m) => {
        const km = m.items.reduce((s, r) => s + (Number(r.distance_m) || 0), 0);
        const secs = m.items.reduce((s, r) => s + (r.duration_seconds || 0), 0);
        return `<section class="section">
          <div class="row-between"><h2 class="h2">${m.title}</h2><span class="muted small">${m.items.length} registros${km ? `, ${fmtKm(km)}` : ''}, ${fmtHms(secs)}</span></div>
          <ul class="acts">${m.items.map((r) => activityRow(r)).join('')}</ul></section>`;
      }).join('') || '<p class="muted section">No hay registros en este período.</p>'}
      <a class="btn btn-outline btn-block section" href="#/progreso?reporte=1">Armar el reporte PDF</a>`;
    bind();
  }

  function bind() {
    root.querySelectorAll('[data-f]').forEach((b) => b.addEventListener('click', () => { filter = b.dataset.f; draw(); }));
    root.querySelector('#period').addEventListener('click', async () => {
      const v = await pickOption({ title: 'Período', options: PERIODS.map(([k, l]) => ({ value: k, label: l })), value: period });
      if (v != null && v !== period) { period = v; draw(); }
    });
    root.querySelectorAll('[data-actedit]').forEach((b) => b.addEventListener('click', async () => {
      const r = list.find((x) => x.client_id === b.dataset.actedit);
      if (!r) return;
      editActivity(user, await loadRoutes(user.id), r, () => { list.sort((x, y) => y.started_at.localeCompare(x.started_at)); draw(); }, (gone) => { list.splice(list.indexOf(gone), 1); draw(); });
    }));
  }

  draw();
}
