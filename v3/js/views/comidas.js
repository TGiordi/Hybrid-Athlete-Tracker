// Comidas: qué toca en cada momento del día, cómo se prepara y qué dejar listo de antes.
import { esc, toast, TOOLS_BTN } from '../ui.js';
import { DAY_KEYS, DAY_NAMES, DAY_SHORT, MONTHS, dayIndex } from '../data.js';
import {
  loadMealPlan, dayMeals, prepFor, weekIndexFor, dishById, loadMealLogs, saveMealLog,
  getPrepDone, setPrepDone, formatIngredient, PREP_WHEN, mondayOf, saveMealPlan, setMealsDisabled, localMealLogs, addDays,
} from '../meals.js';
import { openSheet } from './status.js';
import { pickOption } from './picker.js';
import { tap } from '../native.js';
import { dishNutrition, fmtKcal } from '../nutrition.js';
import { openMealCoach, askRecipe, COACH_ICON } from './mealcoach.js';
import { loadReminderSettings, reminderLogs, setReminderDone, customFor } from '../reminders.js';

const ICO = {
  check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"></path></svg>',
  swap: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7h11l-3-3M17 17H6l3 3"></path></svg>',
  bell: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z"></path><path d="M10 20.5a2 2 0 0 0 4 0"></path></svg>',
  cart: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 4h2.5l2.2 10.5h10.6L20.5 7H7"></path><circle cx="9.5" cy="19" r="1.5"></circle><circle cx="17" cy="19" r="1.5"></circle></svg>',
  edit: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z"></path><path d="M13.5 6.5l4 4"></path></svg>',
  clock: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"></circle><path d="M12 7.5V12l3 2"></path></svg>',
  moon: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"></path></svg>',
};

let selectedDay = null; // 0-6, se mantiene mientras la app está abierta

const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

