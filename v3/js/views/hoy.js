// Hoy: días de la semana, entrada en calor, ejercicios (con orden propio) y empezar sesión.
import { esc, toast } from '../ui.js';
import { resolved, toggleTheme } from '../theme.js';
import {
  DAY_KEYS, DAY_NAMES, DAY_SHORT, MONTHS, dayIndex, loadRoutine, getDayOrder, setDayOrder, applyOrder,
  getWarmupDone, setWarmupDone, fmtRest, groupMembers, getTempChanges, setTempChanges, applyChanges, describeChange,
} from '../data.js';
import { loadActivities, loadRoutes } from '../activity.js';
import { openManual, editActivity, activityRow } from './actividad.js';
import { openAdjust } from './coach.js';
import { getActiveSession, startSession, localDate } from '../session.js';
import { openSheet } from './status.js';
import { openGuide } from './guia.js';

const HELP = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"></circle><path d="M9.6 9.3a2.5 2.5 0 1 1 3.4 2.3c-.7.3-1 .8-1 1.5v.4M12 16.8v.2"></path></svg>';
// Nombre del ejercicio de la entrada en calor, sin la dosis: "Puente de glúteo, 15" → "Puente de glúteo".
const warmName = (label) => String(label).split(/,\s|\s[×x]\s?\d|\s\d+\s?[×x]\s?\d/)[0].trim() || String(label);

const ICO = {
  timer: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="13.5" r="7.5"></circle><path d="M12 13.5V9.5M10 2.5h4M18.5 6l1.5-1.5"></path></svg>',
  moon: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"></path></svg>',
  sun: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"></circle><path d="M12 2.5v2M12 19.5v2M4.6 4.6L6 6M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4L6 18M18 6l1.4-1.4"></path></svg>',
  up: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 15l6-6 6 6"></path></svg>',
  down: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"></path></svg>',
  help: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"></circle><path d="M9.6 9.3a2.5 2.5 0 1 1 3.4 2.3c-.7.3-1 .8-1 1.5v.4M12 16.8v.2"></path></svg>',
  check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"></path></svg>',
};

const MOODS = ['Con energía', 'Normal', 'Cansado', 'Con molestias'];

let selectedDay = null; // índice 0-6, se mantiene mientras la app está abierta

// Minutos aproximados: unos 40 s por serie más el descanso.
function estimateMin(list) {
  const secs = list.reduce((acc, ex) => acc + ex.sets * ((ex.type === 'tiempo' ? ex.targetSec : 40) + ex.restSec), 0);
  return Math.max(5, Math.round(secs / 60 / 5) * 5);
}

