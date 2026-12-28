// Editar rutina: nombre del día, entrada en calor y ejercicios (series, reps o tiempo,
// descanso, imagen del catálogo, orden y superseries).
import { esc, toast } from '../ui.js';
import { DAY_KEYS, DAY_NAMES, DAY_SHORT, dayIndex, loadRoutine, saveRoutineDay, fmtRest, newId, isHandExercise, schemeWithSides } from '../data.js';
import { loadCatalog, findFor, byId } from '../catalog.js';
import { pickFromCatalog } from './guia.js';
import { openSheet } from './status.js';
import { setLeaveGuard } from '../native.js';

const ICO = {
  back: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"></path></svg>',
  up: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 15l6-6 6 6"></path></svg>',
  down: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"></path></svg>',
  x: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"></path></svg>',
  link: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"></path></svg>',
};
const REST_OPTIONS = [0, 30, 45, 60, 90, 120, 180];
const WARMUP_IDEAS = ['Bici o trote suave, 5 min', 'Movilidad articular general', 'Activación con banda', 'Series de aproximación con poco peso'];

function routeDay() {
  const m = location.hash.match(/dia=([a-z]+)/);
  return m && DAY_KEYS.includes(m[1]) ? m[1] : DAY_KEYS[dayIndex()];
}

// Los grupos se rearman a partir de qué ejercicio está unido con el siguiente.
function regroup(list, links) {
  let k = 0;
  let i = 0;
  while (i < list.length) {
    let j = i;
    while (j < list.length - 1 && links[j]) j += 1;
    if (j > i) { k += 1; for (let t = i; t <= j; t += 1) list[t].group = `g${k}`; } else list[i].group = '';
    i = j + 1;
  }
}
const linksOf = (list) => list.map((ex, i) => Boolean(ex.group && list[i + 1] && list[i + 1].group === ex.group));

