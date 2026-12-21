// Historial de recorridos y otros entrenamientos, por mes, con edición.
import { selectButton, pickOption } from './picker.js';
import { esc, toast } from '../ui.js';
import { loadActivities, updateActivity, deleteActivity, fmtKm, fmtKmh, fmtPace, fmtHms } from '../activity.js';
import { MONTHS } from '../data.js';
import { ICON, activityTitle, activityDetail, whenText } from './actividad.js';

const BACK = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"></path></svg>';
const FILTERS = [['todo', 'Todo'], ['bici', 'Bici'], ['trote', 'Correr'], ['caminata', 'Caminata'], ['deporte', 'Deportes']];
const PERIODS = [['3m', 'Últimos 3 meses'], ['mes', 'Este mes'], ['todo', 'Todo']];

export async function renderHistorial(root, { user }) {
  const list = await loadActivities(user.id);
  let filter = 'todo';
  let period = '3m';
  let editing = null;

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
          <ul class="acts">${m.items.map((r) => (editing === r.client_id ? editRow(r) : viewRow(r))).join('')}</ul></section>`;
      }).join('') || '<p class="muted section">No hay registros en este período.</p>'}
      <a class="btn btn-outline btn-block section" href="#/progreso?reporte=1">Armar el reporte PDF</a>`;
    bind();
  }

  const viewRow = (r) => `
    <li class="act-row">${ICON[r.kind] || ''}<div class="grow"><span class="ex-name">${esc(activityTitle(r))}</span><span class="ex-meta">${whenText(r.started_at)}${r.note ? ` · ${esc(r.note)}` : ''}</span></div>
      <div class="act-num"><strong>${r.kind === 'deporte' || !Number(r.distance_m) ? fmtHms(r.duration_seconds) : fmtKm(r.distance_m)}</strong><span class="ex-meta">${esc(activityDetail(r))}</span></div>
      <button type="button" class="icon-btn sm" data-edit="${r.client_id}" aria-label="Editar ${esc(activityTitle(r))}"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4z"></path></svg></button></li>`;

  function editRow(r) {
    const t = r.moving_seconds || r.duration_seconds;
    return `<li class="act-edit">
      <label class="field">Nombre<input class="input" id="e-title" value="${esc(activityTitle(r))}"></label>
      ${r.kind === 'deporte'
        ? `<label class="field">Duración (min)<input class="input" id="e-dur" type="number" inputmode="numeric" min="1" value="${Math.round(r.duration_seconds / 60)}"></label>`
        : `<label class="field">Distancia en km<input class="input" id="e-km" type="number" inputmode="decimal" step="0.1" min="0" value="${((Number(r.distance_m) || 0) / 1000).toFixed(1)}"></label>
           <p class="muted small" id="e-speed">Tiempo ${fmtHms(t)}.</p>`}
      <label class="field">Comentario<input class="input" id="e-note" value="${esc(r.note || '')}"></label>
      <div class="row-between"><button type="button" class="btn btn-ghost danger-text" data-del="${r.client_id}">Borrar</button><button type="button" class="btn btn-primary" data-save="${r.client_id}">Guardar</button></div>
    </li>`;
  }

  function bind() {
    root.querySelectorAll('[data-f]').forEach((b) => b.addEventListener('click', () => { filter = b.dataset.f; draw(); }));
    root.querySelector('#period').addEventListener('click', async () => {
      const v = await pickOption({ title: 'Período', options: PERIODS.map(([k, l]) => ({ value: k, label: l })), value: period });
      if (v != null && v !== period) { period = v; draw(); }
    });
    root.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => { editing = b.dataset.edit; draw(); }));
    const km = root.querySelector('#e-km');
    if (km) km.addEventListener('input', () => {
      const r = list.find((x) => x.client_id === editing);
      const t = r.moving_seconds || r.duration_seconds;
      const v = parseFloat(String(km.value).replace(',', '.')) || 0;
      root.querySelector('#e-speed').textContent = `Tiempo ${fmtHms(t)}. Con esta distancia: ${r.kind === 'bici' ? fmtKmh(v / (t / 3600)) : fmtPace(v ? t / v : 0)}.`;
    });
    root.querySelectorAll('[data-save]').forEach((b) => b.addEventListener('click', async () => {
      const r = list.find((x) => x.client_id === b.dataset.save);
      const values = { title: root.querySelector('#e-title').value.trim() || null, note: root.querySelector('#e-note').value.trim() || null };
      if (root.querySelector('#e-km')) values.distance_m = Math.round((parseFloat(String(root.querySelector('#e-km').value).replace(',', '.')) || 0) * 1000);
      if (root.querySelector('#e-dur')) {
        values.duration_seconds = Math.max(60, (parseInt(root.querySelector('#e-dur').value, 10) || 1) * 60);
        values.ended_at = new Date(new Date(r.started_at).getTime() + values.duration_seconds * 1000).toISOString();
      }
      await updateActivity(user.id, r, values);
      Object.assign(r, values);
      editing = null;
      toast('Guardado.');
      draw();
    }));
    root.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
      const i = list.findIndex((x) => x.client_id === b.dataset.del);
      await deleteActivity(user.id, list[i]);
      list.splice(i, 1);
      editing = null;
      toast('Borrado.');
      draw();
    }));
  }

  draw();
}