export async function renderComidas(root, { user }) {
  const today = new Date();
  const todayIdx = dayIndex(today);
  if (selectedDay === null) selectedDay = todayIdx;
  const monday = mondayOf(today);

  root.innerHTML = '<p class="muted" aria-busy="true">Cargando tus comidas…</p>';
  let plan;
  try {
    plan = await loadMealPlan(user.id);
  } catch {
    root.innerHTML = `<div class="card pad"><h2 class="h2">No se pudieron cargar tus comidas</h2>
      <p class="muted">Revisá la conexión. Cuando se cargan una vez, quedan guardadas en el celular para usarlas sin señal.</p>
      <button type="button" class="btn btn-outline" id="retry">Probar de nuevo</button></div>`;
    root.querySelector('#retry').addEventListener('click', () => renderComidas(root, { user }));
    return;
  }

  if (!plan || plan.disabled) { drawWelcome(); return; }

  let alive = true;
  let tipsOpen = false;

  function drawWelcome() {
    root.innerHTML = `
      <header class="view-header"><h1 class="h1 grow">Comidas</h1>${TOOLS_BTN}</header>
      <section class="section card pad meals-intro">
        <h2 class="h2">Todo lo que comés, en un solo lugar</h2>
        <p>Qué te toca en cada momento del día, qué lleva cada comida y cómo se hace, y qué tenés que dejar listo de antes.</p>
        <p class="strong">¿Ya tenés un plan de alimentación?</p>
        <a class="btn btn-primary btn-block" href="#/plan-comidas?nuevo=tengo">Sí, quiero cargarlo</a>
        <a class="btn btn-outline btn-block" href="#/plan-comidas?nuevo=armar">No, quiero armarlo</a>
        <button type="button" class="btn btn-ghost btn-block" id="no-meals">No quiero usar esta sección</button>
      </section>`;
    root.querySelector('#no-meals').addEventListener('click', async () => {
      await setMealsDisabled(user.id, true);
      toast('Listo, ocultamos Comidas. La podés volver a mostrar desde Herramientas.');
      location.hash = '#/hoy';
    });
  }

  async function draw() {
    const date = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + selectedDay);
    const isToday = sameDay(date, today);
    const isPast = date < new Date(today.getFullYear(), today.getMonth(), today.getDate());
    const [logs, prepDone, remSettings, remLogs, tomorrowLogs] = await Promise.all([
      loadMealLogs(user.id, date), getPrepDone(user.id, date),
      loadReminderSettings(user.id).catch(() => null), reminderLogs(user.id, date).catch(() => ({})),
      localMealLogs(user.id, addDays(date, 1)).catch(() => ({})),
    ]);
    const rems = remSettings ? customFor(remSettings, date) : [];
    if (!alive) return;
    const meals = dayMeals(plan, date, logs);
    const prep = prepFor(plan, date, tomorrowLogs);
    const weekName = plan.weeks.length > 1 ? plan.weeks[weekIndexFor(plan, date)].name : '';
    const canTick = isToday || isPast;
    const doneCount = meals.filter((m) => m.done).length;
    // Calorías: por porción de cada comida; lo que no tiene comida elegida (o es texto libre) no suma.
    const nut = meals.map((m) => (m.dish ? dishNutrition(m.dish) : null));
    const dayKcal = nut.reduce((a, n) => a + (n?.kcal || 0), 0);
    const dayProt = nut.reduce((a, n) => a + (n?.protein || 0), 0);
    const eaten = meals.reduce((a, m, i) => a + (m.done ? (m.dish ? (nut[i]?.kcal || 0) : 0) : 0), 0);
    const notCounted = meals.filter((m) => !m.dish).length;

    const days = DAY_KEYS.map((k, i) => {
      const d = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i);
      return `<button type="button" class="day${i === todayIdx ? ' is-today' : ''}" data-day="${i}" aria-pressed="${i === selectedDay}" aria-label="${DAY_NAMES[i]} ${d.getDate()}${i === todayIdx ? ', hoy' : ''}">
        <span class="day-short">${DAY_SHORT[i]}</span><span class="day-num">${d.getDate()}</span><span class="day-dot on"></span></button>`;
    }).join('');

    const optionsFor = (m) => plan.dishes.filter((x) => x.slots.includes(m.slot.id) && x.id !== m.dish?.id);
    const mealRows = meals.map((m, i) => {
      const title = m.dish ? m.dish.name : (m.text || 'Elegí qué comés');
      const notes = [];
      if (m.leftover) notes.push('Es lo que sobró de ayer: solo calentalo');
      if (m.cookDouble) notes.push(`Hacé ${Math.max(2, m.dish.portions)} porciones: lo que sobra es para mañana`);
      if (m.chosen) notes.push('Lo cambiaste para este día');
      if (m.slot.note) notes.push(m.slot.note);
      const sub = m.dish && !m.leftover ? m.dish.ingredients.slice(0, 4).map(formatIngredient).join(', ') + (m.dish.ingredients.length > 4 ? '…' : '') : '';
      return `
        <li class="meal-row${m.done ? ' is-done' : ''}">
          <button type="button" class="meal-main" data-meal="${i}" aria-label="${esc(`${m.slot.name}: ${title}. Ver detalle`)}">
            <span class="meal-when">${m.slot.time ? `<span class="meal-time">${esc(m.slot.time)}</span>` : ''}<span>${esc(m.slot.name)}</span>${nut[i]?.kcal ? `<span class="meal-kcal">≈ ${esc(fmtKcal(nut[i].kcal))}</span>` : ''}</span>
            <span class="meal-name${m.dish || m.text ? '' : ' muted'}">${esc(title)}</span>
            ${sub ? `<span class="meal-sub">${esc(sub)}</span>` : ''}
            ${notes.map((n) => `<span class="meal-note">${esc(n)}</span>`).join('')}
          </button>
          ${optionsFor(m).length ? `<button type="button" class="meal-swap" data-swap="${i}" aria-label="${esc(`${m.dish ? 'Cambiar' : 'Elegir'} ${m.slot.name.toLowerCase()}`)}">${ICO.swap}<span>${m.dish ? 'Cambiar' : 'Elegir'}</span></button>` : ''}
          ${canTick && (m.dish || m.text) ? `<button type="button" class="meal-tick" data-tick="${i}" aria-pressed="${m.done}" aria-label="${m.done ? 'Desmarcar' : 'Marcar como comida'}: ${esc(m.slot.name)}"><span class="tick">${ICO.check}</span></button>` : ''}
        </li>`;
    }).join('');

    const prepRows = prep.map((p) => `
      <button type="button" class="warm-item" data-prep="${esc(p.key)}" aria-pressed="${Boolean(prepDone[p.key])}">
        <span class="tick">${ICO.check}</span>
        <span class="prep-text"><span>${esc(p.dishId ? `${p.title}${p.text ? `: ${p.text}` : ''}` : p.title)}</span>${p.dishId ? `<span class="muted small">Para ${esc(p.slot.toLowerCase())} de mañana</span>` : ''}</span>
      </button>`).join('');

    const label = `${isToday ? 'Hoy, ' : ''}${DAY_NAMES[selectedDay].toLowerCase()} ${date.getDate()} de ${MONTHS[date.getMonth()]}`;
    root.innerHTML = `
      <header class="view-header"><h1 class="h1 grow">Comidas</h1><a class="icon-btn round" href="#/avisos" aria-label="Avisos">${ICO.bell}</a>${TOOLS_BTN}</header>
      <div class="two meals-actions">
        <a class="btn btn-outline" href="#/compras">${ICO.cart}Compras</a>
        <a class="btn btn-outline" href="#/plan-comidas">${ICO.edit}Editar plan</a>
      </div>
      <nav class="week section" aria-label="Días de la semana">${days}</nav>
      <section class="section">
        <div class="row-between"><h2 class="h2">${esc(label.charAt(0).toUpperCase() + label.slice(1))}</h2>
          <span class="muted small">${weekName ? esc(weekName) : ''}${weekName && canTick ? ', ' : ''}${canTick ? `${doneCount} de ${meals.length}` : ''}</span></div>
        ${dayKcal ? `<p class="day-kcal"><strong>≈ ${esc(fmtKcal(dayKcal))}</strong> y ${dayProt} g de proteína en el día${canTick ? `. Comiste ≈ ${esc(fmtKcal(eaten))}` : ''}${notCounted ? `<span class="muted small">Sin contar ${notCounted === 1 ? 'una comida' : `${notCounted} comidas`} sin opción elegida.</span>` : ''}</p>` : ''}
        ${meals.length ? `<ul class="meal-list">${mealRows}</ul>` : '<p class="muted">Tu plan no tiene momentos del día. Agregalos en Editar plan.</p>'}
      </section>
      ${rems.length ? `<section class="section card pad warm rem-today">
        <div class="row-between"><h2 class="h2">Recordatorios</h2><span class="muted small">${rems.filter((r) => remLogs[r.id]).length} de ${rems.length}</span></div>
        ${rems.map((r) => `<button type="button" class="warm-item" data-rem="${esc(r.id)}" aria-pressed="${Boolean(remLogs[r.id])}" ${canTick ? '' : 'disabled'}>
          <span class="tick">${ICO.check}</span><span class="prep-text"><span>${esc(r.title)}</span><span class="muted small">${esc(r.time)}${r.note ? `, ${esc(r.note)}` : ''}</span></span></button>`).join('')}
      </section>` : ''}
      <button type="button" class="btn btn-outline btn-block coach-btn section" id="ask-coach">${COACH_ICON}Preguntale al coach</button>
      ${prep.length ? `<section class="section card pad warm">
        <div class="row-between"><h2 class="h2">Para dejar listo ${isToday ? 'hoy' : 'este día'}</h2><span class="muted small">${prep.filter((p) => prepDone[p.key]).length} de ${prep.length}</span></div>
        ${prepRows}
      </section>` : ''}
      <details class="section card tips"${tipsOpen ? ' open' : ''}>
        <summary><span class="h2">Consejos de tu plan</span><svg class="ico chev-d" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"></path></svg></summary>
        <div class="tips-body">
          ${plan.tips.length ? `<ul>${plan.tips.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : '<p class="muted">Todavía no tenés consejos. Agregá los que te sirvan tener a mano.</p>'}
          <button type="button" class="btn btn-outline" id="tips-edit">${ICO.edit}Editar consejos</button>
        </div>
      </details>`;
    root.querySelector('.tips').addEventListener('toggle', (e) => { tipsOpen = e.target.open; });
    root.querySelector('#tips-edit').addEventListener('click', editTips);

    root.querySelectorAll('[data-day]').forEach((b) => b.addEventListener('click', () => { selectedDay = Number(b.dataset.day); draw(); }));
    root.querySelectorAll('[data-tick]').forEach((b) => b.addEventListener('click', async () => {
      const i = Number(b.dataset.tick);
      const m = meals[i];
      await saveMealLog(user.id, date, m.slot.id, { done: !m.done, dish_id: m.dish?.id ?? null, dish_name: m.dish?.name ?? m.text ?? null, kcal: nut[i]?.kcal ?? null, protein: nut[i]?.protein ?? null });
      tap('LIGHT');
      draw();
    }));
    root.querySelectorAll('[data-meal]').forEach((b) => b.addEventListener('click', () => openMeal(meals[Number(b.dataset.meal)], date, canTick)));
    root.querySelectorAll('[data-swap]').forEach((b) => b.addEventListener('click', () => swapMeal(meals[Number(b.dataset.swap)], date)));
    root.querySelectorAll('[data-rem]').forEach((b) => b.addEventListener('click', async () => {
      await setReminderDone(user.id, date, b.dataset.rem, !remLogs[b.dataset.rem]);
      tap('LIGHT');
      draw();
    }));
    root.querySelector('#ask-coach').addEventListener('click', () => openMealCoach(user, () => plan, { onPlanChange: planChanged }));
    root.querySelectorAll('[data-prep]').forEach((b) => b.addEventListener('click', async () => {
      const next = { ...prepDone, [b.dataset.prep]: !prepDone[b.dataset.prep] };
      await setPrepDone(user.id, date, next);
      tap('LIGHT');
      draw();
    }));
  }

  // Detalle de una comida: qué lleva, cómo se hace, y cambiarla por otra opción del mismo momento.
  function openMeal(m, date, canTick) {
    const d = m.dish;
    const n = d ? dishNutrition(d) : null;
    let portions = d ? d.portions : 1;
    const scaled = (x) => (x.qty == null ? x : { ...x, qty: Math.round(((x.qty * portions) / d.portions) * 10) / 10 });
    const options = plan.dishes.filter((x) => x.slots.includes(m.slot.id) && x.id !== d?.id);
    const sheet = openSheet(`
      <p class="muted small">${esc(m.slot.name)}${m.slot.time ? `, ${esc(m.slot.time)}` : ''}</p>
      <h2 id="meal-title">${esc(d ? d.name : (m.text || 'Sin definir'))}</h2>
      ${m.leftover ? '<p class="side-note"><strong>Sobró de ayer</strong><span>Es lo que cocinaste de más el día anterior. Solo calentalo.</span></p>' : ''}
      ${m.cookDouble ? `<p class="side-note"><strong>Hacé ${Math.max(2, d.portions)} porciones</strong><span>Lo que sobra es para mañana.</span></p>` : ''}
      ${d ? `
        ${n?.kcal ? `<p class="meal-nut"><strong>≈ ${esc(fmtKcal(n.kcal))}</strong> y ${n.protein} g de proteína por porción${n.manual ? '' : '<span class="muted small"> (aproximado)</span>'}</p>` : ''}
        ${d.ingredients.length ? `<div class="row-between"><h3 class="h3">Qué lleva</h3>
          <div class="stepper-row inline por-step" role="group" aria-label="Porciones"><button type="button" class="btn step sm" data-por="-1" aria-label="Una porción menos">−</button><span class="small" id="por-txt"></span><button type="button" class="btn step sm" data-por="1" aria-label="Una porción más">+</button></div></div>
          <ul class="ing-list" id="ing-list"></ul>
          ${n?.missing?.length && !n.manual ? `<p class="muted small">No suman a las calorías porque no tienen cantidad: ${esc(n.missing.join(', ').toLowerCase())}.</p>` : ''}` : ''}
        ${d.steps.length ? `<h3 class="h3">Cómo se hace</h3><ol class="step-list">${d.steps.map((x) => `<li>${esc(x)}</li>`).join('')}</ol>` : ''}
        ${d.prep ? `<p class="side-note"><strong>Se prepara ${esc(PREP_WHEN[d.prep.when] || 'antes')}</strong>${d.prep.text ? `<span>${esc(d.prep.text)}</span>` : ''}</p>` : ''}
        ${d.note ? `<p class="muted">${esc(d.note)}</p>` : ''}` : (m.text ? '' : '<p class="muted">Para este momento no hay nada definido. Elegí una de tus opciones.</p>')}
      <div class="guide-actions">
        ${canTick && (d || m.text) ? `<button type="button" class="btn btn-primary btn-block" data-a="done">${m.done ? 'Desmarcar' : 'Ya la comí'}</button>` : ''}
        ${options.length ? `<button type="button" class="btn btn-outline btn-block" data-a="swap">${d ? 'Cambiar por otra opción' : 'Elegir una opción'}</button>` : ''}
        ${m.chosen ? '<button type="button" class="btn btn-outline btn-block" data-a="reset">Volver a la del plan</button>' : ''}
        ${d && !d.steps.length && d.ingredients.length ? `<button type="button" class="btn btn-outline btn-block coach-btn" data-a="recipe">${COACH_ICON}Que el coach me diga cómo hacerla</button>` : ''}
        ${d ? `<button type="button" class="btn btn-outline btn-block coach-btn" data-a="ask">${COACH_ICON}Preguntarle al coach por esta comida</button>` : ''}
        <button type="button" class="btn btn-ghost btn-block" data-a="close">Cerrar</button>
      </div>`, { labelledBy: 'meal-title' });
    const drawIng = () => {
      const ul = sheet.el.querySelector('#ing-list');
      if (!ul) return;
      ul.innerHTML = d.ingredients.map((x) => `<li>${esc(formatIngredient(scaled(x)))}</li>`).join('');
      sheet.el.querySelector('#por-txt').textContent = `${portions} ${portions === 1 ? 'porción' : 'porciones'}`;
      sheet.el.querySelector('[data-por="-1"]').disabled = portions <= 1;
    };
    drawIng();
    sheet.el.querySelectorAll('[data-por]').forEach((b) => b.addEventListener('click', () => { portions = Math.min(12, Math.max(1, portions + Number(b.dataset.por))); drawIng(); }));
    sheet.el.addEventListener('click', async (e) => {
      const a = e.target.closest('[data-a]')?.dataset.a;
      if (!a) return;
      if (a === 'close') { sheet.close(); return; }
      if (a === 'done') {
        await saveMealLog(user.id, date, m.slot.id, { done: !m.done, dish_id: d?.id ?? null, dish_name: d?.name ?? m.text ?? null, kcal: n?.kcal ?? null, protein: n?.protein ?? null });
        sheet.close(); draw(); return;
      }
      if (a === 'reset') {
        const base = m.entry?.dish ? dishById(plan, m.entry.dish) : null;
        await saveMealLog(user.id, date, m.slot.id, { dish_id: base?.id ?? null, dish_name: base?.name ?? null });
        sheet.close(); draw(); return;
      }
      if (a === 'swap') { sheet.close(); swapMeal(m, date); }
      if (a === 'recipe') { sheet.close(); askRecipe(user, () => plan, d, { onSaved: planChanged }); }
      if (a === 'ask') { sheet.close(); openMealCoach(user, () => plan, { prefill: `Sobre ${d.name}: `, onPlanChange: planChanged }); }
    });
  }

  function planChanged(next) { if (next) plan = next; draw(); }

  // Cambiar la comida de ese día por otra opción del mismo momento. El plan no cambia.
  async function swapMeal(m, date) {
    const options = plan.dishes.filter((x) => x.slots.includes(m.slot.id) && x.id !== m.dish?.id);
    const picked = await pickOption({ title: `${m.slot.name}: elegí otra opción`, options: options.map((x) => ({ value: x.id, label: x.name, meta: x.ingredients.slice(0, 3).map(formatIngredient).join(', ') })) });
    if (!picked) return;
    const dish = dishById(plan, picked);
    await saveMealLog(user.id, date, m.slot.id, { dish_id: dish.id, dish_name: dish.name });
    toast(`${m.slot.name}: ${dish.name}. Tu plan no cambia.`);
    draw();
  }

  function editTips() {
    const sheet = openSheet(`<h2 id="tips-title">Consejos de tu plan</h2>
      <label class="field">Uno por renglón<textarea class="input" id="tips-in" rows="8">${esc(plan.tips.join('\n'))}</textarea></label>
      <div class="guide-actions"><button type="button" class="btn btn-primary btn-block" data-a="ok">Guardar consejos</button>
      <button type="button" class="btn btn-ghost btn-block" data-a="no">Cancelar</button></div>`, { labelledBy: 'tips-title' });
    sheet.el.addEventListener('click', async (e) => {
      const a = e.target.closest('[data-a]')?.dataset.a;
      if (!a) return;
      if (a === 'ok') {
        plan.tips = sheet.el.querySelector('#tips-in').value.split('\n').map((t) => t.trim()).filter(Boolean);
        plan = await saveMealPlan(user.id, plan);
        toast('Consejos guardados.');
        tipsOpen = true;
      }
      sheet.close();
      if (a === 'ok') draw();
    });
  }

  await draw();
  return () => { alive = false; };
}
