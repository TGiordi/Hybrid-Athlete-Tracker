// Fin de sesión: resumen, hora de fin editable, cómo te fue y comentario.
import { esc, toast } from '../ui.js';
import { getActiveSession, finishSession, AUTO_CLOSE_MS } from '../session.js';
import { loadHistory, DAY_KEYS, DAY_NAMES, MONTHS, fmtKg, fmtDuration } from '../data.js';
import { playSound } from '../sound.js';

const FEELS = ['Muy bien', 'Bien', 'Regular', 'Mal'];
const pad = (n) => String(n).padStart(2, '0');

export async function renderFin(root, { user }) {
  const session = await getActiveSession();
  if (!session) {
    root.innerHTML = `<div class="card pad"><h2 class="h2">No hay una sesión para terminar</h2><a class="btn btn-primary" href="#/hoy">Ir a Hoy</a></div>`;
    return () => {};
  }
  document.body.classList.add('focus-mode');
  const history = await loadHistory(user.id, Object.keys(session.exercises));
  const start = new Date(session.startedAt);
  let endMs = Math.min(Date.now(), session.startedAt + AUTO_CLOSE_MS);
  let feel = 1;

  // Resumen
  const done = session.plan.filter((p) => session.exercises[p.name]?.sets.length)
    .concat(Object.keys(session.exercises).filter((n) => !session.plan.some((p) => p.name === n)).map((n) => ({ name: n, type: session.exercises[n].type })));
  let totalSets = 0;
  let volume = 0;
  const records = [];
  // Tiempo en cada ejercicio: desde que lo empezaste hasta la última serie.
  const exTime = (name) => {
    const st = session.exStart?.[name];
    const end = session.exercises[name]?.savedAt;
    if (!st || !end || end <= st) return '';
    const m = Math.round((end - st) / 60000);
    return m >= 1 ? `, ${m} min` : `, ${Math.round((end - st) / 1000)} s`;
  };
  const rows = done.map((p) => {
    const { type, sets } = session.exercises[p.name];
    totalSets += sets.length;
    if (type === 'tiempo') {
      const best = Math.max(...sets.map((s) => s.seconds));
      if (history[p.name]?.date && best > (history[p.name].bestSeconds || 0)) records.push(`${p.name} ${best} s`);
      return { name: p.name, detail: `${sets.length} ${sets.length === 1 ? 'serie' : 'series'}, ${sets.map((s) => s.seconds).join('-')} s${exTime(p.name)}` };
    }
    volume += sets.reduce((acc, s) => acc + s.weight * s.reps, 0);
    const top = sets.reduce((a, s) => (s.weight > a.weight || (s.weight === a.weight && s.reps > a.reps) ? s : a), sets[0]);
    if (history[p.name]?.date && top.weight > (history[p.name].bestWeight || 0)) records.push(`${p.name} ${fmtKg(top.weight)} kg × ${top.reps}`);
    const kgs = [...new Set(sets.map((s) => s.weight))];
    return { name: p.name, detail: `${sets.length} ${sets.length === 1 ? 'serie' : 'series'}, ${kgs.length > 1 ? `hasta ${fmtKg(Math.max(...kgs))}` : fmtKg(kgs[0])} kg${exTime(p.name)}` };
  });
  const dayIdx = DAY_KEYS.indexOf(session.day);
  const dayLabel = `${DAY_NAMES[(start.getDay() + 6) % 7]} ${start.getDate()} de ${MONTHS[start.getMonth()]}${session.title ? `, ${session.title}` : (dayIdx >= 0 ? '' : '')}`;
  const end = new Date(endMs);

  root.innerHTML = `
    <section>
      <p class="muted">${esc(dayLabel)}</p>
      <h1 class="h1">Sesión terminada</h1>
    </section>
    <section class="section summary" aria-label="Resumen">
      <div><strong id="dur"></strong><span>duración</span></div>
      <div><strong>${totalSets}</strong><span>series</span></div>
      <div><strong>${Math.round(volume).toLocaleString('es-AR')} kg</strong><span>levantados</span></div>
      <div><strong>${records.length ? `${records.length} ${records.length === 1 ? 'récord' : 'récords'}` : done.length}</strong><span>${records.length ? esc(records[0]) : 'ejercicios'}</span></div>
    </section>
    <section class="section card pad">
      <div class="row-between"><span>Terminó a las</span>
        <label class="time-field"><span class="sr-only">Hora de fin</span><input class="input" type="time" id="end" value="${pad(end.getHours())}:${pad(end.getMinutes())}"></label></div>
      <p class="muted small">Si te olvidaste de terminarla a tiempo, corregí la hora y la duración se recalcula.</p>
    </section>
    <section class="section">
      <h2 class="h2">¿Cómo te fue?</h2>
      <div class="moods" role="radiogroup" aria-label="Cómo te fue">
        ${FEELS.map((f, i) => `<button type="button" role="radio" class="chip" data-feel="${i}" aria-checked="${i === feel}">${f}</button>`).join('')}
      </div>
      ${session.mood || session.noteStart ? `<p class="note-start"><span class="muted">Al empezar:</span> ${esc([session.mood, session.noteStart].filter(Boolean).join('. '))}</p>` : ''}
      <label class="field">Comentario de la sesión (opcional)
        <textarea class="input textarea" rows="3" id="note" placeholder="Ej.: me sentí mejor de lo que esperaba, el press salió fácil"></textarea>
      </label>
    </section>
    <section class="section">
      <h2 class="h2">Ejercicios</h2>
      ${rows.length ? `<ul class="list">${rows.map((r) => `<li class="done-row"><span>${esc(r.name)}</span><span class="muted">${esc(r.detail)}</span></li>`).join('')}</ul>` : '<p class="muted">No guardaste series en esta sesión.</p>'}
    </section>
    <div class="sticky-cta">
      <button type="button" class="btn btn-primary btn-block" id="save">Guardar sesión</button>
      <a class="btn btn-ghost" href="#/sesion">Volver a la sesión</a>
      <p class="muted small center">Se guarda primero en el celular, aunque no haya señal.</p>
    </div>`;

  const $ = (s) => root.querySelector(s);
  const showDur = () => { $('#dur').textContent = fmtDuration(endMs - session.startedAt); };
  showDur();
  $('#end').addEventListener('change', (e) => {
    const m = /^(\d{2}):(\d{2})$/.exec(e.target.value);
    if (!m) return;
    const d = new Date(session.startedAt);
    d.setHours(Number(m[1]), Number(m[2]), 0, 0);
    if (d.getTime() < session.startedAt) d.setDate(d.getDate() + 1); // terminó pasada la medianoche
    endMs = Math.min(d.getTime(), Date.now(), session.startedAt + AUTO_CLOSE_MS);
    showDur();
  });
  root.querySelectorAll('[data-feel]').forEach((b) => b.addEventListener('click', () => {
    feel = Number(b.dataset.feel);
    root.querySelectorAll('[data-feel]').forEach((x) => x.setAttribute('aria-checked', String(Number(x.dataset.feel) === feel)));
  }));
  $('#save').addEventListener('click', async (e) => {
    e.currentTarget.disabled = true;
    try {
      const note = $('#note').value.trim();
      await finishSession({ endedAt: endMs, noteEnd: [FEELS[feel], note].filter(Boolean).join('. ') });
      playSound(records.length ? 'record' : 'saved');
      toast(`Sesión guardada: ${fmtDuration(endMs - session.startedAt)}.`);
      location.hash = '#/hoy';
    } catch (err) {
      e.currentTarget.disabled = false;
      toast(err.message || 'No se pudo guardar la sesión.');
    }
  });

  return () => document.body.classList.remove('focus-mode');
}
