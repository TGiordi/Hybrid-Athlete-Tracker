// Datos de la rutina y del historial, con copia en el celular para usarlos sin señal.
import { supabase } from './config.js';
import { kvGet, kvSet } from './store.js';
import { enqueue, hasPendingFor } from './sync.js';

export const DAY_KEYS = ['lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado', 'domingo'];
export const DAY_NAMES = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
export const DAY_SHORT = ['Lu', 'Ma', 'Mi', 'Ju', 'Vi', 'Sá', 'Do'];
export const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

export const normDay = (d) => String(d || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
// Índice 0 = lunes.
export const dayIndex = (date = new Date()) => (date.getDay() + 6) % 7;

const DEFAULT_REST = 90;
const DEFAULT_TARGET = 45;

// "8-10 reps - 90s rest" → { scheme: "8-10 reps", restSec: 90 }; "45-60s - 0s rest" → targetSec 45.
export function parseTarget(text, type) {
  const raw = String(text || '').trim();
  const [schemePart] = raw.split(/\s+-\s+/);
  const rest = raw.match(/(\d+)\s*s(?:eg)?\s*(?:rest|descanso)/i);
  const firstNum = (schemePart.match(/\d+/) || [])[0];
  return {
    scheme: schemePart || raw,
    restSec: rest ? parseInt(rest[1], 10) : null,
    targetSec: type === 'tiempo' && firstNum ? parseInt(firstNum, 10) : null,
    repsHint: type !== 'tiempo' && firstNum ? parseInt(firstNum, 10) : null,
  };
}

function normalizeExercise(row) {
  const type = row.exercise_type === 'tiempo' ? 'tiempo' : 'carga';
  const parsed = parseTarget(row.target_reps, type);
  return {
    routineId: row.id,
    day: normDay(row.day_of_week),
    catalogId: row.catalog_id || '',
    group: row.superset_group || '',
    name: row.exercise_name,
    sets: row.sets || 1,
    type,
    scheme: parsed.scheme,
    repsHint: parsed.repsHint,
    restSec: row.rest_seconds ?? parsed.restSec ?? DEFAULT_REST,
    targetSec: row.target_seconds ?? parsed.targetSec ?? DEFAULT_TARGET,
    order: row.order_index ?? 0,
    imageUrl: row.has_image && row.image_url ? row.image_url : '',
    youtubeUrl: row.has_video && row.youtube_url ? row.youtube_url : '',
    notes: row.notes || '',
    // De los dos lados: cada serie es un lado y después el otro (plancha lateral, Copenhague).
    sides: /por lado|cada lado|por pierna|por brazo|por mano/i.test(row.target_reps || '') ? 2 : 1,
    // Si lleva peso. Sin dato: los de carga sí; los de tiempo no, salvo las isometrías.
    usesWeight: row.uses_weight ?? (row.exercise_type !== 'tiempo' || /isometr/i.test(row.exercise_name || '')),
    suggestedKg: row.suggested_weight != null ? Number(row.suggested_weight) : null,
  };
}

// Rutina completa: { byDay: { lunes: [...] }, days: { lunes: { title, warmup } }, fromCache }
export async function loadRoutine(userId) {
  const cacheKey = `rutina_${userId}`;
  // Si hay cambios de la rutina sin subir, lo guardado en el celular es lo más nuevo.
  if (await hasPendingFor(['user_routines', 'routine_warmups'])) {
    const cached = await kvGet(cacheKey);
    if (cached) return { ...cached, fromCache: true };
  }
  try {
    const [r, w] = await Promise.all([
      supabase.from('user_routines').select('*').eq('user_id', userId)
        .order('order_index', { ascending: true }).order('created_at', { ascending: true }),
      supabase.from('routine_warmups').select('day_of_week, items, title').eq('user_id', userId),
    ]);
    if (r.error) throw r.error;
    const byDay = Object.fromEntries(DAY_KEYS.map((d) => [d, []]));
    for (const row of r.data || []) {
      const d = normDay(row.day_of_week);
      if (byDay[d]) byDay[d].push(normalizeExercise(row));
    }
    for (const d of DAY_KEYS) detectGroups(byDay[d]);
    const days = Object.fromEntries(DAY_KEYS.map((d) => [d, { title: '', warmup: [] }]));
    for (const row of (w.error ? [] : w.data) || []) {
      const d = normDay(row.day_of_week);
      if (days[d]) days[d] = { title: row.title || '', warmup: Array.isArray(row.items) ? row.items : [] };
    }
    const result = { byDay, days, savedAt: Date.now() };
    await kvSet(cacheKey, result);
    return { ...result, fromCache: false };
  } catch (error) {
    const cached = await kvGet(cacheKey);
    if (cached) return { ...cached, fromCache: true };
    throw error;
  }
}

// Superseries cargadas antes de existir el campo: ejercicios seguidos con el mismo prefijo
// ("Superserie: …", "Circuito Core: …") se toman como un grupo.
const GROUP_PREFIX = /^\s*((?:super\s*serie|biserie|triserie|circuito)[^:]*):/i;
const prefixKey = (name) => { const m = String(name).match(GROUP_PREFIX); return m ? m[1].toLowerCase().replace(/\s+/g, ' ') : null; };
export function detectGroups(list) {
  let n = 0;
  for (let i = 0; i < list.length; i += 1) {
    if (list[i].group) continue;
    const key = prefixKey(list[i].name);
    if (!key) continue;
    let j = i;
    while (j + 1 < list.length && !list[j + 1].group && prefixKey(list[j + 1].name) === key) j += 1;
    if (j > i) {
      n += 1;
      for (let k = i; k <= j; k += 1) list[k].group = `auto-${n}`;
      i = j;
    }
  }
  return list;
}

// Integrantes de la superserie de un ejercicio, en el orden de la lista.
export const groupMembers = (list, ex) => (ex.group ? list.filter((e) => e.group === ex.group) : [ex]);

// Imagen del catálogo elegida a mano para un ejercicio de la rutina.
export async function saveCatalogChoice(userId, routineId, catalogId) {
  if (!routineId) return;
  await enqueue({ kind: 'update', table: 'user_routines', values: { catalog_id: catalogId }, eq: { id: routineId, user_id: userId }, label: 'Imagen del ejercicio' });
  await patchCache(userId, (ex) => { if (ex.routineId === routineId) ex.catalogId = catalogId; });
}

async function patchCache(userId, fn) {
  const cacheKey = `rutina_${userId}`;
  const cached = await kvGet(cacheKey);
  if (!cached) return;
  for (const list of Object.values(cached.byDay)) list.forEach(fn);
  await kvSet(cacheKey, cached);
}

const uuid = () => (crypto.randomUUID ? crypto.randomUUID()
  : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  }));