export async function renderHoy(root, { user }) {
  const today = new Date();
  const todayIdx = dayIndex(today);
  if (selectedDay === null) selectedDay = todayIdx;
  const monday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - todayIdx);

  root.innerHTML = '<p class="muted" aria-busy="true">Cargando tu rutina…</p>';
  let routine;
  try {
    routine = await loadRoutine(user.id);
  } catch {
    root.innerHTML = `<div class="card pad"><h2 class="h2">No se pudo cargar la rutina</h2>
      <p class="muted">Revisá la conexión. Cuando la rutina se carga una vez, queda guardada en el celular para usarla sin señal.</p>
      <button type="button" class="btn btn-outline" id="retry">Probar de nuevo</button></div>`;
    root.querySelector('#retry').addEventListener('click', () => renderHoy(root, { user }));
    return;
  }

  const active = await getActiveSession();
  let ordering = false;
  let acts = [];
  let alive = true;
  loadActivities(user.id).then((l) => { acts = l; if (alive) draw(); }).catch(() => {});

  async function draw() {
    if (!alive) return;
    const dayKey = DAY_KEYS[selectedDay];
    const date = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + selectedDay);
    const isToday = selectedDay === todayIdx;
    const info = routine.days[dayKey] || { title: '', warmup: [] };
    const ordered = applyOrder(routine.byDay[dayKey] || [], await getDayOrder(user.id, dayKey));
    const temp = (await getTempChanges(user.id, localDate(date.getTime()), dayKey)) || [];
    const list = temp.length ? applyChanges(ordered, temp) : ordered;
    const dayActs = acts.filter((a) => localDate(new Date(a.started_at).getTime()) === localDate(date.getTime()));
    const warmDone = (await getWarmupDone(user.id, localDate(date.getTime()), dayKey)) || [];
    const title = info.title || (list.length ? `Rutina del ${DAY_NAMES[selectedDay].toLowerCase()}` : 'Día libre');
    const dark = resolved() === 'oscuro';

    const days = DAY_KEYS.map((k, i) => {
      const d = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i);
      const has = (routine.byDay[k] || []).length > 0;
      const label = `${DAY_NAMES[i]} ${d.getDate()}, ${has ? (routine.days[k]?.title || `${routine.byDay[k].length} ejercicios`) : 'sin rutina'}${i === todayIdx ? ', hoy' : ''}`;
      return `<button type="button" class="day${i === todayIdx ? ' is-today' : ''}" data-day="${i}" aria-pressed="${i === selectedDay}" aria-label="${esc(label)}">
        <span class="day-short">${DAY_SHORT[i]}</span><span class="day-num">${d.getDate()}</span><span class="day-dot${has ? ' on' : ''}"></span></button>`;
    }).join('');

    const warm = info.warmup.length
      ? info.warmup.map((w, i) => {
        const done = !!warmDone[i];
        const label = typeof w === 'string' ? w : w.label;
        return `<div class="warm-row"><button type="button" class="warm-item" data-warm="${i}" aria-pressed="${done}"><span class="tick">${ICO.check}</span><span>${esc(label)}</span></button>
          <button type="button" class="icon-btn sm warm-help" data-warmhelp="${i}" aria-label="Cómo se hace: ${esc(warmName(label))}">${HELP}</button></div>`;
      }).join('')
      : `<p class="muted small">Todavía no armaste la entrada en calor de este día.</p><a class="link small" href="#/rutina?dia=${dayKey}">Armarla ahora</a>`;

    const exercises = list.map((ex, i) => {
      const members = groupMembers(list, ex);
      const first = ex.group && members[0] === ex;
      const last = members[members.length - 1];
      const head = first ? `<li class="group-head">${members.length === 2 ? 'Superserie' : `Circuito de ${members.length}`}, descanso al final ${fmtRest(last.restSec)}</li>` : '';
      return `${head}
      <li class="ex-row${ex.group ? ' in-group' : ''}">
        <span class="ex-n">${i + 1}</span>
        <div class="ex-info"><span class="ex-name">${esc(ex.name)}</span>
          <span class="ex-meta">${ex.sets} × ${esc(ex.type === 'tiempo' ? `${ex.targetSec} s` : ex.scheme.replace(/\s*reps?$/i, ''))}${ex.group && ex !== last ? ', sin descanso' : `, descanso ${fmtRest(ex.restSec)}`}</span></div>
        ${ordering
          ? `<div class="ex-move"><button type="button" class="icon-btn sm" data-move="${i}" data-dir="-1" aria-label="Subir ${esc(ex.name)}" ${i === 0 ? 'disabled' : ''}>${ICO.up}</button>
             <button type="button" class="icon-btn sm" data-move="${i}" data-dir="1" aria-label="Bajar ${esc(ex.name)}" ${i === list.length - 1 ? 'disabled' : ''}>${ICO.down}</button></div>`
          : `<button type="button" class="icon-btn sm help" data-guide="${i}" aria-label="Cómo se hace ${esc(ex.name)}">${ICO.help}</button>`}
      </li>`;
    }).join('');

    const activeCard = active ? `
      <section class="card pad live" role="status">
        <h2 class="h2">Tenés una sesión en curso</h2>
        <p class="muted">Empezaste a las ${new Date(active.startedAt).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false })}${active.title ? `, ${esc(active.title)}` : ''}.</p>
        <a class="btn btn-primary btn-block" href="#/sesion">Seguir con la sesión</a>
      </section>` : '';

    root.innerHTML = `
      <header class="view-header">
        <span class="brand-name">HAT</span>
        <div class="header-actions">
          <a class="link-btn" href="#/cronometro">${ICO.timer}Cronómetro</a>
          <button type="button" class="icon-btn round" id="theme" aria-label="${dark ? 'Pasar a modo claro' : 'Pasar a modo oscuro'}">${dark ? ICO.sun : ICO.moon}</button>
        </div>
      </header>
      ${activeCard}
      <nav class="week section" aria-label="Días de la semana">${days}</nav>
      <section class="section">
        <p class="muted">${DAY_NAMES[selectedDay]} ${date.getDate()} de ${MONTHS[date.getMonth()]}${isToday ? ', hoy' : ''}${routine.fromCache ? ' · sin conexión, rutina guardada en el celular' : ''}</p>
        <div class="title-row"><h1 class="h1">${esc(title)}</h1><a class="link" href="#/rutina?dia=${dayKey}">Editar rutina</a></div>
      </section>
      ${temp.length ? `<section class="section card pad temp-card" role="note">
        <h2 class="h3">Cambios del coach solo para hoy</h2>
        <ul class="list small">${temp.map((c) => `<li>${esc(describeChange(c))}</li>`).join('')}</ul>
        <button type="button" class="btn btn-ghost" id="undo-temp">Deshacer los cambios de hoy</button>
      </section>` : ''}
      ${list.length ? `
      <section class="section card pad warm">
        <div class="row-between"><h2 class="h2">Entrada en calor</h2>${info.warmup.length ? `<span class="muted small">${warmDone.filter(Boolean).length} de ${info.warmup.length} hechos</span>` : ''}</div>
        ${warm}
      </section>
      <section class="section">
        <div class="row-between">
          <div><h2 class="h2">Ejercicios</h2><span class="muted small">${list.length} ejercicios, unos ${estimateMin(list)} min</span></div>
          <button type="button" class="btn btn-pill${ordering ? ' btn-primary' : ''}" id="order" aria-pressed="${ordering}">${ordering ? 'Listo' : 'Ordenar'}</button>
        </div>
        ${ordering ? '<p class="muted small">Cambiá el orden de hoy si una máquina está ocupada. Tu rutina no cambia.</p>' : ''}
        <ol class="ex-list">${exercises}</ol>
      </section>
      <div class="sticky-cta">
        <button type="button" class="btn btn-primary btn-block" id="start" ${active ? 'disabled' : ''}>${active ? 'Ya hay una sesión en curso' : 'Empezar sesión'}</button>
      </div>` : `
      ${info.warmup.length ? `<section class="section card pad warm">
        <div class="row-between"><h2 class="h2">Qué toca</h2><span class="muted small">${warmDone.filter(Boolean).length} de ${info.warmup.length} hechos</span></div>
        ${warm}
      </section>` : ''}
      <section class="section card pad">
        <p>${info.title ? 'Este día no tiene ejercicios de gimnasio.' : 'No tenés ejercicios cargados para este día.'}</p>
        <a class="btn btn-outline btn-block" href="#/rutina?dia=${dayKey}">${info.title ? 'Agregar ejercicios' : 'Armar la rutina de este día'}</a>
        <p class="muted small">Si hoy jugás un partido, salís en bici o a correr, anotalo abajo.</p>
      </section>`}
      <section class="section">
        <div class="row-between"><h2 class="h2">Otros entrenamientos</h2><button type="button" class="btn btn-pill" id="add-other">Anotar</button></div>
        ${dayActs.length ? `<ul class="acts">${dayActs.map((a) => activityRow(a, { when: false })).join('')}</ul>`
          : '<p class="muted small">Partidos, fútbol, bici, trote o cualquier otra actividad de este día.</p>'}
      </section>`;

    root.querySelector('#theme').addEventListener('click', () => { toggleTheme(); draw(); });
    root.querySelectorAll('[data-day]').forEach((b) => b.addEventListener('click', () => { selectedDay = Number(b.dataset.day); ordering = false; draw(); }));
    root.querySelectorAll('[data-warm]').forEach((b) => b.addEventListener('click', async () => {
      const i = Number(b.dataset.warm);
      const next = [...warmDone];
      next[i] = !next[i];
      await setWarmupDone(user.id, localDate(date.getTime()), dayKey, next);
      draw();
    }));
    root.querySelectorAll('[data-warmhelp]').forEach((b) => b.addEventListener('click', () => {
      const w = info.warmup[Number(b.dataset.warmhelp)];
      const label = typeof w === 'string' ? w : w.label;
      openGuide({ name: warmName(label), type: 'carga', usesWeight: false, scheme: label, notes: `Parte de la entrada en calor: ${label}` }, { userId: user.id });
    }));
    root.querySelector('#order')?.addEventListener('click', () => { ordering = !ordering; draw(); });
    root.querySelectorAll('[data-move]').forEach((b) => b.addEventListener('click', async () => {
      const i = Number(b.dataset.move);
      const j = i + Number(b.dataset.dir);
      const names = list.map((e) => e.name);
      [names[i], names[j]] = [names[j], names[i]];
      await setDayOrder(user.id, dayKey, names);
      draw();
    }));
    root.querySelectorAll('[data-guide]').forEach((b) => b.addEventListener('click', () => openGuide(list[Number(b.dataset.guide)], { userId: user.id })));
    root.querySelector('#start')?.addEventListener('click', () => openStart({ user, dayKey, title, list, changes: temp }));
    root.querySelector('#undo-temp')?.addEventListener('click', async () => { await setTempChanges(user.id, localDate(date.getTime()), dayKey, []); toast('Volviste a la rutina de siempre.'); draw(); });
    root.querySelectorAll('[data-actedit]').forEach((b) => b.addEventListener('click', async () => {
      const a = acts.find((x) => x.client_id === b.dataset.actedit);
      if (!a) return;
      const routes = await loadRoutes(user.id);
      editActivity(user, routes, a, () => draw(), (gone) => { acts.splice(acts.indexOf(gone), 1); draw(); });
    }));
    root.querySelector('#add-other').addEventListener('click', async () => {
      const routes = await loadRoutes(user.id);
      openManual(user, routes, (row) => { acts.unshift(row); draw(); }, date);
    });
  }

  await draw();
  return () => { alive = false; };
}

