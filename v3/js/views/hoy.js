// Hoy: días de la semana, entrada en calor, ejercicios (con orden propio) y empezar sesión.
import { esc, toast } from '../ui.js';
import { resolved, toggleTheme } from '../theme.js';
import { LEGACY_URL } from '../config.js';
import {
  DAY_KEYS, DAY_NAMES, DAY_SHORT, MONTHS, dayIndex, loadRoutine, getDayOrder, setDayOrder, applyOrder,
  getWarmupDone, setWarmupDone, fmtRest,
} from '../data.js';
import { getActiveSession, startSession, localDate } from '../session.js';
import { openSheet } from './status.js';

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

  async function draw() {
    const dayKey = DAY_KEYS[selectedDay];
    const date = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + selectedDay);
    const isToday = selectedDay === todayIdx;
    const info = routine.days[dayKey] || { title: '', warmup: [] };
    const list = applyOrder(routine.byDay[dayKey] || [], await getDayOrder(user.id, dayKey));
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
        return `<button type="button" class="warm-item" data-warm="${i}" aria-pressed="${done}"><span class="tick">${ICO.check}</span><span>${esc(label)}</span></button>`;
      }).join('')
      : '<p class="muted small">Todavía no armaste la entrada en calor de este día. Vas a poder cargarla desde Editar rutina.</p>';

    const exercises = list.map((ex, i) => `
      <li class="ex-row">
        <span class="ex-n">${i + 1}</span>
        <div class="ex-info"><span class="ex-name">${esc(ex.name)}</span>
          <span class="ex-meta">${ex.sets} × ${esc(ex.type === 'tiempo' ? `${ex.targetSec} s` : ex.scheme.replace(/\s*reps?$/i, ''))}, descanso ${fmtRest(ex.restSec)}</span></div>
        ${ordering
          ? `<div class="ex-move"><button type="button" class="icon-btn sm" data-move="${i}" data-dir="-1" aria-label="Subir ${esc(ex.name)}" ${i === 0 ? 'disabled' : ''}>${ICO.up}</button>
             <button type="button" class="icon-btn sm" data-move="${i}" data-dir="1" aria-label="Bajar ${esc(ex.name)}" ${i === list.length - 1 ? 'disabled' : ''}>${ICO.down}</button></div>`
          : (ex.imageUrl || ex.youtubeUrl ? `<button type="button" class="icon-btn sm help" data-guide="${i}" aria-label="Cómo se hace ${esc(ex.name)}">${ICO.help}</button>` : '')}
      </li>`).join('');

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
        <div class="title-row"><h1 class="h1">${esc(title)}</h1><a class="link" href="${LEGACY_URL}">Editar rutina</a></div>
      </section>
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
      <section class="section card pad">
        <p>No tenés ejercicios cargados para este día.</p>
        <p class="muted small">Si hoy salís en bici o a correr, registralo desde Actividad.</p>
      </section>`}`;

    root.querySelector('#theme').addEventListener('click', () => { toggleTheme(); draw(); });
    root.querySelectorAll('[data-day]').forEach((b) => b.addEventListener('click', () => { selectedDay = Number(b.dataset.day); ordering = false; draw(); }));
    root.querySelectorAll('[data-warm]').forEach((b) => b.addEventListener('click', async () => {
      const i = Number(b.dataset.warm);
      const next = [...warmDone];
      next[i] = !next[i];
      await setWarmupDone(user.id, localDate(date.getTime()), dayKey, next);
      draw();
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
    root.querySelectorAll('[data-guide]').forEach((b) => b.addEventListener('click', () => openGuide(list[Number(b.dataset.guide)])));
    root.querySelector('#start')?.addEventListener('click', () => openStart({ user, dayKey, title, list }));
  }

  await draw();
}

// Guía rápida con la imagen o el video que ya tenía el ejercicio. El catálogo ilustrado llega en la parte 6.
export function openGuide(ex) {
  const yt = ex.youtubeUrl && /^[\w-]{6,}$/.test(ex.youtubeUrl) ? `https://www.youtube.com/watch?v=${ex.youtubeUrl}` : ex.youtubeUrl;
  const sheet = openSheet(`
    <h2 id="guide-title">${esc(ex.name)}</h2>
    ${ex.imageUrl ? `<img class="guide-img" src="${esc(ex.imageUrl)}" alt="Cómo se hace ${esc(ex.name)}" loading="lazy">` : ''}
    ${yt ? `<a class="btn btn-outline btn-block" href="${esc(yt)}" target="_blank" rel="noopener">Ver el video</a>` : ''}
    <button type="button" class="btn btn-ghost" data-close>Cerrar</button>`, { labelledBy: 'guide-title' });
  sheet.el.querySelector('[data-close]').addEventListener('click', sheet.close);
}

function openStart({ user, dayKey, title, list }) {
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
    });
    sheet.close();
    toast('Sesión empezada. ¡A entrenar!');
    location.hash = '#/sesion';
  });
}

