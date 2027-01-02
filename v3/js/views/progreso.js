// Progreso: período, resumen, evolución por ejercicio, volumen semanal, recorridos,
// historial de sesiones y reporte PDF.
import { supabase } from '../config.js';
import { esc, toast, TOOLS_BTN } from '../ui.js';
import { kvGet, kvSet } from '../store.js';
import { enqueue } from '../sync.js';
import { fmtDuration, fmtKg, setsSummary, describeChange } from '../data.js';
import { fmtKm, fmtHms } from '../activity.js';
import { periodRange, loadPeriod, byExercise, bestOf, weeklyVolume, weeklyKm, summary, lineChart, barChart, bindChartTips, firstRecordDate, fmtExTime, unitOf, topSetText } from '../stats.js';
import { selectButton, pickOption } from './picker.js';
import { buildReport } from '../report.js';
import { openSheet } from './status.js';
import { loadWeights, weightSummary } from '../weight.js';
import { loadReminderSettings } from '../reminders.js';

const TABS = [['semana', 'Semana'], ['mes', 'Mes'], ['3m', '3 meses'], ['todo', 'Todo'], ['custom', 'Elegir']];
const pad = (n) => String(n).padStart(2, '0');
const isoDay = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const longDate = (d) => d.toLocaleDateString('es-AR', { day: 'numeric', month: 'long', year: 'numeric' });