function openStart({ user, dayKey, title, list, changes = [] }) {
  let mood = 1;
  const sheet = openSheet(`
    <h2 id="start-title">¿Cómo llegás hoy?</h2>
    <div class="moods" role="radiogroup" aria-label="Cómo te sentís">
      ${MOODS.map((m, i) => `<button type="button" role="radio" class="chip" data-mood="${i}" aria-checked="${i === mood}">${m}</button>`).join('')}
    </div>
    <label class="field">Comentario (opcional)
      <textarea class="input textarea" rows="3" id="start-note" placeholder="Ej.: vine algo descompuesto, bajo la carga"></textarea>
    </label>
    <p class="muted small">Queda guardado en la sesión y el coach lo tiene en cuenta.</p>
    <button type="button" class="btn btn-primary btn-block" data-go>Empezar</button>
    <button type="button" class="btn btn-ghost" data-close>Cancelar</button>`, { labelledBy: 'start-title' });
  const el = sheet.el;
  el.querySelectorAll('[data-mood]').forEach((b) => b.addEventListener('click', () => {
    mood = Number(b.dataset.mood);
    el.querySelectorAll('[data-mood]').forEach((x) => x.setAttribute('aria-checked', String(Number(x.dataset.mood) === mood)));
  }));
  el.querySelector('[data-close]').addEventListener('click', sheet.close);
  el.querySelector('[data-go]').addEventListener('click', async () => {
    await startSession({
      userId: user.id, day: dayKey, title, mood: MOODS[mood],
      noteStart: el.querySelector('#start-note').value.trim(),
      plan: list.map((ex) => ({ ...ex })),
      changes,
    });
    sheet.close();
    toast('Sesión empezada. ¡A entrenar!');
    location.hash = '#/sesion';
  });
}

