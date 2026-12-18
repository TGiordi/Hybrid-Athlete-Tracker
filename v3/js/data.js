// Datos de la rutina y del historial, con copia en el celular para usarlos sin señal.
import { supabase } from './config.js';
import { kvGet, kvSet } from './store.js';
import { enqueue } from './sync.js';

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
  };
}

// Rutina completa: { byDay: { lunes: [...] }, days: { lunes: { title, warmup } }, fromCache }
export async function loadRoutine(userId) {
  const cacheKey = `rutina_${userId}`;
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

// Últimas series y mejor marca de cada ejercicio, para "La vez pasada" y los récords.
// Devuelve { [nombre]: { date, sets: [...], bestWeight, bestSeconds } }
export async function loadHistory(userId, names) {
  const cacheKey = `historial_${userId}`;
  const cached = (await kvGet(cacheKey)) || {};
  if (!names.length) return cached;
  try {
    const { data, error } = await supabase.from('workout_logs')
      .select('exercise_name, weight, reps, time_seconds, set_number, log_date')
      .eq('user_id', userId).in('exercise_name', names)
      .order('log_date', { ascending: false }).order('set_number', { ascending: true })
      .limit(1000);
    if (error) throw error;
    const out = { ...cached };
    for (const name of names) out[name] = { date: null, sets: [], bestWeight: 0, bestSeconds: 0 };
    for (const row of data || []) {
      const h = out[row.exercise_name];
      if (!h) continue;
      if (!h.date) h.date = row.log_date;
      if (row.log_date === h.date) h.sets.push({ n: row.set_number, weight: Number(row.weight) || 0, reps: row.reps || 0, seconds: row.time_seconds || 0 });
      h.bestWeight = Math.max(h.bestWeight, Number(row.weight) || 0);
      h.bestSeconds = Math.max(h.bestSeconds, row.time_seconds || 0);
    }
    await kvSet(cacheKey, out);
    return out;
  } catch {
    return cached;
  }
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
  if (type === 'tiempo') return sets.map((s) => fmtSecs(s.seconds)).join(', ');
  const kgs = [...new Set(sets.map((s) => s.weight))];
  if (kgs.length === 1) return `${fmtKg(kgs[0])} kg × ${sets.map((s) => s.reps).join(', ')}`;
  return sets.map((s) => `${fmtKg(s.weight)}×${s.reps}`).join(', ');
}