export async function renderProgreso(root, { user }) {
  const prefsKey = `progreso_${user.id}`;
  const prefs = (await kvGet(prefsKey)) || { tab: 'mes', custom: {}, saved: [] };
  let data = null;
  let exName = '';
  const showSessions = /sesiones=1/.test(location.hash);
  const autoReport = /reporte=1/.test(location.hash);
  // El calendario arranca en el primer registro: antes no hay progreso que mostrar.
  const first = await firstRecordDate(user.id);
  const today = isoDay(new Date());
  const withFirst = () => ({ ...prefs.custom, first });
  bindChartTips(root);

  async function load() {
    const range = periodRange(prefs.tab, withFirst());
    root.querySelector('.prog-body').innerHTML = '<p class="muted" aria-busy="true">Cargando…</p>';
    try {
      data = await loadPeriod(user.id, range);
      data.range = range;
      drawBody();
    } catch (err) {
      root.querySelector('.prog-body').innerHTML = `<p class="muted">${esc(err.message)}</p>`;
    }
  }

  // Tarjeta del peso: el último valor y cuánto cambió en 30 días.
  async function fillWeight() {
    try {
      const [list, st] = await Promise.all([loadWeights(user.id), loadReminderSettings(user.id)]);
      const card = root.querySelector('#weight-card');
      if (!card) return;
      const sum = weightSummary(list);
      if (!sum && !st.weight.on) return;
      const f = (n) => (Math.round(n * 10) / 10).toLocaleString('es-AR', { minimumFractionDigits: 1 });
      root.querySelector('#weight-val').textContent = sum ? `${f(sum.last.kg)} kg` : '';
      root.querySelector('#weight-meta').textContent = sum
        ? (sum.diff30 != null ? `${sum.diff30 > 0 ? '+' : sum.diff30 < 0 ? '−' : ''}${f(Math.abs(sum.diff30))} kg en 30 días` : 'Tocá para ver la evolución')
        : 'Todavía no anotaste tu peso';
    } catch { /* sin datos */ }
  }

  function drawShell() {
    const range = periodRange(prefs.tab, withFirst());
    const clamp = (v) => (first && v < first ? first : v > today ? today : v);
    root.innerHTML = `
      <section>
        <header class="view-header"><h1 class="h1 grow">Progreso</h1>${TOOLS_BTN}</header>
        <div class="segmented scroll" role="tablist" aria-label="Período">
          ${TABS.map(([k, l]) => `<button type="button" role="tab" data-tab="${k}" aria-selected="${k === prefs.tab}">${l}</button>`).join('')}
        </div>
        ${prefs.tab === 'custom' ? `
          <div class="two section"><label class="field">Desde<input class="input" type="date" id="from" value="${clamp(prefs.custom.from || isoDay(range.from))}" ${first ? `min="${first}"` : ''} max="${today}"></label>
          <label class="field">Hasta<input class="input" type="date" id="to" value="${clamp(prefs.custom.to || isoDay(range.to))}" ${first ? `min="${first}"` : ''} max="${today}"></label></div>
          ${first ? `<p class="muted small">Tu primer registro es del ${longDate(new Date(`${first}T12:00`))}.</p>` : ''}
          <button type="button" class="btn btn-ghost" id="save-period">Guardar este período con un nombre</button>` : ''}
        ${prefs.saved.length ? `<div class="chips-wrap">${prefs.saved.map((p, i) => `<button type="button" class="chip" data-saved="${i}">${esc(p.name)}</button>`).join('')}</div>` : ''}
        <p class="muted small">Del ${longDate(range.from)} al ${longDate(range.to)}</p>
      </section>
      <a class="section card pad weight-card" href="#/peso" id="weight-card"><span class="grow"><span class="ex-name">Peso</span><span class="ex-meta" id="weight-meta">Registrá tu peso y mirá cómo cambia</span></span><strong id="weight-val"></strong></a>
      <div class="prog-body"></div>`;
    root.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', async () => { prefs.tab = b.dataset.tab; await kvSet(prefsKey, prefs); drawShell(); load(); }));
    const onDate = async () => {
      let from = clamp(root.querySelector('#from').value || first || today);
      let to = clamp(root.querySelector('#to').value || today);
      if (from > to) [from, to] = [to, from];
      prefs.custom = { from, to };
      await kvSet(prefsKey, prefs);
      drawShell(); load();
    };
    root.querySelector('#from')?.addEventListener('change', onDate);
    root.querySelector('#to')?.addEventListener('change', onDate);
    root.querySelector('#save-period')?.addEventListener('click', () => {
      const sheet = openSheet(`<h2 id="sp-title">Guardar período</h2><label class="field">Nombre<input class="input" id="sp-name" placeholder="Ej.: Pretemporada 2027"></label><button type="button" class="btn btn-primary btn-block" data-ok>Guardar</button>`, { labelledBy: 'sp-title' });
      sheet.el.querySelector('[data-ok]').addEventListener('click', async () => {
        const name = sheet.el.querySelector('#sp-name').value.trim();
        if (!name) return;
        prefs.saved.push({ name, ...prefs.custom });
        await kvSet(prefsKey, prefs);
        sheet.close();
        drawShell(); load();
      });
    });
    root.querySelectorAll('[data-saved]').forEach((b) => b.addEventListener('click', async () => {
      const p = prefs.saved[Number(b.dataset.saved)];
      prefs.tab = 'custom'; prefs.custom = { from: p.from, to: p.to };
      await kvSet(prefsKey, prefs);
      drawShell(); load();
    }));
    fillWeight();
  }

  function drawBody() {
    const body = root.querySelector('.prog-body');
    const sum = summary(data);
    const exercises = byExercise(data.logs);
    if (!exName || !exercises.some((e) => e.name === exName)) exName = exercises[0]?.name || '';
    const ex = exercises.find((e) => e.name === exName);
    const dayLong = (iso) => new Date(`${iso}T12:00`).toLocaleDateString('es-AR', { weekday: 'short', day: 'numeric', month: 'long' });
    const topSet = (d) => topSetText(ex, d);
    const points = ex ? ex.days.map((d) => ({ x: d.date, y: bestOf(ex, d), tip: `${dayLong(d.date)}\nMejor serie: ${topSet(d)}\n${d.sets.length} series${d.dur ? `, ${fmtExTime(d.dur)} en el ejercicio` : ''}` })) : [];
    const durs = ex ? ex.days.map((d) => d.dur).filter(Boolean) : [];
    const timeLine = durs.length ? `Tiempo en el ejercicio: ${fmtExTime(Math.round(durs.reduce((a, b) => a + b, 0) / durs.length))} de promedio, ${fmtExTime(durs[durs.length - 1])} la última vez.` : '';
    let record = '';
    if (ex && points.length) {
      const best = ex.days.reduce((a, d) => (bestOf(ex, d) > bestOf(ex, a) ? d : a), ex.days[0]);
      const top = topSetText(ex, best);
      record = `Mejor marca del período: ${top} el ${new Date(`${best.date}T12:00`).toLocaleDateString('es-AR', { day: 'numeric', month: 'long' })}`;
    }
    const weekOf = (iso) => `Semana del ${new Date(`${iso}T12:00`).toLocaleDateString('es-AR', { day: 'numeric', month: 'long' })}`;
    const vol = weeklyVolume(data.logs).map((v) => ({ label: v.week, value: Math.round(v.kg), tip: `${weekOf(v.week)}\n${Math.round(v.kg).toLocaleString('es-AR')} kg` }));
    const km = weeklyKm(data.activities).map((r) => ({ label: r.week, bici: r.bici, trote: r.trote, caminata: r.caminata,
      tip: `${weekOf(r.week)}\n${[['Bici', r.bici], ['Correr', r.trote], ['Caminata', r.caminata]].filter(([, v]) => v).map(([l, v]) => `${l}: ${fmtKm(v * 1000)}`).join(' · ')}` }));
    const sports = data.activities.filter((a) => a.kind === 'deporte');
    const sessions = [...data.sessions].reverse();

    body.innerHTML = `
      ${data.fromCache ? '<p class="notice">Sin conexión: se muestran los datos guardados en el celular.</p>' : ''}
      <section class="section stats3" aria-label="Resumen del período">
        <div><strong>${sum.sessions}</strong><span>sesiones</span></div>
        <div><strong>${(sum.sessionSecs / 3600).toFixed(1).replace('.', ',')} h</strong><span>de gimnasio</span></div>
        <div><strong>${(sum.volume / 1000).toFixed(1).replace('.', ',')} t</strong><span>levantadas</span></div>
        <div><strong>${sum.sets}</strong><span>series</span></div>
        <div><strong>${fmtKm(sum.km * 1000)}</strong><span>en bici y a pie</span></div>
        <div><strong>${fmtHms(sum.actSecs)}</strong><span>de otras actividades</span></div>
      </section>
      <section class="section card pad">
        <h2 class="h2">Evolución por ejercicio</h2>
        ${exercises.length ? `
          <div class="field"><span>Ejercicio</span>${selectButton('ex', exName, 'Ejercicio')}</div>
          <p class="muted small">${ex && unitOf(ex) === 's' ? 'Mejor tiempo de cada sesión, en segundos' : 'Peso de la mejor serie de cada sesión, en kg'}. Tocá un punto para ver el detalle.</p>
          ${lineChart(points, { unit: ex ? unitOf(ex) : 'kg' })}
          <p class="small">${esc(record)}</p>
          ${timeLine ? `<p class="small">${esc(timeLine)}</p>` : ''}` : '<p class="muted">No hay series en este período.</p>'}
      </section>
      <section class="section card pad">
        <h2 class="h2">Volumen semanal</h2>
        <p class="muted small">Kilos totales levantados (peso × reps) por semana. Cada barra empieza el lunes.</p>
        ${vol.length ? barChart(vol, { unit: 'kg' }) : '<p class="muted">Sin datos.</p>'}
      </section>
      <section class="section card pad">
        <h2 class="h2">Kilómetros por semana</h2>
        <div class="legend"><span><i class="s0"></i>Bici</span><span><i class="s1"></i>Correr</span><span><i class="s2"></i>Caminata</span></div>
        ${km.length ? barChart(km, { unit: 'km', series: ['bici', 'trote', 'caminata'] }) : '<p class="muted">Sin recorridos en este período.</p>'}
        ${sports.length ? `<p class="small">Otros entrenamientos: ${sports.length} (${fmtHms(sports.reduce((s, a) => s + a.duration_seconds, 0))}).</p>` : ''}
      </section>
      <section class="section" id="sesiones">
        <h2 class="h2">Sesiones del período</h2>
        <ul class="acts">${sessions.map((s, i) => `
          <li class="sess-row"><button type="button" class="sess-btn" data-sess="${i}">
            <span class="grow"><span class="ex-name">${new Date(`${s.session_date}T12:00`).toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'numeric' })}</span>
            <span class="ex-meta">${esc([s.note_start, s.note_end].filter(Boolean).join(' · ') || 'Sin notas')}${s.changes?.length ? ` · ${s.changes.length} cambio${s.changes.length > 1 ? 's' : ''} del coach` : ''}</span></span>
            <strong>${fmtDuration(s.duration_seconds * 1000)}</strong></button></li>`).join('') || '<li class="muted small">Sin sesiones registradas.</li>'}</ul>
      </section>
      <div class="sticky-cta"><button type="button" class="btn btn-primary btn-block" id="pdf">Descargar reporte del período</button></div>`;

    body.querySelector('#ex')?.addEventListener('click', async () => {
      const v = await pickOption({ title: 'Ejercicio', value: exName, options: exercises.map((e) => ({ value: e.name, label: e.name, meta: `${e.days.length} ${e.days.length === 1 ? 'sesión' : 'sesiones'}` })) });
      if (v != null && v !== exName) { exName = v; drawBody(); }
    });
    body.querySelectorAll('[data-sess]').forEach((b) => b.addEventListener('click', () => editSession(sessions[Number(b.dataset.sess)])));
    body.querySelector('#pdf').addEventListener('click', makePdf);
    if (showSessions) body.querySelector('#sesiones').scrollIntoView({ block: 'start' });
  }

  function editSession(s) {
    const exercises = byExercise(data.logs.filter((l) => l.log_date === s.session_date));
    const sheet = openSheet(`
      <h2 id="es-title">Sesión del ${new Date(`${s.session_date}T12:00`).toLocaleDateString('es-AR', { day: 'numeric', month: 'long' })}</h2>
      <ul class="list small">${exercises.map((e) => `<li class="done-row"><span>${esc(e.name)}${e.days[0].dur ? `<span class="muted"> · ${fmtExTime(e.days[0].dur)}</span>` : ''}</span><span class="muted">${esc(setsSummary(e.type, e.days[0].sets))}</span></li>`).join('') || '<li class="muted">Sin series ese día.</li>'}</ul>
      ${s.changes?.length ? `<p class="small"><strong>Cambios del coach:</strong> ${s.changes.map((c) => esc(`${describeChange(c)}${c.permanente ? ' (guardado en la rutina)' : ' (solo ese día)'}`)).join('; ')}</p>` : ''}
      <label class="field">Duración (minutos)<input class="input" id="es-dur" type="number" inputmode="numeric" min="1" value="${Math.round(s.duration_seconds / 60)}"></label>
      <label class="field">Al empezar<input class="input" id="es-ns" value="${esc(s.note_start || '')}"></label>
      <label class="field">Al terminar<input class="input" id="es-ne" value="${esc(s.note_end || '')}"></label>
      <button type="button" class="btn btn-primary btn-block" data-a="save">Guardar</button>
      <button type="button" class="btn btn-ghost danger-text" data-a="del">Borrar esta sesión (las series quedan)</button>`, { labelledBy: 'es-title' });
    sheet.el.addEventListener('click', async (e) => {
      const a = e.target.closest('[data-a]')?.dataset.a;
      if (!a) return;
      if (a === 'del') {
        await enqueue({ kind: 'delete', table: 'workout_sessions', eq: { id: s.id, user_id: user.id }, label: 'Sesión' });
        data.sessions = data.sessions.filter((x) => x.id !== s.id);
      } else {
        const values = {
          duration_seconds: Math.max(60, (parseInt(sheet.el.querySelector('#es-dur').value, 10) || 1) * 60),
          note_start: sheet.el.querySelector('#es-ns').value.trim() || null,
          note_end: sheet.el.querySelector('#es-ne').value.trim() || null,
        };
        await enqueue({ kind: 'update', table: 'workout_sessions', values, eq: { id: s.id, user_id: user.id }, label: 'Sesión' });
        Object.assign(s, values);
      }
      sheet.close();
      toast(a === 'del' ? 'Sesión borrada.' : 'Sesión actualizada.');
      drawBody();
    });
  }

  // Antes de armar el PDF se elige cómo se va a ver: para imprimir (fondo blanco) o con los colores de la app.
  function askMode() {
    return new Promise((resolve) => {
      let mode = null;
      const sheet = openSheet(`
        <h2 id="mode-title">¿Cómo querés el reporte?</h2>
        <ul class="option-list" role="listbox" aria-labelledby="mode-title">
          ${[['imprimir', 'Para imprimir', 'Fondo blanco, para no gastar tinta'], ['claro', 'Modo claro', 'Con los colores de HAT, para leer en el celular'], ['oscuro', 'Modo oscuro', 'Fondo oscuro, para leer en el celular']]
            .map(([v, l, m]) => `<li><button type="button" class="option" data-mode="${v}"><span class="opt-text"><span>${l}</span><span class="opt-meta">${m}</span></span></button></li>`).join('')}
        </ul>`, { labelledBy: 'mode-title', onClose: () => resolve(mode) });
      sheet.el.addEventListener('click', (ev) => { const b = ev.target.closest('[data-mode]'); if (b) { mode = b.dataset.mode; sheet.close(); } });
    });
  }

  async function makePdf(e) {
    const btn = e?.currentTarget;
    const mode = await askMode();
    if (!mode) return;
    if (btn) { btn.disabled = true; btn.textContent = 'Armando el reporte…'; }
    try {
      const { data: prof } = await supabase.auth.getSession();
      await buildReport({ ...data, mode, email: prof?.session?.user?.email || user.email || '' });
      toast('Reporte listo.');
    } catch (err) {
      console.error(err);
      toast('No se pudo armar el reporte. Probá de nuevo.');
    }
    if (btn) { btn.disabled = false; btn.textContent = 'Descargar reporte del período'; }
  }

  drawShell();
  await load();
  if (autoReport && data) root.querySelector('#pdf')?.scrollIntoView({ block: 'center' });
}