export const newId = uuid;

// Ejercicios que se hacen con las manos: se pueden hacer con las dos a la vez o una y después la otra.
export const isHandExercise = (name) => /pinza|agarre|\bmanos?\b|muñeca|dedos?\b|pulgar|antebrazo|granjero|farmer|grip/i.test(String(name || ''));

// "15 reps" ↔ "15 por lado", para los ejercicios con repeticiones.
export function schemeWithSides(scheme, sides) {
  const s = String(scheme || '10 reps');
  if (sides === 2) return /por lado|cada lado|por pierna|por brazo|por mano/i.test(s) ? s : (/reps?\b/i.test(s) ? s.replace(/reps?\b/i, 'por lado') : `${s} por lado`);
  return s.replace(/\s*(por lado|cada lado|por pierna|por brazo|por mano)/i, ' reps').replace(/reps\s+reps/i, 'reps').trim();
}

// Cambia si un ejercicio va de los dos lados y lo guarda en la rutina.
export async function saveSides(userId, ex, sides) {
  ex.sides = sides;
  if (ex.type !== 'tiempo') ex.scheme = schemeWithSides(ex.scheme, sides);
  if (!ex.routineId) return;
  const target = targetText(ex);
  await enqueue({ kind: 'update', table: 'user_routines', values: { target_reps: target }, eq: { id: ex.routineId, user_id: userId }, label: 'Lados' });
  const cacheKey = `rutina_${userId}`;
  const cached = await kvGet(cacheKey);
  if (!cached) return;
  for (const list of Object.values(cached.byDay)) for (const e of list) if (e.routineId === ex.routineId) { e.sides = sides; e.scheme = ex.scheme; }
  await kvSet(cacheKey, cached);
}

