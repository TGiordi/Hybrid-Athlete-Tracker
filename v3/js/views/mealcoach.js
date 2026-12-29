// Coach de alimentación: chat con el plan de comidas como contexto, armar una comida con lo que hay,
// escribir los pasos de una receta y armar u ordenar un plan entero.
import { esc, toast } from '../ui.js';
import { kvGet, kvSet } from '../store.js';
import { DAY_KEYS, DAY_NAMES, dayIndex, loadAthleteProfile } from '../data.js';
import {
  dayMeals, loadMealLogs, saveMealPlan, normalizePlan, blankPlan, newMealId, parseIngredient, formatIngredient, setCurrentWeek,
} from '../meals.js';
import { dishNutrition, fmtKcal, norm } from '../nutrition.js';
import { callCoach, miniMarkdown, profileText, contextText } from './coach.js';
import { openSheet } from './status.js';

const MAX_MSGS = 30;
const SPARK = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l1.8 4.6L18.5 9l-4.7 1.4L12 15l-1.8-4.6L5.5 9l4.7-1.4z"></path><path d="M18 15l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z"></path></svg>';
export const COACH_ICON = SPARK;

const creditsToast = (remaining) => { if (remaining !== undefined && remaining !== '∞') toast(`Te quedan ${remaining} créditos del coach.`); };

