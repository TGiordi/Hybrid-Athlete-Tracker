// Comidas: plan de cada usuario (momentos del día, opciones, semanas que rotan, preparación) y lo que comió cada día.
// El plan es un solo documento por usuario (tabla meal_plans). Funciona sin conexión, como la rutina.
import { supabase } from './config.js';
import { kvGet, kvSet } from './store.js';
import { enqueue, hasPendingFor } from './sync.js';
import { DAY_KEYS, dayIndex } from './data.js';
import { localDate } from './session.js';

export const PREP_WHEN = { noche: 'la noche anterior', dia: 'el día anterior' };

export const newMealId = (prefix = 'm') => `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

// Momentos del día con los que arranca un plan nuevo.
export function blankPlan() {
  const monday = mondayOf(new Date());
  return {
    version: 1,
    slots: [
      { id: 'desayuno', name: 'Desayuno', time: '07:00', note: '' },
      { id: 'almuerzo', name: 'Almuerzo', time: '13:00', note: '' },
      { id: 'merienda', name: 'Merienda', time: '17:00', note: '' },
      { id: 'cena', name: 'Cena', time: '21:00', note: '' },
    ],
    dishes: [],
    weeks: [{ name: 'Semana A', days: {} }],
    weekStart: localDate(monday.getTime()),
    tasks: [],
    tips: [],
  };
}

// ---------- Ingredientes ----------
// "Avena 70 g" → { item: 'Avena', qty: 70, unit: 'g' }. "2 huevos" → { item: 'huevos', qty: 2, unit: '' }.
const UNITS = 'kg|g|gr|grs|ml|cc|l|lt|litros?|tazas?|cdas?|cucharadas?|cditas?|cucharaditas?|unidades?|u|rebanadas?|latas?|porci[oó]n(?:es)?|fetas?';
export function parseIngredient(line) {
  const text = String(line || '').trim().replace(/^[-•·*]\s*/, '');
  if (!text) return null;
  const num = '(\\d+(?:[.,]\\d+)?|½|¼|¾|⅓|⅔)';
  const end = text.match(new RegExp(`^(.*?)\\s+${num}\\s*(${UNITS})?\\.?$`, 'i'));
  if (end && end[1]) return { item: end[1].trim(), qty: toNum(end[2]), unit: (end[3] || '').toLowerCase() };
  const start = text.match(new RegExp(`^${num}\\s*(${UNITS})?\\s+(?:de\\s+)?(.+)$`, 'i'));
  if (start) return { item: start[3].trim(), qty: toNum(start[1]), unit: (start[2] || '').toLowerCase() };
  return { item: text, qty: null, unit: '' };
}
function toNum(s) {
  const frac = { '½': 0.5, '¼': 0.25, '¾': 0.75, '⅓': 1 / 3, '⅔': 2 / 3 };
  return frac[s] ?? Number(String(s).replace(',', '.'));
}
export function formatIngredient(ing) {
  if (!ing) return '';
  if (ing.qty == null || Number.isNaN(ing.qty)) return ing.item;
  const q = Number.isInteger(ing.qty) ? String(ing.qty) : String(Math.round(ing.qty * 100) / 100).replace('.', ',');
  if (!ing.unit) return `${q} ${ing.item}`;
  return `${ing.item} ${q} ${ing.unit}`;
}

// ---------- Cargar y guardar ----------
export async function loadMealPlan(userId) {
  const key = `comidas_${userId}`;
  if (await hasPendingFor(['meal_plans'])) {
    const cached = await kvGet(key);
    if (cached !== undefined) return cached;
  }
  try {
    const { data, error } = await supabase.from('meal_plans').select('plan').eq('user_id', userId).maybeSingle();
    if (error) throw error;
    const plan = data?.plan && Array.isArray(data.plan.slots) ? normalizePlan(data.plan) : null;
    await kvSet(key, plan);
    return plan;
  } catch (error) {
    const cached = await kvGet(key);
    if (cached !== undefined) return cached;
    throw error;
  }
}

export async function saveMealPlan(userId, plan) {
  const clean = normalizePlan(plan);
  await kvSet(`comidas_${userId}`, clean);
  await enqueue({ kind: 'upsert', table: 'meal_plans', rows: [{ user_id: userId, plan: clean, updated_at: new Date().toISOString() }], onConflict: 'user_id', label: 'Plan de comidas' });
  return clean;
}

export function normalizePlan(p) {
  const plan = { ...blankPlan(), ...p };
  plan.slots = (plan.slots || []).filter((s) => s && s.id).map((s) => ({ id: s.id, name: s.name || 'Comida', time: s.time || '', note: s.note || '' }));
  plan.slots.sort((a, b) => (a.time || '99').localeCompare(b.time || '99'));
  plan.dishes = (plan.dishes || []).filter((d) => d && d.id && d.name).map((d) => ({
    id: d.id, name: d.name, slots: Array.isArray(d.slots) ? d.slots : [],
    ingredients: (d.ingredients || []).filter((i) => i && i.item),
    steps: (d.steps || []).filter(Boolean),
    portions: Math.max(1, Number(d.portions) || 1),
    prep: d.prep && d.prep.when ? { when: d.prep.when, text: d.prep.text || '' } : null,
    note: d.note || '',
  }));
  plan.weeks = (plan.weeks && plan.weeks.length ? plan.weeks : [{ name: 'Semana A', days: {} }]).map((w, i) => ({ name: w.name || `Semana ${'ABCD'[i]}`, days: w.days || {} }));
  plan.tasks = (plan.tasks || []).filter((t) => t && t.text);
  plan.tips = (plan.tips || []).filter(Boolean);
  return plan;
}

// ---------- Qué toca cada día ----------
export function mondayOf(date) {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  d.setDate(d.getDate() - dayIndex(d));
  return d;
}
const parseDate = (s) => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (date, n) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + n);

// Índice de la semana que toca en esa fecha (las semanas rotan desde weekStart).
export function weekIndexFor(plan, date) {
  const n = plan.weeks.length;
  if (n <= 1) return 0;
  const start = mondayOf(parseDate(plan.weekStart || localDate(Date.now())));
  const weeks = Math.round((mondayOf(date) - start) / (7 * 86400000));
  return ((weeks % n) + n) % n;
}

// Ajusta weekStart para que la semana de "date" sea la semana idx.
export function setCurrentWeek(plan, idx, date = new Date()) {
  const monday = mondayOf(date);
  plan.weekStart = localDate(addDays(monday, -7 * idx).getTime());
}

const entryOf = (plan, date, slotId) => {
  const w = plan.weeks[weekIndexFor(plan, date)];
  return w?.days?.[DAY_KEYS[dayIndex(date)]]?.[slotId] || null;
};
export const dishById = (plan, id) => plan.dishes.find((d) => d.id === id) || null;

// Lista de comidas del día: [{ slot, entry, dish, leftover, cookDouble, chosen }]
// logs: { slotId: { dish_id, done } } para lo que la persona cambió o marcó ese día.
export function dayMeals(plan, date, logs = {}) {
  const tomorrow = addDays(date, 1);
  const tomorrowEntries = plan.slots.map((s) => entryOf(plan, tomorrow, s.id)).filter(Boolean);
  return plan.slots.map((slot) => {
    const entry = entryOf(plan, date, slot.id);
    const log = logs[slot.id];
    const chosen = log?.dish_id && log.dish_id !== entry?.dish ? dishById(plan, log.dish_id) : null;
    const dish = chosen || (entry?.dish ? dishById(plan, entry.dish) : null);
    const leftover = !chosen && Boolean(entry?.leftover);
    // Si mañana se come lo que sobra de esta comida, hay que hacer porción doble.
    const cookDouble = !leftover && dish && tomorrowEntries.some((e) => e.leftover && e.dish === dish.id);
    return { slot, entry, dish, text: !dish && entry?.text ? entry.text : '', leftover, cookDouble, chosen: Boolean(chosen), done: Boolean(log?.done) };
  });
}

// Qué hay que dejar listo en esa fecha: lo de mañana que se prepara antes y las tareas fijas del día.
export function prepFor(plan, date) {
  const out = [];
  const tomorrow = addDays(date, 1);
  for (const slot of plan.slots) {
    const e = entryOf(plan, tomorrow, slot.id);
    const dish = e?.dish && !e.leftover ? dishById(plan, e.dish) : null;
    if (dish?.prep) out.push({ key: `d-${slot.id}-${dish.id}`, title: dish.name, text: dish.prep.text, when: dish.prep.when, slot: slot.name, dishId: dish.id });
  }
  const day = DAY_KEYS[dayIndex(date)];
  plan.tasks.forEach((t, i) => { if (t.day === day) out.push({ key: `t-${i}`, title: t.text, text: '', when: '' }); });
  return out;
}

// ---------- Registro del día ----------
export async function loadMealLogs(userId, date) {
  const day = localDate(date.getTime());
  const key = `comidas_log_${userId}_${day}`;
  const local = (await kvGet(key)) || null;
  if (local && (await hasPendingFor(['meal_logs']))) return local;
  try {
    const { data, error } = await supabase.from('meal_logs').select('slot_id, dish_id, dish_name, done').eq('user_id', userId).eq('date', day);
    if (error) throw error;
    const logs = Object.fromEntries((data || []).map((r) => [r.slot_id, r]));
    await kvSet(key, logs);
    return logs;
  } catch {
    return local || {};
  }
}

export async function saveMealLog(userId, date, slotId, values) {
  const day = localDate(date.getTime());
  const key = `comidas_log_${userId}_${day}`;
  const logs = (await kvGet(key)) || {};
  const row = { ...(logs[slotId] || {}), slot_id: slotId, ...values };
  logs[slotId] = row;
  await kvSet(key, logs);
  await enqueue({
    kind: 'upsert', table: 'meal_logs', onConflict: 'user_id,date,slot_id', label: 'Comidas',
    rows: [{ user_id: userId, date: day, slot_id: slotId, dish_id: row.dish_id ?? null, dish_name: row.dish_name ?? null, done: Boolean(row.done), updated_at: new Date().toISOString() }],
  });
  return logs;
}

// Lo que se dejó listo: solo en el celular, como la entrada en calor.
export const getPrepDone = (userId, date) => kvGet(`comidas_prep_${userId}_${localDate(date.getTime())}`).then((v) => v || {});
export const setPrepDone = (userId, date, value) => kvSet(`comidas_prep_${userId}_${localDate(date.getTime())}`, value);
