// Avisos del día: la hora de cada comida, lo que hay que dejar listo y los recordatorios propios (por ejemplo, la creatina).
// La app arma los avisos de los próximos días y se los pasa a Android, que los muestra a horario aunque HAT esté cerrada.
// Desde la notificación se marca como hecho; la app lo guarda la próxima vez que se abre.
import { supabase } from './config.js';
import { kvGet, kvSet } from './store.js';
import { enqueue, hasPendingFor } from './sync.js';
import { localDate } from './session.js';
import { dayIndex } from './data.js';
import { loadMealPlan, dayMeals, prepFor, localMealLogs, saveMealLog, getPrepDone, setPrepDone, addDays, parseDate } from './meals.js';
import { dishNutrition } from './nutrition.js';
import { isNative, setNativeReminders, takeReminderDone, ensureNotifyPermission } from './native.js';
import { normalizeWeightSettings, occursOn, loadWeights } from './weight.js';

const DAYS_AHEAD = 10;
export const DEFAULT_SETTINGS = { meals: { on: true, before: 0 }, prep: { on: true, time: '21:00' }, buy: { on: true, time: '18:00' }, tasks: { on: true, time: '10:00' }, custom: [] };
export const newReminderId = () => `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;

function normalize(s) {
  const v = s && typeof s === 'object' ? s : {};
  return {
    meals: { on: v.meals?.on !== false, before: [0, 15, 30, 60].includes(Number(v.meals?.before)) ? Number(v.meals.before) : 0 },
    prep: { on: v.prep?.on !== false, time: /^\d{2}:\d{2}$/.test(v.prep?.time || '') ? v.prep.time : '21:00' },
    buy: { on: v.buy?.on !== false, time: /^\d{2}:\d{2}$/.test(v.buy?.time || '') ? v.buy.time : '18:00' },
    tasks: { on: v.tasks?.on !== false, time: /^\d{2}:\d{2}$/.test(v.tasks?.time || '') ? v.tasks.time : '10:00' },
    custom: (Array.isArray(v.custom) ? v.custom : []).filter((c) => c && c.id && c.title).map((c) => ({
      id: String(c.id), title: String(c.title).slice(0, 60), note: String(c.note || '').slice(0, 120),
      time: /^\d{2}:\d{2}$/.test(c.time || '') ? c.time : '09:00',
      days: Array.isArray(c.days) && c.days.length ? c.days.map(Number).filter((d) => d >= 0 && d <= 6) : [0, 1, 2, 3, 4, 5, 6],
      on: c.on !== false,
    })),
    weight: normalizeWeightSettings(v.weight),
    asked: Boolean(v.asked),
  };
}

// ---------- Configuración ----------
export async function loadReminderSettings(userId) {
  const key = `avisos_${userId}`;
  if (await hasPendingFor(['reminder_settings'])) { const c = await kvGet(key); if (c) return normalize(c); }
  try {
    const { data, error } = await supabase.from('reminder_settings').select('settings').eq('user_id', userId).maybeSingle();
    if (error) throw error;
    const s = normalize(data?.settings || DEFAULT_SETTINGS);
    await kvSet(key, s);
    return s;
  } catch {
    return normalize((await kvGet(key)) || DEFAULT_SETTINGS);
  }
}

export async function saveReminderSettings(userId, settings) {
  const clean = normalize(settings);
  await kvSet(`avisos_${userId}`, clean);
  await enqueue({ kind: 'upsert', table: 'reminder_settings', rows: [{ user_id: userId, settings: clean, updated_at: new Date().toISOString() }], onConflict: 'user_id', label: 'Avisos' });
  scheduleSync(userId);
  return clean;
}

// ---------- Recordatorios propios hechos ----------
export async function reminderLogs(userId, date) {
  const day = localDate(date.getTime());
  const key = `avisos_log_${userId}_${day}`;
  const local = (await kvGet(key)) || null;
  if (local && (await hasPendingFor(['reminder_logs']))) return local;
  try {
    const { data, error } = await supabase.from('reminder_logs').select('reminder_id, done').eq('user_id', userId).eq('date', day);
    if (error) throw error;
    const logs = Object.fromEntries((data || []).map((r) => [r.reminder_id, Boolean(r.done)]));
    await kvSet(key, logs);
    return logs;
  } catch {
    return local || {};
  }
}

export async function setReminderDone(userId, date, reminderId, done) {
  const day = localDate(date.getTime());
  const key = `avisos_log_${userId}_${day}`;
  const logs = (await kvGet(key)) || {};
  logs[reminderId] = done;
  await kvSet(key, logs);
  await enqueue({ kind: 'upsert', table: 'reminder_logs', onConflict: 'user_id,date,reminder_id', label: 'Recordatorios', rows: [{ user_id: userId, date: day, reminder_id: reminderId, done, updated_at: new Date().toISOString() }] });
  scheduleSync(userId);
  return logs;
}

export const customFor = (settings, date) => settings.custom.filter((c) => c.on && c.days.includes(dayIndex(date)));

// ---------- Armar los avisos ----------
const at = (date, hhmm, minus = 0) => { const [h, m] = hhmm.split(':').map(Number); return new Date(date.getFullYear(), date.getMonth(), date.getDate(), h, m - minus).getTime(); };
function idOf(ref) {
  let h = 0;
  for (let i = 0; i < ref.length; i += 1) h = (Math.imul(31, h) + ref.charCodeAt(i)) | 0;
  return 10000 + (Math.abs(h) % 900000);
}

export async function buildReminders(userId, settings, plan) {
  const items = [];
  const weighed = settings.weight.on ? new Set((await loadWeights(userId).catch(() => [])).map((m) => m.measured_on)) : new Set();
  const now = Date.now() + 5000;
  const t = new Date();
  const today = new Date(t.getFullYear(), t.getMonth(), t.getDate());
  const usePlan = plan && !plan.disabled;
  for (let i = 0; i < DAYS_AHEAD; i += 1) {
    const date = addDays(today, i);
    const day = localDate(date.getTime());
    if (usePlan && settings.meals.on) {
      const logs = await localMealLogs(userId, date);
      for (const m of dayMeals(plan, date, logs)) {
        if (!m.slot.time || m.done) continue;
        const when = at(date, m.slot.time, settings.meals.before);
        if (when <= now) continue;
        const what = m.dish ? `${m.dish.name}${m.leftover ? ' (lo que sobró de ayer)' : ''}` : (m.text || 'Elegí qué comés entre tus opciones');
        items.push({
          at: when, ref: `meal|${day}|${m.slot.id}`, ruta: '#/comidas', hecho: 'Ya comí',
          title: settings.meals.before ? `${m.slot.name} en ${settings.meals.before} minutos` : `Hora de ${m.slot.name.toLowerCase()}`,
          body: `${what}${m.slot.note ? `. ${m.slot.note}` : ''}`,
        });
      }
    }
    // Tres avisos que se configuran aparte: lo que se prepara la noche anterior, lo que se compra
    // el día anterior y las tareas fijas del plan para ese día.
    if (usePlan && (settings.prep.on || settings.buy.on || settings.tasks.on)) {
      const done = await getPrepDone(userId, date);
      const all = prepFor(plan, date, await localMealLogs(userId, addDays(date, 1))).filter((p) => !done[p.key]);
      const groups = [
        [settings.prep, all.filter((p) => p.dishId && p.when !== 'dia'), 'Para dejar listo para mañana', 'Listo'],
        [settings.buy, all.filter((p) => p.dishId && p.when === 'dia'), 'Para comprar para mañana', 'Comprado'],
        [settings.tasks, all.filter((p) => !p.dishId), 'Tareas del plan para hoy', 'Hecho'],
      ];
      for (const [cfg, list, title, hecho] of groups) {
        const when = at(date, cfg.time);
        if (!cfg.on || !list.length || when <= now) continue;
        items.push({
          at: when, ref: `prep|${day}|${list.map((p) => p.key).join(',')}`, ruta: '#/comidas', hecho,
          title, body: list.map((p) => (p.dishId ? `${p.title}${p.text ? `: ${p.text}` : ''}` : p.title)).join('. '),
        });
      }
    }
    // Peso: tocar el aviso abre la app para anotarlo.
    if (occursOn(settings.weight, date) && !weighed.has(day)) {
      const when = at(date, settings.weight.time);
      if (when > now) items.push({ at: when, ref: '', ruta: '#/peso?anotar=1', hecho: '', title: 'Hora de pesarte', body: 'Tocá acá para anotar tu peso en HAT.', refKey: `peso|${day}` });
    }
    const custom = customFor(settings, date);
    if (custom.length) {
      const logs = (await kvGet(`avisos_log_${userId}_${day}`)) || {};
      for (const c of custom) {
        if (logs[c.id]) continue;
        const when = at(date, c.time);
        if (when <= now) continue;
        items.push({ at: when, ref: `rem|${day}|${c.id}`, ruta: '#/comidas', hecho: 'Hecho', title: c.title, body: c.note || 'Tocá Hecho cuando lo hagas.' });
      }
    }
  }
  return items.map(({ refKey, ...it }) => ({ ...it, id: idOf(it.ref || refKey) }));
}

// ---------- Sincronizar con Android ----------
let syncTimer = null;
export function scheduleSync(userId) {
  if (!isNative()) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => syncReminders(userId).catch(() => {}), 700);
}

export async function syncReminders(userId) {
  if (!isNative()) return null;
  const settings = await loadReminderSettings(userId);
  let plan = null;
  try { plan = await loadMealPlan(userId); } catch { /* sin plan */ }
  const items = await buildReminders(userId, settings, plan);
  return setNativeReminders(items);
}

// Lo que se marcó como hecho desde las notificaciones.
export async function processReminderDone(userId) {
  if (!isNative()) return 0;
  const done = await takeReminderDone();
  let n = 0;
  let plan = null;
  for (const d of done) {
    const [type, day, rest] = String(d?.ref || '').split('|');
    if (!day || !rest) continue;
    const date = parseDate(day);
    try {
      if (type === 'meal') {
        if (!plan) plan = await loadMealPlan(userId);
        if (!plan || plan.disabled) continue;
        const m = dayMeals(plan, date, await localMealLogs(userId, date)).find((x) => x.slot.id === rest);
        if (!m) continue;
        const nut = m.dish ? dishNutrition(m.dish) : null;
        await saveMealLog(userId, date, rest, { done: true, dish_id: m.dish?.id ?? null, dish_name: m.dish?.name ?? m.text ?? null, kcal: nut?.kcal ?? null, protein: nut?.protein ?? null });
      } else if (type === 'prep') {
        const cur = await getPrepDone(userId, date);
        for (const k of rest.split(',')) cur[k] = true;
        await setPrepDone(userId, date, cur);
      } else if (type === 'rem') {
        await setReminderDone(userId, date, rest, true);
      } else continue;
      n += 1;
    } catch { /* se intenta la próxima vez que no haya error */ }
  }
  if (n) window.dispatchEvent(new Event('hat:refrescar'));
  return n;
}

let started = false;
export async function initReminders(user) {
  if (!isNative()) return;
  const settings = await loadReminderSettings(user.id);
  if (!settings.asked) {
    await ensureNotifyPermission();
    await saveReminderSettings(user.id, { ...settings, asked: true });
  }
  await processReminderDone(user.id);
  await syncReminders(user.id);
  if (started) return;
  started = true;
  document.addEventListener('hat:resume', async () => { await processReminderDone(user.id); scheduleSync(user.id); });
  window.addEventListener('hat:comidas-cambio', () => scheduleSync(user.id));
  window.addEventListener('hat:avisos-cambio', () => scheduleSync(user.id));
  // Si tocás "Hecho" en una notificación con la app abierta, se anota enseguida.
  setInterval(() => { if (document.visibilityState === 'visible') processReminderDone(user.id); }, 20000);
}