// JSON que devuelve el coach (a veces viene entre ``` ```).
function parseJson(text) {
  const t = String(text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/```$/, '').trim();
  try { return JSON.parse(t); } catch { /* sigue */ }
  const m = t.match(/[[{][\s\S]*[\]}]/);
  if (m) { try { return JSON.parse(m[0]); } catch { /* nada */ } }
  throw new Error('El coach respondió algo que no se pudo leer. Probá de nuevo.');
}

// ---------- Contexto ----------
export async function mealContext(userId, plan) {
  const parts = [];
  try { const base = await contextText(userId, { meals: false }); if (base) parts.push(base); } catch { /* sin datos */ }
  if (!plan || plan.disabled) { parts.push('Todavía no cargó un plan de comidas.'); return parts.join(' '); }
  const today = new Date();
  parts.push(`Momentos del día: ${plan.slots.map((s) => `${s.name}${s.time ? ` (${s.time})` : ''}`).join(', ')}.`);
  try {
    const logs = await loadMealLogs(userId, today);
    const meals = dayMeals(plan, today, logs);
    let total = 0;
    const lines = meals.map((m) => {
      const n = m.dish ? dishNutrition(m.dish) : null;
      total += n?.kcal || 0;
      const what = m.dish ? `${m.dish.name}${m.leftover ? ' (lo que sobró de ayer)' : ''}${n?.kcal ? `, unas ${n.kcal} kcal y ${n.protein} g de proteína` : ''}` : (m.text || 'sin elegir');
      return `${m.slot.name}: ${what}${m.done ? ' (ya la comió)' : ''}`;
    });
    parts.push(`Comidas de hoy (${DAY_NAMES[dayIndex(today)]}): ${lines.join('; ')}. Total del día: unas ${total} kcal.`);
  } catch { /* sin registro */ }
  const opts = plan.slots.map((s) => {
    const list = plan.dishes.filter((d) => d.slots.includes(s.id));
    if (!list.length) return '';
    return `${s.name}: ${list.map((d) => { const n = dishNutrition(d); return `${d.name}${n.kcal ? ` (${n.kcal} kcal, ${n.protein} g prot.)` : ''}`; }).join(', ')}`;
  }).filter(Boolean);
  if (opts.length) parts.push(`Opciones de su plan por momento: ${opts.join('. ')}.`);
  if (plan.tips.length) parts.push(`Consejos de su plan: ${plan.tips.slice(0, 6).join(' ')}`);
  return parts.join(' ').slice(0, 3400);
}

// ---------- Chat ----------
export function openMealCoach(user, getPlan, { prefill = '', onPlanChange } = {}) {
  const key = `coach_comidas_${user.id}`;
  let msgs = [];
  let busy = false;
  const sheet = openSheet(`
    <h2 id="mc-title">Coach de alimentación</h2>
    <div class="mc-head"><p class="muted small">Conoce tu plan, lo que comiste hoy y tu entrenamiento. Cada pregunta usa 1 crédito.</p>
      <button type="button" class="link-btn small" id="mc-clear">Empezar de nuevo</button></div>
    <div class="mc-msgs" id="mc-msgs" aria-live="polite"></div>
    <div class="chips mc-chips" id="mc-chips">
      <button type="button" class="chip" data-q="¿Qué me conviene comer antes de entrenar hoy?">Antes de entrenar</button>
      <button type="button" class="chip" data-q="No tengo ">Me falta un ingrediente</button>
      <button type="button" class="chip" data-q="¿Estoy comiendo suficiente proteína para ganar músculo?">¿Llego con la proteína?</button>
      <button type="button" class="chip" data-dish>Armar una comida con lo que tengo</button>
    </div>
    <form class="mc-form" id="mc-form">
      <textarea class="input" id="mc-in" rows="2" placeholder="Preguntale lo que quieras sobre tus comidas" aria-label="Tu pregunta">${esc(prefill)}</textarea>
      <button type="submit" class="btn btn-primary" id="mc-send">Enviar</button>
    </form>`, { labelledBy: 'mc-title' });
  const $ = (s) => sheet.el.querySelector(s);

  function drawMsgs() {
    $('#mc-msgs').innerHTML = msgs.map((m) => `<div class="bubble-msg ${m.role === 'user' ? 'me' : 'coach'}">${m.role === 'user' ? `<p>${esc(m.text)}</p>` : miniMarkdown(m.text)}</div>`).join('')
      + (busy ? '<div class="bubble-msg coach"><p class="muted">Pensando…</p></div>' : '');
    $('#mc-chips').hidden = msgs.length > 0;
    const box = $('#mc-msgs');
    box.scrollTop = box.scrollHeight;
  }

  async function send(text) {
    if (busy || !text.trim()) return;
    msgs.push({ role: 'user', text: text.trim() });
    busy = true; $('#mc-in').value = ''; $('#mc-send').disabled = true;
    drawMsgs();
    try {
      const history = msgs.slice(-MAX_MSGS).map((m) => ({ role: m.role === 'user' ? 'user' : 'model', parts: [{ text: m.text }] }));
      const { text: answer, remaining } = await callCoach({ action: 'meal_chat', history, context: await mealContext(user.id, getPlan()) });
      msgs.push({ role: 'coach', text: answer || 'No me llegó la respuesta. Probá de nuevo.' });
      creditsToast(remaining);
    } catch (err) {
      msgs.pop();
      $('#mc-in').value = text;
      toast(err.message || 'No se pudo hablar con el coach.');
    } finally {
      busy = false; $('#mc-send').disabled = false;
      msgs = msgs.slice(-MAX_MSGS);
      kvSet(key, msgs).catch(() => {});
      drawMsgs();
    }
  }

  $('#mc-form').addEventListener('submit', (e) => { e.preventDefault(); send($('#mc-in').value); });
  $('#mc-in').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && window.matchMedia('(pointer: fine)').matches) { e.preventDefault(); send($('#mc-in').value); } });
  sheet.el.querySelectorAll('[data-q]').forEach((b) => b.addEventListener('click', () => {
    const q = b.dataset.q;
    if (q.endsWith(' ')) { $('#mc-in').value = q; $('#mc-in').focus(); return; }
    send(q);
  }));
  $('[data-dish]').addEventListener('click', () => { sheet.close(); openDishBuilder(user, getPlan, { onAdded: onPlanChange }); });
  $('#mc-clear').addEventListener('click', () => { msgs = []; kvSet(key, msgs).catch(() => {}); drawMsgs(); });
  kvGet(key).then((saved) => { msgs = Array.isArray(saved) ? saved : []; drawMsgs(); if (prefill) $('#mc-in').focus(); }).catch(() => drawMsgs());
}

// ---------- Una comida con lo que hay ----------
export function openDishBuilder(user, getPlan, { slotId = '', onAdded } = {}) {
  const plan = getPlan();
  let slot = slotId || plan.slots[0]?.id || '';
  const sheet = openSheet(`
    <h2 id="db-title">Una comida con lo que tenés</h2>
    <label class="field">¿Qué tenés para cocinar?<textarea class="input" id="db-have" rows="3" placeholder="Ej.: arroz, 3 huevos, zapallito y queso"></textarea></label>
    <span class="field-label" id="db-slot-title">¿Para qué momento?</span>
    <div class="chips" role="radiogroup" aria-labelledby="db-slot-title">${plan.slots.map((s) => `<button type="button" class="chip" role="radio" data-slot="${esc(s.id)}" aria-checked="${s.id === slot}">${esc(s.name)}</button>`).join('')}</div>
    <div id="db-out"></div>
    <div class="guide-actions" id="db-actions">
      <button type="button" class="btn btn-primary btn-block coach-btn" data-a="ask">${SPARK}Pedirle una comida al coach (1 crédito)</button>
      <button type="button" class="btn btn-ghost btn-block" data-a="close">Cerrar</button>
    </div>`, { labelledBy: 'db-title' });
  const $ = (s) => sheet.el.querySelector(s);
  let dish = null;
  sheet.el.querySelectorAll('[data-slot]').forEach((b) => b.addEventListener('click', () => { slot = b.dataset.slot; sheet.el.querySelectorAll('[data-slot]').forEach((x) => x.setAttribute('aria-checked', String(x === b))); }));

  function drawResult() {
    const n = dishNutrition(dish);
    $('#db-out').innerHTML = `<div class="card pad coach-result">
      <h3 class="h3">${esc(dish.name)}</h3>
      ${n.kcal ? `<p class="small">≈ ${esc(fmtKcal(n.kcal))} y ${n.protein} g de proteína por porción</p>` : ''}
      ${dish.note ? `<p class="muted small">${esc(dish.note)}</p>` : ''}
      <ul class="ing-list">${dish.ingredients.map((x) => `<li>${esc(formatIngredient(x))}</li>`).join('')}</ul>
      ${dish.steps.length ? `<ol class="step-list">${dish.steps.map((x) => `<li>${esc(x)}</li>`).join('')}</ol>` : ''}
    </div>`;
    $('#db-actions').innerHTML = `
      <button type="button" class="btn btn-primary btn-block" data-a="add">Agregar a mis opciones</button>
      <button type="button" class="btn btn-outline btn-block" data-a="ask">Pedir otra (1 crédito)</button>
      <button type="button" class="btn btn-ghost btn-block" data-a="close">Cerrar</button>`;
  }

  sheet.el.addEventListener('click', async (e) => {
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (!a) return;
    if (a === 'close') { sheet.close(); return; }
    if (a === 'add') {
      const p = getPlan();
      p.dishes.push({ ...dish, id: newMealId('d'), slots: [slot] });
      const savedPlan = await saveMealPlan(user.id, p);
      toast(`Agregaste "${dish.name}" a tus opciones.`);
      sheet.close();
      if (onAdded) onAdded(savedPlan);
      return;
    }
    if (a === 'ask') {
      const have = $('#db-have').value.trim();
      if (!have) { toast('Contale al coach qué tenés para cocinar.'); $('#db-have').focus(); return; }
      const btn = e.target.closest('[data-a]');
      btn.disabled = true; btn.textContent = 'El coach está armando la comida…';
      try {
        const slotName = getPlan().slots.find((s) => s.id === slot)?.name || '';
        const { text, remaining } = await callCoach({ action: 'meal_dish', have, slot: slotName, context: await mealContext(user.id, getPlan()) });
        const raw = parseJson(text);
        dish = {
          name: String(raw.name || 'Comida del coach').slice(0, 80),
          ingredients: (raw.ingredients || []).map((x) => parseIngredient(String(x))).filter(Boolean),
          steps: (raw.steps || []).map(String).filter(Boolean),
          portions: Math.max(1, Number(raw.portions) || 1),
          prep: null, note: String(raw.note || '').slice(0, 200), kcal: null, protein: null,
        };
        if (!dish.ingredients.length) throw new Error('El coach no propuso ingredientes. Probá de nuevo.');
        creditsToast(remaining);
        drawResult();
      } catch (err) {
        toast(err.message);
        btn.disabled = false; btn.innerHTML = `${SPARK}Pedirle una comida al coach (1 crédito)`;
      }
    }
  });
}

// ---------- Pasos de una receta ----------
export async function askRecipe(user, getPlan, dish, { onSaved } = {}) {
  const sheet = openSheet(`<h2 id="rc-title">${esc(dish.name)}</h2><p class="muted small">Cómo hacerla, según el coach</p><div id="rc-out"><p class="muted">El coach está escribiendo los pasos…</p></div>`, { labelledBy: 'rc-title' });
  const out = sheet.el.querySelector('#rc-out');
  try {
    const { text, remaining } = await callCoach({ action: 'meal_recipe', dish: { name: dish.name, portions: dish.portions, ingredients: dish.ingredients.map(formatIngredient) } });
    const raw = parseJson(text);
    const steps = (raw.steps || []).map(String).filter(Boolean);
    if (!steps.length) throw new Error('El coach no escribió los pasos. Probá de nuevo.');
    creditsToast(remaining);
    out.innerHTML = `<ol class="step-list">${steps.map((x) => `<li>${esc(x)}</li>`).join('')}</ol>${raw.tip ? `<p class="muted small">${esc(raw.tip)}</p>` : ''}
      <div class="guide-actions"><button type="button" class="btn btn-primary btn-block" data-a="save">Guardar los pasos en la opción</button>
      <button type="button" class="btn btn-ghost btn-block" data-a="close">Cerrar</button></div>`;
    out.addEventListener('click', async (e) => {
      const a = e.target.closest('[data-a]')?.dataset.a;
      if (!a) return;
      if (a === 'save') {
        const p = getPlan();
        const d = p.dishes.find((x) => x.id === dish.id);
        if (d) d.steps = steps;
        const savedPlan = await saveMealPlan(user.id, p);
        toast('Guardaste los pasos.');
        if (onSaved) onSaved(savedPlan);
      }
      sheet.close();
    });
  } catch (err) {
    out.innerHTML = `<p>${esc(err.message)}</p><div class="guide-actions"><button type="button" class="btn btn-ghost btn-block" data-a="close">Cerrar</button></div>`;
    out.querySelector('[data-a]').addEventListener('click', sheet.close);
  }
}

// ---------- Plan entero: armarlo o pasarlo de un texto ----------
const DAY_ALIASES = Object.fromEntries(DAY_KEYS.map((k) => [k, k]));
export function planFromCoach(raw) {
  const plan = blankPlan();
  const slots = (raw.slots || []).filter((s) => s && s.name).slice(0, 8).map((s) => ({
    id: newMealId('s'), name: String(s.name).slice(0, 40), time: /^\d{1,2}:\d{2}$/.test(String(s.time || '')) ? String(s.time).padStart(5, '0') : '', note: String(s.note || '').slice(0, 80),
  }));
  if (slots.length) plan.slots = slots;
  const slotId = (name) => plan.slots.find((s) => norm(s.name) === norm(name))?.id;
  plan.dishes = (raw.dishes || []).filter((d) => d && d.name).slice(0, 60).map((d) => ({
    id: newMealId('d'), name: String(d.name).slice(0, 80),
    slots: (d.slots || []).map(slotId).filter(Boolean),
    ingredients: (d.ingredients || []).map((x) => parseIngredient(String(x))).filter(Boolean),
    steps: (d.steps || []).map(String).filter(Boolean),
    portions: Math.max(1, Number(d.portions) || 1),
    prep: d.prep && ['noche', 'dia'].includes(d.prep.when) ? { when: d.prep.when, text: String(d.prep.text || '') } : null,
    note: '', kcal: null, protein: null,
  }));
  const dishId = (name) => plan.dishes.find((d) => norm(d.name) === norm(name))?.id;
  const weeks = (raw.weeks || []).slice(0, 8).map((w, i) => {
    const days = {};
    for (const [day, slotsOfDay] of Object.entries(w?.days || {})) {
      const k = DAY_ALIASES[norm(day)];
      if (!k || !slotsOfDay) continue;
      days[k] = {};
      for (const [sName, val] of Object.entries(slotsOfDay)) {
        const sid = slotId(sName);
        if (!sid || !val) continue;
        const v = String(val).trim();
        const left = v.match(/^sobra(?:\s+de\s+ayer)?\s*:\s*(.+)$/i);
        if (left && dishId(left[1])) days[k][sid] = { dish: dishId(left[1]), leftover: true };
        else if (dishId(v)) days[k][sid] = { dish: dishId(v) };
        else days[k][sid] = { text: v.slice(0, 60) };
      }
    }
    return { name: String(w?.name || '').slice(0, 30) || `Semana ${'ABCDEFGH'[i]}`, days };
  });
  if (weeks.length) plan.weeks = weeks;
  plan.tips = (raw.tips || []).map(String).filter(Boolean).slice(0, 12);
  const clean = normalizePlan(plan);
  clean.anchors = [];
  setCurrentWeek(clean, 0);
  return clean;
}

export function openPlanBuilder(user, mode, { onPlan } = {}) {
  const importing = mode === 'importar';
  const GOALS = [['musculo', 'Ganar músculo'], ['grasa', 'Bajar grasa'], ['mantener', 'Mantenerme'], ['sano', 'Comer más sano']];
  const COOK = [['poco', 'Lo mínimo'], ['normal', 'Normal'], ['mucho', 'Me gusta cocinar']];
  let goal = 'sano'; let cook = 'normal'; let mealsN = 4; let weeksN = 1;
  const sheet = openSheet(importing ? `
    <h2 id="pb-title">Pasar tu plan con el coach</h2>
    <p class="muted small">Pegá el texto de tu plan (por ejemplo, copiado de un PDF o de un mensaje). El coach lo ordena en momentos del día, opciones y semanas, sin cambiar las cantidades. Después lo revisás antes de guardarlo.</p>
    <label class="field">Tu plan<textarea class="input" id="pb-in" rows="9" placeholder="Desayuno: opción 1…"></textarea></label>
    <div id="pb-out"></div>
    <div class="guide-actions" id="pb-actions"><button type="button" class="btn btn-primary btn-block coach-btn" data-a="go">${SPARK}Ordenar mi plan (1 crédito)</button>
    <button type="button" class="btn btn-ghost btn-block" data-a="close">Cancelar</button></div>` : `
    <h2 id="pb-title">Armar tu plan con el coach</h2>
    <span class="field-label" id="pb-goal">¿Qué buscás?</span>
    <div class="chips" role="radiogroup" aria-labelledby="pb-goal">${GOALS.map(([k, l]) => `<button type="button" class="chip" role="radio" data-goal="${k}" aria-checked="${k === goal}">${l}</button>`).join('')}</div>
    <span class="field-label">Comidas por día</span>
    <div class="stepper-row inline"><button type="button" class="btn step" data-n="-1" aria-label="Una comida menos">−</button><span class="big-mini" id="pb-n">${mealsN}</span><button type="button" class="btn step" data-n="1" aria-label="Una comida más">+</button></div>
    <span class="field-label" id="pb-cook">¿Cuánto querés cocinar?</span>
    <div class="chips" role="radiogroup" aria-labelledby="pb-cook">${COOK.map(([k, l]) => `<button type="button" class="chip" role="radio" data-cook="${k}" aria-checked="${k === cook}">${l}</button>`).join('')}</div>
    <span class="field-label" id="pb-w">Semanas distintas</span>
    <div class="chips" role="radiogroup" aria-labelledby="pb-w">${[1, 2].map((k) => `<button type="button" class="chip" role="radio" data-w="${k}" aria-checked="${k === weeksN}">${k === 1 ? 'Una semana que se repite' : 'Dos semanas que rotan'}</button>`).join('')}</div>
    <label class="field">Lo que no comés, alergias o lo que te cae mal (opcional)<input class="input" id="pb-no" placeholder="Ej.: no como pescado, intolerante a la lactosa"></label>
    <label class="field">Algo más (opcional)<input class="input" id="pb-more" placeholder="Ej.: almuerzo en el trabajo, entreno a la tarde"></label>
    <div id="pb-out"></div>
    <div class="guide-actions" id="pb-actions"><button type="button" class="btn btn-primary btn-block coach-btn" data-a="go">${SPARK}Armar mi plan (1 crédito)</button>
    <button type="button" class="btn btn-ghost btn-block" data-a="close">Cancelar</button></div>`, { labelledBy: 'pb-title' });
  const $ = (s) => sheet.el.querySelector(s);
  const radio = (attr, set) => sheet.el.querySelectorAll(`[data-${attr}]`).forEach((b) => b.addEventListener('click', () => { set(b.dataset[attr]); sheet.el.querySelectorAll(`[data-${attr}]`).forEach((x) => x.setAttribute('aria-checked', String(x === b))); }));
  if (!importing) {
    radio('goal', (v) => { goal = v; }); radio('cook', (v) => { cook = v; }); radio('w', (v) => { weeksN = Number(v); });
    sheet.el.querySelectorAll('[data-n]').forEach((b) => b.addEventListener('click', () => { mealsN = Math.min(6, Math.max(2, mealsN + Number(b.dataset.n))); $('#pb-n').textContent = mealsN; }));
  }
  let result = null;
  sheet.el.addEventListener('click', async (e) => {
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (!a) return;
    if (a === 'close') { sheet.close(); return; }
    if (a === 'use') { sheet.close(); if (onPlan) onPlan(result); return; }
    if (a !== 'go') return;
    let input;
    if (importing) {
      input = $('#pb-in').value.trim();
      if (input.length < 20) { toast('Pegá el texto de tu plan.'); $('#pb-in').focus(); return; }
    } else {
      const g = { musculo: 'ganar músculo', grasa: 'bajar grasa de a poco', mantener: 'mantener el peso', sano: 'comer más sano' }[goal];
      const c = { poco: 'cocinar lo mínimo, comidas simples', normal: 'cocinar algo todos los días', mucho: 'le gusta cocinar' }[cook];
      input = `Objetivo: ${g}. ${mealsN} comidas por día. ${c}. ${weeksN === 2 ? 'Dos semanas distintas que rotan.' : 'Una semana que se repite.'} ${$('#pb-no').value.trim() ? `No come o le cae mal: ${$('#pb-no').value.trim()}.` : ''} ${$('#pb-more').value.trim()}`;
    }
    const btn = e.target.closest('[data-a]');
    btn.disabled = true; btn.textContent = importing ? 'El coach está ordenando tu plan…' : 'El coach está armando tu plan…';
    try {
      let profile = '';
      try { profile = profileText(await loadAthleteProfile(user.id)); } catch { /* sin datos */ }
      const { text, remaining } = await callCoach({ action: 'meal_plan', mode: importing ? 'importar' : 'armar', input, profile });
      result = planFromCoach(parseJson(text));
      if (!result.dishes.length) throw new Error('El coach no armó opciones. Probá de nuevo con más detalle.');
      creditsToast(remaining);
      const days = result.weeks.reduce((acc, w) => acc + Object.values(w.days).reduce((x, d) => x + Object.keys(d).length, 0), 0);
      $('#pb-out').innerHTML = `<div class="card pad coach-result">
        <h3 class="h3">Listo para revisar</h3>
        <ul class="ing-list">
          <li>${result.slots.length} momentos del día: ${esc(result.slots.map((s) => `${s.name}${s.time ? ` ${s.time}` : ''}`).join(', '))}</li>
          <li>${result.dishes.length} opciones con sus ingredientes</li>
          <li>${days ? `${result.weeks.length === 1 ? 'Una semana' : `${result.weeks.length} semanas`} con ${days} comidas repartidas` : 'Sin días asignados: elegís en el día entre tus opciones'}</li>
          ${result.tips.length ? `<li>${result.tips.length} consejos</li>` : ''}
        </ul>
        <p class="muted small">Se abre en el editor para que lo revises. No se guarda hasta que toques Guardar plan.</p>
      </div>`;
      $('#pb-actions').innerHTML = `<button type="button" class="btn btn-primary btn-block" data-a="use">Revisarlo en el editor</button>
        <button type="button" class="btn btn-outline btn-block" data-a="go">${importing ? 'Ordenarlo de nuevo' : 'Pedir otro'} (1 crédito)</button>
        <button type="button" class="btn btn-ghost btn-block" data-a="close">Cancelar</button>`;
    } catch (err) {
      toast(err.message);
      btn.disabled = false; btn.innerHTML = `${SPARK}${importing ? 'Ordenar mi plan' : 'Armar mi plan'} (1 crédito)`;
    }
  });
}