export async function renderRutina(root, { user }) {
  let day = routeDay();
  root.innerHTML = '<p class="muted" aria-busy="true">Cargando tu rutina…</p>';
  const routine = await loadRoutine(user.id);
  loadCatalog().catch(() => {});

  let state = null;
  let open = -1;     // ejercicio desplegado
  let dirty = false;

  function load(d) {
    day = d;
    const src = routine.byDay[d] || [];
    state = {
      title: routine.days[d]?.title || '',
      warmup: [...(routine.days[d]?.warmup || [])].map((w) => (typeof w === 'string' ? w : w.label)),
      exercises: src.map((e) => ({ ...e })),
      removedIds: [],
    };
    open = -1;
    dirty = false;
    history.replaceState(null, '', `#/rutina?dia=${d}`);
  }

  // Cambios sin guardar: se pregunta qué hacer antes de salir o de cambiar de día.
  function askUnsaved() {
    return new Promise((resolve) => {
      let answer = 'stay';
      const sheet = openSheet(`
        <h2 id="un-title">Tenés cambios sin guardar</h2>
        <p>Cambiaste la rutina del ${DAY_NAMES[DAY_KEYS.indexOf(day)].toLowerCase()}. ¿Qué hacés con esos cambios?</p>
        <button type="button" class="btn btn-primary btn-block" data-a="save">Guardar cambios</button>
        <button type="button" class="btn btn-outline btn-block" data-a="discard">Descartar cambios</button>
        <button type="button" class="btn btn-ghost btn-block" data-a="stay">Seguir editando</button>`, { labelledBy: 'un-title', onClose: () => resolve(answer) });
      sheet.el.addEventListener('click', (e) => {
        const a = e.target.closest('[data-a]')?.dataset.a;
        if (!a) return;
        answer = a;
        sheet.close();
      });
    });
  }

  // Devuelve true si se puede seguir (guardó o descartó).
  async function resolveUnsaved() {
    if (!dirty) return true;
    const a = await askUnsaved();
    if (a === 'stay') return false;
    if (a === 'save') await save({ quiet: false, redraw: false, leave: false });
    else dirty = false;
    return true;
  }

  async function save({ quiet = false, redraw = true, leave = true } = {}) {
    const clean = state.exercises.filter((e) => e.name.trim());
    await saveRoutineDay(user.id, day, { title: state.title.trim(), warmup: state.warmup.map((w) => w.trim()).filter(Boolean), exercises: clean, removedIds: state.removedIds });
    routine.byDay[day] = clean.map((e, i) => ({ ...e, order: i }));
    routine.days[day] = { title: state.title.trim(), warmup: state.warmup.filter((w) => w.trim()) };
    state.removedIds = [];
    dirty = false;
    if (!quiet) toast(`Rutina del ${DAY_NAMES[DAY_KEYS.indexOf(day)].toLowerCase()} guardada.`);
    if (leave) { location.hash = '#/hoy'; return; } // al guardar se vuelve a Hoy
    if (redraw) draw();
  }

  const touch = () => { dirty = true; const b = root.querySelector('#save'); if (b) b.disabled = false; };

  async function draw() {
    const list = state.exercises;
    const links = linksOf(list);
    const catalog = await loadCatalog().catch(() => []);
    const imgNames = await Promise.all(list.map(async (ex) => {
      if (ex.catalogId === 'ninguno') return 'Sin imagen';
      const entry = ex.catalogId ? byId(catalog, ex.catalogId) : await findFor(ex).catch(() => null);
      return entry ? `${entry.name}${ex.catalogId ? '' : ' (automática)'}` : 'Sin imagen en el catálogo';
    }));

    const rows = list.map((ex, i) => {
      const linked = links[i];
      const meta = `${ex.sets} × ${ex.type === 'tiempo' ? `${ex.targetSec} s${ex.sides === 2 ? ' por lado' : ''}` : esc(ex.scheme)}, descanso ${fmtRest(ex.restSec)}`;
      const head = `
        <button type="button" class="edit-head" data-open="${i}" aria-expanded="${open === i}">
          <span class="ex-n">${i + 1}</span>
          <span class="ex-info"><span class="ex-name">${esc(ex.name || 'Ejercicio sin nombre')}</span><span class="ex-meta">${meta}</span></span>
        </button>`;
      const form = open === i ? `
        <div class="edit-form">
          <label class="field">Nombre<input class="input" data-f="name" value="${esc(ex.name)}" placeholder="Ej.: Press inclinado con barra"></label>
          <div class="segmented" role="radiogroup" aria-label="Tipo">
            <button type="button" role="radio" data-type="carga" aria-checked="${ex.type !== 'tiempo'}">Con repeticiones</button>
            <button type="button" role="radio" data-type="tiempo" aria-checked="${ex.type === 'tiempo'}">Con tiempo</button>
          </div>
          <div class="two">
            <label class="field">Series<input class="input" data-f="sets" type="number" inputmode="numeric" min="1" max="20" value="${ex.sets}"></label>
            ${ex.type === 'tiempo'
              ? `<label class="field">Segundos por serie<input class="input" data-f="targetSec" type="number" inputmode="numeric" min="5" max="3600" value="${ex.targetSec}"></label>`
              : `<label class="field">Repeticiones<input class="input" data-f="scheme" value="${esc(ex.scheme)}" placeholder="Ej.: 8-10 reps"></label>`}
          </div>
          ${ex.type === 'tiempo' || isHandExercise(ex.name) ? `<button type="button" class="keep" data-sides aria-pressed="${ex.sides === 2}"><span class="box"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"></path></svg></span>
            <span>${isHandExercise(ex.name) ? 'Una mano y después la otra (si no lo marcás, es con las dos manos a la vez)' : 'De los dos lados (cada serie es un lado y después el otro, como la plancha lateral)'}</span></button>` : ''}
          <button type="button" class="keep" data-weight aria-pressed="${ex.usesWeight !== false}"><span class="box"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"></path></svg></span>
            <span>Lleva peso (desmarcalo en ejercicios con el peso del cuerpo, como saltos o planchas)</span></button>
          <div class="field"><span>Descanso${ex.group && links[i] ? ' (en superserie se usa el del último ejercicio)' : ''}</span>
            <div class="rest-chips wide" role="radiogroup" aria-label="Descanso">
              ${REST_OPTIONS.map((s) => `<button type="button" role="radio" class="chip" data-rest="${s}" aria-checked="${ex.restSec === s}">${s ? fmtRest(s) : 'Sin'}</button>`).join('')}
            </div></div>
          <div class="field"><span>Imagen</span>
            <div class="row-between"><span class="muted small">${esc(imgNames[i])}</span><button type="button" class="btn btn-pill" data-img="${i}">Cambiar</button></div></div>
          <label class="field">Notas (opcional)<input class="input" data-f="notes" value="${esc(ex.notes || '')}" placeholder="Ej.: agarre neutro, rango corto por la rodilla"></label>
          <div class="edit-actions">
            <button type="button" class="icon-btn sm" data-move="${i}" data-dir="-1" aria-label="Subir" ${i === 0 ? 'disabled' : ''}>${ICO.up}</button>
            <button type="button" class="icon-btn sm" data-move="${i}" data-dir="1" aria-label="Bajar" ${i === list.length - 1 ? 'disabled' : ''}>${ICO.down}</button>
            <button type="button" class="btn btn-ghost danger-text" data-del="${i}">Borrar</button>
          </div>
        </div>` : '';
      const linkBtn = i < list.length - 1 ? `
        <button type="button" class="link-toggle${linked ? ' on' : ''}" data-link="${i}" aria-pressed="${linked}">
          ${ICO.link}${linked ? 'En superserie con el siguiente' : 'Unir con el siguiente en superserie'}</button>` : '';
      return `<li class="edit-ex${ex.group ? ' in-group' : ''}">${head}${form}</li>${linkBtn ? `<li class="link-row">${linkBtn}</li>` : ''}`;
    }).join('');

    const warm = state.warmup.map((w, i) => `
      <li class="warm-edit">
        <input class="input" data-warm="${i}" value="${esc(w)}" aria-label="Paso ${i + 1} de la entrada en calor">
        <button type="button" class="icon-btn sm" data-warmdel="${i}" aria-label="Quitar paso">${ICO.x}</button>
      </li>`).join('');

    root.innerHTML = `
      <header class="view-header">
        <a class="icon-btn" href="#/hoy" aria-label="Volver a Hoy">${ICO.back}</a>
        <h1 class="h1 grow">Editar rutina</h1>
      </header>
      <nav class="week" aria-label="Día">
        ${DAY_KEYS.map((k, i) => `<button type="button" class="day" data-day="${k}" aria-pressed="${k === day}" aria-label="${DAY_NAMES[i]}"><span class="day-short">${DAY_SHORT[i]}</span><span class="day-dot${(routine.byDay[k] || []).length ? ' on' : ''}"></span></button>`).join('')}
      </nav>
      <section class="section">
        <label class="field">Nombre del ${DAY_NAMES[DAY_KEYS.indexOf(day)].toLowerCase()}
          <input class="input" id="title" value="${esc(state.title)}" placeholder="Ej.: Piernas, Tren superior"></label>
      </section>
      <section class="section card pad warm">
        <h2 class="h2">Entrada en calor</h2>
        <p class="muted small">Un ejercicio por paso, con su dosis después de una coma. Ej.: Puente de glúteo, 15.</p>
        <ul class="warm-edit-list">${warm || '<li class="muted small">Sin pasos todavía.</li>'}</ul>
        <button type="button" class="btn btn-outline" id="warm-add">Agregar paso</button>
        <div class="ideas">${WARMUP_IDEAS.filter((w) => !state.warmup.includes(w)).map((w) => `<button type="button" class="chip" data-idea="${esc(w)}">+ ${esc(w)}</button>`).join('')}</div>
      </section>
      <section class="section">
        <h2 class="h2">Ejercicios</h2>
        <p class="muted small">Tocá un ejercicio para editarlo. Uní dos o más seguidos para hacerlos en superserie: el descanso arranca después de una serie de cada uno.</p>
        <ul class="edit-list">${rows || '<li class="muted">Este día no tiene ejercicios.</li>'}</ul>
        <div class="two">
          <button type="button" class="btn btn-outline" id="add-cat">Agregar del catálogo</button>
          <button type="button" class="btn btn-outline" id="add-own">Agregar uno propio</button>
        </div>
      </section>
      <div class="sticky-cta">
        <button type="button" class="btn btn-primary btn-block" id="save" ${dirty ? '' : 'disabled'}>Guardar cambios</button>
      </div>`;
    bind();
  }

  function bind() {
    const $ = (s) => root.querySelector(s);
    root.querySelectorAll('[data-day]').forEach((b) => b.addEventListener('click', async () => {
      if (b.dataset.day === day) return;
      if (!(await resolveUnsaved())) return;
      load(b.dataset.day);
      draw();
    }));
    $('#title').addEventListener('input', (e) => { state.title = e.target.value; touch(); });
    root.querySelectorAll('[data-warm]').forEach((inp) => inp.addEventListener('input', () => { state.warmup[Number(inp.dataset.warm)] = inp.value; touch(); }));
    root.querySelectorAll('[data-warmdel]').forEach((b) => b.addEventListener('click', () => { state.warmup.splice(Number(b.dataset.warmdel), 1); dirty = true; draw(); }));
    $('#warm-add').addEventListener('click', () => {
      state.warmup.push('');
      dirty = true;
      draw().then(() => root.querySelector(`[data-warm="${state.warmup.length - 1}"]`)?.focus());
    });
    root.querySelectorAll('[data-idea]').forEach((b) => b.addEventListener('click', () => { state.warmup.push(b.dataset.idea); dirty = true; draw(); }));

    root.querySelectorAll('[data-open]').forEach((b) => b.addEventListener('click', () => { open = open === Number(b.dataset.open) ? -1 : Number(b.dataset.open); draw(); }));
    root.querySelectorAll('[data-f]').forEach((inp) => inp.addEventListener('input', () => {
      const ex = state.exercises[open];
      const f = inp.dataset.f;
      ex[f] = f === 'sets' || f === 'targetSec' ? Math.max(1, parseInt(inp.value, 10) || 1) : inp.value;
      touch();
    }));
    root.querySelectorAll('[data-f]').forEach((inp) => inp.addEventListener('change', () => draw()));
    root.querySelectorAll('[data-type]').forEach((b) => b.addEventListener('click', () => {
      const ex = state.exercises[open];
      if (ex.type !== b.dataset.type) ex.usesWeight = b.dataset.type === 'carga'; // al cambiar de tipo, el peso vuelve a lo habitual
      ex.type = b.dataset.type;
      if (ex.type === 'tiempo' && !ex.targetSec) ex.targetSec = 45;
      if (ex.type === 'carga' && !ex.scheme) ex.scheme = '10 reps';
      dirty = true;
      draw();
    }));
    root.querySelectorAll('[data-rest]').forEach((b) => b.addEventListener('click', () => { state.exercises[open].restSec = Number(b.dataset.rest); dirty = true; draw(); }));
    root.querySelector('[data-weight]')?.addEventListener('click', () => { const ex = state.exercises[open]; ex.usesWeight = ex.usesWeight === false; dirty = true; draw(); });
    root.querySelector('[data-sides]')?.addEventListener('click', () => {
      const ex = state.exercises[open];
      ex.sides = ex.sides === 2 ? 1 : 2;
      if (ex.type !== 'tiempo') ex.scheme = schemeWithSides(ex.scheme, ex.sides);
      dirty = true; draw();
    });
    root.querySelectorAll('[data-img]').forEach((b) => b.addEventListener('click', async () => {
      const ex = state.exercises[Number(b.dataset.img)];
      const picked = await pickFromCatalog(ex.name);
      if (!picked) return;
      ex.catalogId = picked.id;
      dirty = true;
      draw();
    }));
    root.querySelectorAll('[data-move]').forEach((b) => b.addEventListener('click', () => {
      const i = Number(b.dataset.move);
      const j = i + Number(b.dataset.dir);
      const list = state.exercises;
      [list[i], list[j]] = [list[j], list[i]];
      // Al mover un ejercicio se desarma su superserie para no unir cosas sin querer.
      list[i].group = ''; list[j].group = '';
      regroup(list, linksOf(list));
      open = j;
      dirty = true;
      draw();
    }));
    root.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', () => {
      const i = Number(b.dataset.del);
      const [ex] = state.exercises.splice(i, 1);
      if (ex.routineId && (routine.byDay[day] || []).some((e) => e.routineId === ex.routineId)) state.removedIds.push(ex.routineId);
      regroup(state.exercises, linksOf(state.exercises));
      open = -1;
      dirty = true;
      toast(`${ex.name || 'Ejercicio'} borrado. Se aplica al guardar.`);
      draw();
    }));
    root.querySelectorAll('[data-link]').forEach((b) => b.addEventListener('click', () => {
      const list = state.exercises;
      const links = linksOf(list);
      const i = Number(b.dataset.link);
      links[i] = !links[i];
      regroup(list, links);
      dirty = true;
      draw();
    }));
    const add = (ex) => {
      state.exercises.push({ routineId: newId(), name: '', sets: 3, type: 'carga', scheme: '10 reps', repsHint: 10, restSec: 90, targetSec: 45, catalogId: '', group: '', notes: '', ...ex });
      open = state.exercises.length - 1;
      dirty = true;
      draw().then(() => root.querySelector('.edit-form')?.scrollIntoView({ block: 'center', behavior: 'smooth' }));
    };
    $('#add-cat').addEventListener('click', async () => {
      const picked = await pickFromCatalog('');
      if (picked) add({ name: picked.name, catalogId: picked.id });
    });
    $('#add-own').addEventListener('click', () => { add({}); setTimeout(() => root.querySelector('[data-f="name"]')?.focus(), 100); });
    $('#save').addEventListener('click', () => save());
  }

  load(day);
  await draw();
  // Atrás, Escape, la flecha o una pestaña: si hay cambios, se pregunta antes de salir.
  const offGuard = setLeaveGuard(resolveUnsaved);
  return () => {
    offGuard();
    // Si la app salió sola de esta pantalla (por ejemplo, al cerrar sesión), lo pendiente no se pierde.
    if (dirty) save({ quiet: true, redraw: false, leave: false });
  };
}