// Texto que entiende también la versión anterior de la app: "8-10 reps - 90s rest".
export function targetText(ex) {
  const head = ex.type === 'tiempo' ? `${ex.targetSec}s${ex.sides === 2 ? ' por lado' : ''}` : (ex.scheme || '10 reps');
  return `${head} - ${ex.restSec}s rest`;
}

// Guarda un día completo de la rutina (ejercicios, nombre y entrada en calor).
export async function saveRoutineDay(userId, day, { title, warmup, exercises, removedIds }) {
  const groups = {};
  const rows = exercises.map((ex, i) => {
    let group = ex.group || null;
    if (group) { if (!groups[group]) groups[group] = `g${Object.keys(groups).length + 1}`; group = groups[group]; }
    return {
      id: ex.routineId,
      user_id: userId,
      day_of_week: day,
      exercise_name: ex.name.trim(),
      sets: Math.max(1, parseInt(ex.sets, 10) || 1),
      target_reps: targetText(ex),
      exercise_type: ex.type,
      order_index: i,
      rest_seconds: ex.restSec,
      target_seconds: ex.type === 'tiempo' ? ex.targetSec : null,
      catalog_id: ex.catalogId || null,
      superset_group: group,
      notes: ex.notes || null,
      suggested_weight: ex.suggestedKg ?? null,
      uses_weight: ex.usesWeight ?? null,
    };
  });
  await enqueue({ kind: 'upsert', table: 'routine_warmups', rows: [{ user_id: userId, day_of_week: day, title: title || null, items: warmup, updated_at: new Date().toISOString() }], onConflict: 'user_id,day_of_week', label: 'Rutina' });
  if (rows.length) await enqueue({ kind: 'upsert', table: 'user_routines', rows, onConflict: 'id', label: 'Rutina' });
  if (removedIds.length) await enqueue({ kind: 'delete', table: 'user_routines', eq: { user_id: userId }, in: { column: 'id', values: removedIds }, label: 'Rutina' });
  // Copia local para que Hoy lo muestre enseguida, aun sin señal.
  const cacheKey = `rutina_${userId}`;
  const cached = (await kvGet(cacheKey)) || { byDay: Object.fromEntries(DAY_KEYS.map((d) => [d, []])), days: Object.fromEntries(DAY_KEYS.map((d) => [d, { title: '', warmup: [] }])) };
  cached.byDay[day] = rows.map((r) => normalizeExercise({ ...r, has_image: false, has_video: false }));
  cached.days[day] = { title: title || '', warmup };
  await kvSet(cacheKey, cached);
}

// ---------- Cambios del coach ----------
// changes: [{ op: 'replace'|'add'|'remove'|'modify', target, exercise: { name, sets, type, scheme, targetSec, restSec }, reason }]
const sameName = (a, b) => normDay(a) === normDay(b);
function fromCoach(e, base = {}) {
  const type = e.type === 'tiempo' ? 'tiempo' : (e.type === 'carga' ? 'carga' : base.type || 'carga');
  return {
    ...base,
    name: e.name || base.name,
    sets: Math.max(1, parseInt(e.sets, 10) || base.sets || 3),
    type,
    scheme: e.scheme || base.scheme || '10 reps',
    repsHint: parseInt(String(e.scheme || '').match(/\d+/)?.[0], 10) || base.repsHint || 10,
    targetSec: parseInt(e.targetSec, 10) || base.targetSec || 45,
    restSec: Number.isFinite(Number(e.restSec)) && e.restSec !== '' && e.restSec !== null ? Number(e.restSec) : (base.restSec ?? 90),
    catalogId: e.name && base.name && e.name !== base.name ? '' : (base.catalogId || ''),
  };
}
export function applyChanges(list, changes) {
  let out = list.map((e) => ({ ...e }));
  for (const c of changes || []) {
    const i = out.findIndex((e) => sameName(e.name, c.target || ''));
    if (c.op === 'remove') { if (i >= 0) out.splice(i, 1); continue; }
    if (c.op === 'add' || i < 0) {
      if (c.exercise?.name) out.push(fromCoach(c.exercise, { routineId: newId(), group: '', notes: '' }));
      continue;
    }
    if (c.op === 'replace') out[i] = fromCoach(c.exercise || {}, { ...out[i], catalogId: '' });
    if (c.op === 'modify') out[i] = fromCoach({ ...c.exercise, name: c.exercise?.name || out[i].name }, out[i]);
  }
  return out;
}
export function describeChange(c) {
  const e = c.exercise || {};
  const what = e.name ? `${e.name}${e.sets ? `, ${e.sets} × ${e.type === 'tiempo' ? `${e.targetSec || 45} s` : (e.scheme || '')}` : ''}` : '';
  return { replace: `Cambiar ${c.target} por ${what}`, add: `Agregar ${what}`, remove: `Sacar ${c.target}`, modify: `Ajustar ${c.target}: ${what}` }[c.op] || what;
}

