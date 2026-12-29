// Editar el plan de comidas: momentos del día, opciones, qué toca cada día (con semanas que rotan),
// lo que se prepara de antes y consejos. Sirve para cargar un plan que ya tenés o para armarlo de cero.
import { esc, toast } from '../ui.js';
import { DAY_KEYS, DAY_NAMES } from '../data.js';
import {
  loadMealPlan, saveMealPlan, blankPlan, normalizePlan, newMealId, parseIngredient, formatIngredient,
  weekIndexFor, setCurrentWeek, dishById, PREP_WHEN, weekName, MAX_WEEKS, deleteMealPlan,
} from '../meals.js';
import { openSheet } from './status.js';
import { pickOption, selectButton } from './picker.js';
import { setLeaveGuard } from '../native.js';
import { dishNutrition } from '../nutrition.js';
import { openPlanBuilder, COACH_ICON } from './mealcoach.js';

const ICO = {
  back: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"></path></svg>',
  x: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"></path></svg>',
  check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"></path></svg>',
};

export async function renderPlanComidas(root, { user }) {
  const params = new URLSearchParams((location.hash.split('?')[1]) || '');
  const intro = params.get('nuevo');
  root.innerHTML = '<p class="muted" aria-busy="true">Cargando tu plan…</p>';
  let saved = null;
  try { saved = await loadMealPlan(user.id); } catch { /* sin conexión y sin copia: se arranca de cero */ }
  let state = normalizePlan(structuredClone(saved || blankPlan()));
  let dirty = !saved; // un plan nuevo todavía no está guardado
  let weekTab = weekIndexFor(state, new Date());
  let openDay = null;

  const touch = () => { if (!dirty) { dirty = true; const b = root.querySelector('#save'); if (b) b.disabled = false; } };

  function askUnsaved() {
    return new Promise((resolve) => {
      let answer = 'stay';
      const sheet = openSheet(`
        <h2 id="un-title">Tenés cambios sin guardar</h2>
        <p>Cambiaste tu plan de comidas. ¿Qué hacés con esos cambios?</p>
        <button type="button" class="btn btn-primary btn-block" data-a="save">Guardar cambios</button>
        <button type="button" class="btn btn-outline btn-block" data-a="discard">Descartar cambios</button>
        <button type="button" class="btn btn-ghost btn-block" data-a="stay">Seguir editando</button>`, { labelledBy: 'un-title', onClose: () => resolve(answer) });
      sheet.el.addEventListener('click', (e) => { const a = e.target.closest('[data-a]')?.dataset.a; if (a) { answer = a; sheet.close(); } });
    });
  }
  async function resolveUnsaved() {
    if (!dirty || (!saved && !state.dishes.length)) return true; // plan nuevo vacío: no hay nada que perder
    const a = await askUnsaved();
    if (a === 'stay') return false;
    if (a === 'save') await save({ leave: false });
    else dirty = false;
    return true;
  }
  async function save({ leave = true } = {}) {
    state = await saveMealPlan(user.id, state);
    saved = state;
    dirty = false;
    toast('Plan de comidas guardado.');
    if (leave) location.hash = '#/comidas';
  }

  // ---------- Celdas de la semana ----------
  const prevDayEntries = (w, dayIdx) => {
    const n = state.weeks.length;
    const week = dayIdx === 0 ? state.weeks[(w - 1 + n) % n] : state.weeks[w];
    const day = DAY_KEYS[dayIdx === 0 ? 6 : dayIdx - 1];
    return Object.values(week.days?.[day] || {}).filter((e) => e?.dish && !e.leftover);
  };
  const cellLabel = (e) => {
    if (!e) return 'Sin definir';
    if (e.text) return e.text;
    const d = dishById(state, e.dish);
    if (!d) return 'Sin definir';
    return e.leftover ? `${d.name} (sobra de ayer)` : d.name;
  };
  async function pickCell(w, dayIdx, slot) {
    const day = DAY_KEYS[dayIdx];
    const current = state.weeks[w].days?.[day]?.[slot.id] || null;
    const own = state.dishes.filter((d) => d.slots.includes(slot.id));
    const list = own.length ? own : state.dishes;
    const left = [...new Map(prevDayEntries(w, dayIdx).map((e) => [e.dish, dishById(state, e.dish)])).values()].filter(Boolean);
    const value = !current ? '' : current.text ? 'T' : current.leftover ? `L:${current.dish}` : current.dish;
    const picked = await pickOption({
      title: `${DAY_NAMES[dayIdx]}, ${slot.name.toLowerCase()}`,
      value,
      options: [
        { value: '', label: 'Sin definir', meta: 'Elegís en el día entre tus opciones' },
        ...list.map((d) => ({ value: d.id, label: d.name })),
        ...left.map((d) => ({ value: `L:${d.id}`, label: `${d.name} (lo que sobró de ayer)`, meta: 'Se cocina de más el día anterior' })),
        { value: 'T', label: 'Otra cosa (escribir)', meta: 'Por ejemplo: comer afuera o con la familia' },
      ],
    });
    if (picked === null) return;
    let entry = null;
    if (picked === 'T') {
      const text = await askText(`${DAY_NAMES[dayIdx]}, ${slot.name.toLowerCase()}`, current?.text || '', 'Ej.: Con la familia');
      if (!text) return;
      entry = { text };
    } else if (String(picked).startsWith('L:')) entry = { dish: picked.slice(2), leftover: true };
    else if (picked) entry = { dish: picked };
    const days = state.weeks[w].days;
    days[day] = { ...(days[day] || {}) };
    if (entry) days[day][slot.id] = entry; else delete days[day][slot.id];
    touch();
    draw();
  }

  function askText(title, value, placeholder) {
    return new Promise((resolve) => {
      let out = null;
      const sheet = openSheet(`<h2 id="t-title">${esc(title)}</h2>
        <label class="field">Qué comés<input class="input" id="t-in" value="${esc(value)}" placeholder="${esc(placeholder)}"></label>
        <div class="guide-actions"><button type="button" class="btn btn-primary btn-block" data-a="ok">Listo</button>
        <button type="button" class="btn btn-ghost btn-block" data-a="no">Cancelar</button></div>`, { labelledBy: 't-title', onClose: () => resolve(out) });
      sheet.el.addEventListener('click', (e) => {
        const a = e.target.closest('[data-a]')?.dataset.a;
        if (!a) return;
        if (a === 'ok') out = sheet.el.querySelector('#t-in').value.trim() || null;
        sheet.close();
      });
    });
  }

  // ---------- Editar una opción ----------
  function editDish(dish) {
    const isNew = !dish;
    const d = dish ? structuredClone(dish) : { id: newMealId('d'), name: '', slots: [], ingredients: [], steps: [], portions: 1, prep: null, note: '', kcal: null, protein: null };
    const sheet = openSheet(`
      <h2 id="dish-title">${isNew ? 'Nueva opción' : 'Editar opción'}</h2>
      <label class="field">Nombre<input class="input" id="d-name" value="${esc(d.name)}" placeholder="Ej.: Avena nocturna"></label>
      <p class="field-label">¿En qué momentos del día va?</p>
      <div class="chips" id="d-slots">${state.slots.map((s) => `<button type="button" class="chip" data-slot="${esc(s.id)}" aria-pressed="${d.slots.includes(s.id)}">${esc(s.name)}</button>`).join('')}</div>
      <label class="field">Qué lleva, un ingrediente por renglón<textarea class="input" id="d-ing" rows="5" placeholder="Avena 70 g&#10;Leche descremada 250 ml&#10;2 huevos">${esc(d.ingredients.map(formatIngredient).join('\n'))}</textarea></label>
      <label class="field">Cómo se hace, un paso por renglón (opcional)<textarea class="input" id="d-steps" rows="4" placeholder="Mezclá todo en un frasco&#10;Dejalo en la heladera toda la noche">${esc(d.steps.join('\n'))}</textarea></label>
      <div class="field"><span class="field-label">Porciones que rinde</span>
        <div class="stepper-row inline"><button type="button" class="btn step" data-por="-1" aria-label="Una porción menos">−</button><span class="big-mini" id="d-por">${d.portions}</span><button type="button" class="btn step" data-por="1" aria-label="Una porción más">+</button></div>
        <span class="muted small">Si cocinás de más para comerlo al día siguiente, poné 2.</span></div>
      <button type="button" class="keep" id="d-prep" aria-pressed="${Boolean(d.prep)}"><span class="box">${ICO.check}</span><span>Se prepara con antelación</span></button>
      <div id="d-prep-box" ${d.prep ? '' : 'hidden'}>
        <div class="segmented" role="radiogroup" aria-label="Cuándo se prepara">
          ${Object.entries(PREP_WHEN).map(([k, v]) => `<button type="button" role="radio" data-when="${k}" aria-checked="${(d.prep?.when || 'noche') === k}">${v.charAt(0).toUpperCase() + v.slice(1)}</button>`).join('')}
        </div>
        <label class="field">Qué hay que hacer<input class="input" id="d-prep-text" value="${esc(d.prep?.text || '')}" placeholder="Ej.: mezclar todo y dejarlo en la heladera"></label>
      </div>
      <label class="field">Nota (opcional)<input class="input" id="d-note" value="${esc(d.note)}" placeholder="Ej.: se puede congelar"></label>
      <div class="field"><span class="field-label">Calorías y proteína por porción</span>
        <p class="muted small" id="d-est"></p>
        <div class="two">
          <label class="field">Calorías<input class="input" id="d-kcal" type="number" inputmode="numeric" min="0" value="${d.kcal ?? ''}" placeholder="Automático"></label>
          <label class="field">Proteína (g)<input class="input" id="d-prot" type="number" inputmode="numeric" min="0" value="${d.protein ?? ''}" placeholder="Automático"></label>
        </div>
        <span class="muted small">Dejalos vacíos para usar el cálculo automático. Si sabés los valores exactos, cargalos.</span></div>
      <div class="guide-actions">
        <button type="button" class="btn btn-primary btn-block" data-a="ok">${isNew ? 'Agregar opción' : 'Listo'}</button>
        ${isNew ? '' : '<button type="button" class="btn btn-outline btn-block danger" data-a="del">Borrar esta opción</button>'}
        <button type="button" class="btn btn-ghost btn-block" data-a="no">Cancelar</button>
      </div>`, { labelledBy: 'dish-title' });
    const $ = (s) => sheet.el.querySelector(s);
    let when = d.prep?.when || 'noche';
    const showEst = () => {
      const est = dishNutrition({ ingredients: $('#d-ing').value.split('\n').map(parseIngredient).filter(Boolean), portions: d.portions });
      $('#d-est').textContent = est.kcal
        ? `Cálculo automático: unas ${est.kcal} kcal y ${est.protein} g de proteína.${est.missing.length ? ` No suman (sin cantidad o sin dato): ${est.missing.join(', ').toLowerCase()}.` : ''}`
        : 'Cargá los ingredientes con su cantidad para calcularlas solas.';
    };
    showEst();
    $('#d-ing').addEventListener('input', showEst);
    sheet.el.querySelectorAll('[data-slot]').forEach((b) => b.addEventListener('click', () => b.setAttribute('aria-pressed', String(b.getAttribute('aria-pressed') !== 'true'))));
    sheet.el.querySelectorAll('[data-por]').forEach((b) => b.addEventListener('click', () => { d.portions = Math.min(8, Math.max(1, d.portions + Number(b.dataset.por))); $('#d-por').textContent = d.portions; showEst(); }));
    $('#d-prep').addEventListener('click', () => { const on = $('#d-prep').getAttribute('aria-pressed') !== 'true'; $('#d-prep').setAttribute('aria-pressed', String(on)); $('#d-prep-box').hidden = !on; });
    sheet.el.querySelectorAll('[data-when]').forEach((b) => b.addEventListener('click', () => { when = b.dataset.when; sheet.el.querySelectorAll('[data-when]').forEach((x) => x.setAttribute('aria-checked', String(x === b))); }));
    sheet.el.addEventListener('click', (e) => {
      const a = e.target.closest('[data-a]')?.dataset.a;
      if (!a) return;
      if (a === 'no') { sheet.close(); return; }
      if (a === 'del') {
        state.dishes = state.dishes.filter((x) => x.id !== d.id);
        for (const w of state.weeks) for (const day of Object.values(w.days)) for (const [k, v] of Object.entries(day)) if (v?.dish === d.id) delete day[k];
        touch(); sheet.close(); draw(); return;
      }
      const name = $('#d-name').value.trim();
      if (!name) { toast('Ponele un nombre a la opción.'); $('#d-name').focus(); return; }
      d.name = name;
      d.slots = [...sheet.el.querySelectorAll('[data-slot][aria-pressed="true"]')].map((b) => b.dataset.slot);
      d.ingredients = $('#d-ing').value.split('\n').map(parseIngredient).filter(Boolean);
      d.steps = $('#d-steps').value.split('\n').map((s) => s.trim().replace(/^\d+[.)]\s*/, '')).filter(Boolean);
      d.prep = $('#d-prep').getAttribute('aria-pressed') === 'true' ? { when, text: $('#d-prep-text').value.trim() } : null;
      d.note = $('#d-note').value.trim();
      d.kcal = $('#d-kcal').value === '' ? null : Number($('#d-kcal').value);
      d.protein = $('#d-prot').value === '' ? null : Number($('#d-prot').value);
      if (isNew) state.dishes.push(d); else state.dishes = state.dishes.map((x) => (x.id === d.id ? d : x));
      touch(); sheet.close(); draw();
    });
  }

  // ---------- Pantalla ----------
  function draw() {
    const w = Math.min(weekTab, state.weeks.length - 1);
    const n = state.weeks.length;
    const currentWeek = weekIndexFor(state, new Date());
    const empty = !state.dishes.length;
    const importBtn = `<button type="button" class="btn btn-outline btn-block coach-btn" data-builder="importar">${COACH_ICON}Pegar el texto de mi plan y que el coach lo ordene</button>`;
    const buildBtn = `<button type="button" class="btn btn-outline btn-block coach-btn" data-builder="armar">${COACH_ICON}Armarlo con el coach</button>`;
    const introCard = intro === 'tengo'
      ? `<section class="section card pad"><h2 class="h2">Cargá tu plan</h2><p>Primero los momentos del día y sus horarios. Después, las opciones de cada momento con lo que llevan. Si tu plan dice qué comer cada día, repartilo en la semana.</p>${empty ? `<p class="muted small">Si lo tenés escrito, el coach te lo ordena solo.</p>${importBtn}` : ''}</section>`
      : intro === 'armar'
        ? `<section class="section card pad"><h2 class="h2">Armá tu plan</h2><p>Arrancá por los momentos del día y agregá las comidas que ya te salen bien, con lo que llevan. Después, si querés, repartilas en la semana para no tener que pensar qué toca.</p>${empty ? `<p class="muted small">O pedile al coach que te arme uno según lo que buscás. Después lo cambiás como quieras.</p>${buildBtn}` : ''}</section>`
        : empty ? `<section class="section card pad"><h2 class="h2">Tu plan está vacío</h2>${importBtn}${buildBtn}</section>` : '';

    const slotRows = state.slots.map((s, i) => `
      <li class="slot-edit">
        <div class="slot-line">
          <input class="input" data-sname="${i}" value="${esc(s.name)}" aria-label="Nombre del momento ${i + 1}">
          <input class="input time" type="time" data-stime="${i}" value="${esc(s.time)}" aria-label="Horario de ${esc(s.name)}">
          <button type="button" class="icon-btn sm" data-sdel="${i}" aria-label="Quitar ${esc(s.name)}">${ICO.x}</button>
        </div>
        <input class="input small-input" data-snote="${i}" value="${esc(s.note)}" placeholder="Nota (opcional), ej.: con el suplemento" aria-label="Nota de ${esc(s.name)}">
      </li>`).join('');

    const dishRows = state.dishes.map((d) => {
      const where = d.slots.map((id) => state.slots.find((s) => s.id === id)?.name).filter(Boolean).join(', ') || 'Sin momento';
      const meta = [where, d.ingredients.length ? `${d.ingredients.length} ingredientes` : '', d.prep ? `se prepara ${PREP_WHEN[d.prep.when]}` : ''].filter(Boolean).join('. ');
      return `<li><button type="button" class="dish-row" data-dish="${esc(d.id)}"><span class="ex-name">${esc(d.name)}</span><span class="ex-meta">${esc(meta)}</span></button></li>`;
    }).join('');

    const dayBlocks = DAY_KEYS.map((k, di) => {
      const set = state.slots.filter((s) => state.weeks[w].days?.[k]?.[s.id]).length;
      return `<details class="day-plan" data-dayplan="${di}" ${openDay === di ? 'open' : ''}>
        <summary><span>${DAY_NAMES[di]}</span><span class="muted small">${set} de ${state.slots.length}</span></summary>
        ${state.slots.map((s) => `<div class="cell-row"><span class="muted small">${esc(s.name)}</span>${selectButton(`c-${di}-${s.id}`, cellLabel(state.weeks[w].days?.[k]?.[s.id]), `${DAY_NAMES[di]}, ${s.name}`).replace('<button', `<button data-cell="${di}" data-slot="${esc(s.id)}"`)}</div>`).join('')}
      </details>`;
    }).join('');

    const taskRows = state.tasks.map((t, i) => `
      <li class="slot-edit"><div class="slot-line">
        ${selectButton(`task-day-${i}`, DAY_NAMES[DAY_KEYS.indexOf(t.day)] || 'Día', 'Día de la tarea').replace('<button', `<button data-tday="${i}"`)}
        <button type="button" class="icon-btn sm" data-tdel="${i}" aria-label="Quitar tarea">${ICO.x}</button></div>
        <input class="input" data-ttext="${i}" value="${esc(t.text)}" aria-label="Tarea ${i + 1}" placeholder="Ej.: cocinar el pollo de la semana">
      </li>`).join('');

    root.innerHTML = `
      <header class="view-header">
        <a class="icon-btn" href="#/comidas" aria-label="Volver a Comidas">${ICO.back}</a>
        <h1 class="h1 grow">Plan de comidas</h1>
      </header>
      ${introCard}
      <section class="section card pad">
        <h2 class="h2">Momentos del día</h2>
        <ul class="slot-list">${slotRows}</ul>
        <button type="button" class="btn btn-outline" id="slot-add">Agregar momento</button>
      </section>
      <section class="section">
        <h2 class="h2">Opciones</h2>
        <p class="muted small">Cada comida que podés hacer, con lo que lleva y cómo se hace. Marcá las que se preparan de antes, como una avena que se deja en la heladera a la noche: la app te avisa el día anterior.</p>
        ${state.dishes.length ? `<ul class="edit-list">${dishRows}</ul>` : '<p class="muted">Todavía no agregaste opciones.</p>'}
        <button type="button" class="btn btn-outline" id="dish-add" ${state.slots.length ? '' : 'disabled'}>Agregar opción</button>
      </section>
      <section class="section card pad">
        <h2 class="h2">Qué comés cada día</h2>
        <p class="muted small">Opcional. Lo que dejes sin definir lo elegís en el día entre tus opciones.</p>
        <span class="field-label" id="nweeks-title">¿Cuántas semanas distintas tenés?</span>
        <div class="stepper-row inline" role="group" aria-labelledby="nweeks-title">
          <button type="button" class="btn step" data-weeks="-1" aria-label="Una semana menos" ${n <= 1 ? 'disabled' : ''}>−</button>
          <span class="big-mini" id="nweeks">${n}</span>
          <button type="button" class="btn step" data-weeks="1" aria-label="Una semana más" ${n >= MAX_WEEKS ? 'disabled' : ''}>+</button>
        </div>
        <span class="muted small">${n === 1 ? 'Todas las semanas comés lo mismo.' : `Van rotando: después de la ${esc(state.weeks[n - 1].name)} vuelve la ${esc(state.weeks[0].name)}.`}</span>
        ${n > 1 ? `
          <span class="field-label" id="cur-title">¿Qué semana es esta?</span>
          <div class="chips" role="radiogroup" aria-labelledby="cur-title">
            ${state.weeks.map((wk, i) => `<button type="button" class="chip" role="radio" data-current="${i}" aria-checked="${currentWeek === i}">${esc(wk.name)}</button>`).join('')}
          </div>
          <span class="muted small">Vale desde esta semana. Las semanas anteriores quedan como estaban, así podés repetir una semana si querés.</span>
          <span class="field-label" id="tab-title">Estás editando</span>
          <div class="chips" role="radiogroup" aria-labelledby="tab-title">
            ${state.weeks.map((wk, i) => `<button type="button" class="chip" role="radio" data-wtab="${i}" aria-checked="${w === i}">${esc(wk.name)}${currentWeek === i ? ' (esta semana)' : ''}</button>`).join('')}
          </div>` : ''}
        <div class="day-plans">${dayBlocks}</div>
      </section>
      <section class="section card pad">
        <h2 class="h2">Preparación de cada semana</h2>
        <p class="muted small">Tareas que hacés siempre el mismo día, como cocinar para varios días o descongelar algo. Aparecen ese día en Comidas, para tildarlas.</p>
        <ul class="slot-list">${taskRows || '<li class="muted small">Sin tareas.</li>'}</ul>
        <button type="button" class="btn btn-outline" id="task-add">Agregar tarea</button>
      </section>
      <section class="section card pad">
        <h2 class="h2">Consejos</h2>
        <label class="field">Uno por renglón. Se ven al final de Comidas.<textarea class="input" id="tips" rows="4" placeholder="Ej.: tomar 2,5 L de agua por día">${esc(state.tips.join('\n'))}</textarea></label>
      </section>
      ${saved ? `<section class="section">
        <button type="button" class="btn btn-outline btn-block danger" id="plan-del">Borrar el plan de comidas</button>
      </section>` : ''}
      <div class="sticky-cta">
        <button type="button" class="btn btn-primary btn-block" id="save" ${dirty ? '' : 'disabled'}>Guardar plan</button>
      </div>`;
    bind(w);
  }

  function bind(w) {
    const $ = (s) => root.querySelector(s);
    root.querySelectorAll('[data-sname]').forEach((i) => i.addEventListener('input', () => { state.slots[Number(i.dataset.sname)].name = i.value; touch(); }));
    root.querySelectorAll('[data-stime]').forEach((i) => i.addEventListener('change', () => { state.slots[Number(i.dataset.stime)].time = i.value; touch(); }));
    root.querySelectorAll('[data-snote]').forEach((i) => i.addEventListener('input', () => { state.slots[Number(i.dataset.snote)].note = i.value; touch(); }));
    root.querySelectorAll('[data-sdel]').forEach((b) => b.addEventListener('click', () => {
      const s = state.slots[Number(b.dataset.sdel)];
      state.slots = state.slots.filter((x) => x !== s);
      for (const d of state.dishes) d.slots = d.slots.filter((id) => id !== s.id);
      for (const wk of state.weeks) for (const day of Object.values(wk.days)) delete day[s.id];
      touch(); draw();
    }));
    root.querySelectorAll('[data-builder]').forEach((b) => b.addEventListener('click', () => openPlanBuilder(user, b.dataset.builder, {
      onPlan: (p) => { state = p; dirty = true; weekTab = 0; openDay = null; draw(); toast('Revisá el plan y tocá Guardar plan.'); },
    })));
    $('#slot-add').addEventListener('click', () => { state.slots.push({ id: newMealId('s'), name: 'Colación', time: '', note: '' }); touch(); draw(); setTimeout(() => root.querySelector(`[data-sname="${state.slots.length - 1}"]`)?.select(), 50); });
    $('#dish-add').addEventListener('click', () => editDish(null));
    root.querySelectorAll('[data-dish]').forEach((b) => b.addEventListener('click', () => editDish(dishById(state, b.dataset.dish))));
    root.querySelectorAll('[data-weeks]').forEach((b) => b.addEventListener('click', () => {
      const k = Math.min(MAX_WEEKS, Math.max(1, state.weeks.length + Number(b.dataset.weeks)));
      if (k === state.weeks.length) return;
      const cur = weekIndexFor(state, new Date());
      // Una semana nueva arranca como copia de la primera, para cambiar solo lo distinto.
      while (state.weeks.length < k) state.weeks.push({ name: weekName(state.weeks.length), days: structuredClone(state.weeks[0].days) });
      state.weeks = state.weeks.slice(0, k);
      setCurrentWeek(state, Math.min(cur, k - 1));
      weekTab = Math.min(k > 1 && Number(b.dataset.weeks) > 0 ? k - 1 : weekTab, k - 1);
      touch(); draw();
    }));
    root.querySelectorAll('[data-current]').forEach((b) => b.addEventListener('click', () => { setCurrentWeek(state, Number(b.dataset.current)); touch(); draw(); }));
    root.querySelectorAll('[data-wtab]').forEach((b) => b.addEventListener('click', () => { weekTab = Number(b.dataset.wtab); draw(); }));
    root.querySelectorAll('[data-dayplan]').forEach((el) => el.addEventListener('toggle', () => { if (el.open) openDay = Number(el.dataset.dayplan); else if (openDay === Number(el.dataset.dayplan)) openDay = null; }));
    root.querySelectorAll('[data-cell]').forEach((b) => b.addEventListener('click', () => {
      const di = Number(b.dataset.cell);
      openDay = di;
      pickCell(w, di, state.slots.find((s) => s.id === b.dataset.slot));
    }));
    root.querySelectorAll('[data-tday]').forEach((b) => b.addEventListener('click', async () => {
      const i = Number(b.dataset.tday);
      const picked = await pickOption({ title: 'Día de la tarea', value: state.tasks[i].day, options: DAY_KEYS.map((k, j) => ({ value: k, label: DAY_NAMES[j] })) });
      if (!picked) return;
      state.tasks[i].day = picked; touch(); draw();
    }));
    root.querySelectorAll('[data-ttext]').forEach((i) => i.addEventListener('input', () => { state.tasks[Number(i.dataset.ttext)].text = i.value; touch(); }));
    root.querySelectorAll('[data-tdel]').forEach((b) => b.addEventListener('click', () => { state.tasks.splice(Number(b.dataset.tdel), 1); touch(); draw(); }));
    $('#task-add').addEventListener('click', () => { state.tasks.push({ day: 'domingo', text: '' }); touch(); draw(); setTimeout(() => root.querySelector(`[data-ttext="${state.tasks.length - 1}"]`)?.focus(), 50); });
    $('#tips').addEventListener('input', (e) => { state.tips = e.target.value.split('\n').map((t) => t.trim()).filter(Boolean); touch(); });
    $('#save').addEventListener('click', () => save());
    $('#plan-del')?.addEventListener('click', () => {
      const sheet = openSheet(`<h2 id="del-title">¿Borrar el plan de comidas?</h2>
        <p>Se borran los momentos del día, las opciones y la semana. Lo que ya marcaste como comido queda en el historial. No se puede deshacer.</p>
        <div class="guide-actions"><button type="button" class="btn btn-primary btn-block danger-fill" data-a="del">Borrar el plan</button>
        <button type="button" class="btn btn-ghost btn-block" data-a="no">Cancelar</button></div>`, { labelledBy: 'del-title' });
      sheet.el.addEventListener('click', async (e) => {
        const a = e.target.closest('[data-a]')?.dataset.a;
        if (!a) return;
        sheet.close();
        if (a !== 'del') return;
        await deleteMealPlan(user.id);
        dirty = false; saved = null;
        toast('Borraste el plan de comidas.');
        location.hash = '#/comidas';
      });
    });
  }

  draw();
  const offGuard = setLeaveGuard(resolveUnsaved);
  return () => {
    offGuard();
    if (dirty && saved) save({ leave: false });
  };
}