// Cambios "solo por hoy" guardados antes de empezar la sesión.
export const getTempChanges = (userId, date, day) => kvGet(`cambios_${userId}_${date}_${day}`);
export const setTempChanges = (userId, date, day, changes) => kvSet(`cambios_${userId}_${date}_${day}`, changes);

// Últimas series y mejor marca de cada ejercicio, para "La vez pasada" y los récords.
// Devuelve { [nombre]: { date, sets: [...], bestWeight, bestSeconds } }
// Clave para reconocer el mismo ejercicio aunque cambien mayúsculas, tildes o signos
// ("Press Inclinado con Barra" = "Press inclinado con barra").
export const exerciseKey = (name) => String(name || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/^\s*(superserie|circuito[^:]*)\s*:\s*/, '').replace(/[^a-z0-9]+/g, ' ').trim();

export async function loadHistory(userId, names) {
  const cacheKey = `historial_${userId}`;
  const cached = (await kvGet(cacheKey)) || {};
  if (!names.length) return cached;
  try {
    // Se traen las últimas series y se agrupan por ejercicio sin importar cómo esté escrito el nombre.
    const { data, error } = await supabase.from('workout_logs')
      .select('exercise_name, weight, reps, time_seconds, set_number, log_date')
      .eq('user_id', userId)
      .order('log_date', { ascending: false }).order('set_number', { ascending: true })
      .limit(3000);
    if (error) throw error;
    const out = { ...cached };
    const byKey = new Map();
    for (const name of names) {
      out[name] = { date: null, sets: [], bestWeight: 0, bestSeconds: 0 };
      const k = exerciseKey(name);
      if (!byKey.has(k)) byKey.set(k, []);
      byKey.get(k).push(out[name]);
    }
    for (const row of data || []) {
      const targets = byKey.get(exerciseKey(row.exercise_name));
      if (!targets) continue;
      for (const h of targets) {
        if (!h.date) h.date = row.log_date;
        if (row.log_date === h.date) h.sets.push({ n: row.set_number, weight: Number(row.weight) || 0, reps: row.reps || 0, seconds: row.time_seconds || 0 });
        h.bestWeight = Math.max(h.bestWeight, Number(row.weight) || 0);
        h.bestSeconds = Math.max(h.bestSeconds, row.time_seconds || 0);
      }
    }
    await kvSet(cacheKey, out);
    return out;
  } catch {
    return cached;
  }
}

// Pesos para arrancar que sugiere el coach: quedan en la rutina y la sesión los propone en la primera serie.
// items: [{ routineId, kg }]
export async function saveSuggestedWeights(userId, items) {
  for (const it of items) {
    if (!it.routineId) continue;
    await enqueue({ kind: 'update', table: 'user_routines', values: { suggested_weight: it.kg }, eq: { id: it.routineId, user_id: userId }, label: 'Pesos sugeridos' });
  }
  const cacheKey = `rutina_${userId}`;
  const cached = await kvGet(cacheKey);
  if (cached) {
    const byId = new Map(items.map((i) => [i.routineId, i.kg]));
    for (const list of Object.values(cached.byDay || {})) list.forEach((ex) => { if (byId.has(ex.routineId)) ex.suggestedKg = byId.get(ex.routineId); });
    await kvSet(cacheKey, cached);
  }
}

// Datos del cuerpo para que el coach sugiera pesos (altura, peso, edad, experiencia).
export async function loadAthleteProfile(userId) {
  const key = `perfil_atleta_${userId}`;
  try {
    const { data, error } = await supabase.from('athlete_profiles').select('*').eq('user_id', userId).maybeSingle();
    if (error) throw error;
    if (data) await kvSet(key, data);
    return data || (await kvGet(key)) || null;
  } catch {
    return (await kvGet(key)) || null;
  }
}

export async function saveAthleteProfile(userId, values) {
  const row = { user_id: userId, ...values, updated_at: new Date().toISOString() };
  await kvSet(`perfil_atleta_${userId}`, row);
  await enqueue({ kind: 'upsert', table: 'athlete_profiles', rows: [row], onConflict: 'user_id', label: 'Tus datos' });
  return row;
}

// "Usar este descanso siempre en …": queda en la rutina.
export async function saveRestPreference(userId, routineId, seconds) {
  if (!routineId) return;
  await enqueue({ kind: 'update', table: 'user_routines', values: { rest_seconds: seconds }, eq: { id: routineId, user_id: userId }, label: 'Descanso' });
  const cacheKey = `rutina_${userId}`;
  const cached = await kvGet(cacheKey);
  if (!cached) return;
  for (const list of Object.values(cached.byDay)) for (const ex of list) if (ex.routineId === routineId) ex.restSec = seconds;
  await kvSet(cacheKey, cached);
}

// Orden personalizado de un día (por si una máquina está ocupada). Solo en el celular.
export const getDayOrder = (userId, day) => kvGet(`orden_${userId}_${day}`);
export const setDayOrder = (userId, day, names) => kvSet(`orden_${userId}_${day}`, names);

export function applyOrder(list, names) {
  if (!names || !names.length) return list;
  const pos = new Map(names.map((n, i) => [n, i]));
  return [...list].sort((a, b) => (pos.has(a.name) ? pos.get(a.name) : 999) - (pos.has(b.name) ? pos.get(b.name) : 999));
}

// Entrada en calor tildada hoy.
export const getWarmupDone = (userId, date, day) => kvGet(`calor_${userId}_${date}_${day}`);
export const setWarmupDone = (userId, date, day, done) => kvSet(`calor_${userId}_${date}_${day}`, done);

// Formatos
export const fmtKg = (v) => String(Math.round(Number(v) * 100) / 100).replace('.', ',');
export const fmtSecs = (s) => (s >= 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : `${s} s`);
export const fmtRest = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
export function fmtDuration(ms) {
  const min = Math.max(0, Math.round(ms / 60000));
  const h = Math.floor(min / 60);
  return h ? `${h} h ${String(min % 60).padStart(2, '0')} min` : `${min} min`;
}
export function setsSummary(type, sets) {
  if (!sets.length) return 'Sin series';
  if (type === 'tiempo') {
    // Isometrías con peso: "40 kg × 45 s".
    if (sets.some((s) => Number(s.weight) > 0)) return sets.map((s) => (Number(s.weight) > 0 ? `${fmtKg(s.weight)} kg × ${fmtSecs(s.seconds)}` : fmtSecs(s.seconds))).join(', ');
    return sets.map((s) => fmtSecs(s.seconds)).join(', ');
  }
  const kgs = [...new Set(sets.map((s) => s.weight))];
  if (kgs.length === 1 && !Number(kgs[0])) return `${sets.map((s) => s.reps).join(', ')} reps`; // sin peso
  if (kgs.length === 1) return `${fmtKg(kgs[0])} kg × ${sets.map((s) => s.reps).join(', ')}`;
  return sets.map((s) => `${fmtKg(s.weight)}×${s.reps}`).join(', ');
}
