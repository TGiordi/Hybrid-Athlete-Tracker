// Registro de peso: mediciones (una por día), cuándo toca pesarse y si quedó alguna sin anotar.
import { supabase } from './config.js';
import { kvGet, kvSet } from './store.js';
import { enqueue, hasPendingFor } from './sync.js';
import { localDate } from './session.js';
import { dayIndex, DAY_NAMES, loadAthleteProfile, saveAthleteProfile } from './data.js';

export const FREQS = [
  ['diaria', 'Todos los días'],
  ['semanal', 'Una vez por semana'],
  ['quincenal', 'Cada dos semanas'],
  ['mensual', 'Una vez por mes'],
];
export const newWeightId = () => `w${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const changed = () => { try { window.dispatchEvent(new Event('hat:avisos-cambio')); } catch { /* sin ventana */ } };
const parseDate = (s) => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, m - 1, d); };

export function normalizeWeightSettings(w) {
  const v = w && typeof w === 'object' ? w : {};
  return {
    on: Boolean(v.on),
    freq: FREQS.some(([k]) => k === v.freq) ? v.freq : 'semanal',
    day: Number.isInteger(Number(v.day)) && Number(v.day) >= 0 && Number(v.day) <= 6 ? Number(v.day) : 0,
    time: /^\d{2}:\d{2}$/.test(v.time || '') ? v.time : '07:00',
    since: /^\d{4}-\d{2}-\d{2}$/.test(v.since || '') ? v.since : localDate(Date.now()),
  };
}

export function freqText(w) {
  const day = DAY_NAMES[w.day].toLowerCase();
  if (w.freq === 'diaria') return `Todos los días a las ${w.time}`;
  if (w.freq === 'quincenal') return `Cada dos semanas, los ${day} a las ${w.time}`;
  if (w.freq === 'mensual') return `El primer ${day} de cada mes a las ${w.time}`;
  return `Todos los ${day} a las ${w.time}`;
}

// ¿Toca pesarse ese día?
export function occursOn(w, date) {
  if (!w.on) return false;
  if (w.freq === 'diaria') return true;
  if (dayIndex(date) !== w.day) return false;
  if (w.freq === 'mensual') return date.getDate() <= 7;
  if (w.freq === 'quincenal') {
    const a = parseDate(w.since);
    const monday = (d) => { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); x.setDate(x.getDate() - dayIndex(x)); return x; };
    const weeks = Math.round((monday(date) - monday(a)) / (7 * 86400000));
    return ((weeks % 2) + 2) % 2 === 0;
  }
  return true;
}

// La última vez que tocaba pesarse (ya pasada la hora) y no se anotó nada ese día.
export function missedMeasurement(w, list, now = new Date()) {
  if (!w.on) return null;
  const have = new Set(list.map((m) => m.measured_on));
  const [h, mi] = w.time.split(':').map(Number);
  for (let i = 0; i < 35; i += 1) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    if (localDate(d.getTime()) < w.since) break;
    if (!occursOn(w, d)) continue;
    const at = new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, mi);
    if (at > now) continue;
    return have.has(localDate(d.getTime())) ? null : localDate(d.getTime());
  }
  return null;
}

// ---------- Mediciones ----------
export async function loadWeights(userId) {
  const key = `peso_${userId}`;
  if (await hasPendingFor(['body_weights'])) { const c = await kvGet(key); if (c) return c; }
  try {
    const { data, error } = await supabase.from('body_weights').select('id, measured_on, kg, note').eq('user_id', userId).order('measured_on', { ascending: true }).limit(3000);
    if (error) throw error;
    const list = (data || []).map((r) => ({ ...r, kg: Number(r.kg) })).sort((x, y) => x.measured_on.localeCompare(y.measured_on));
    await kvSet(key, list);
    return list;
  } catch {
    return (await kvGet(key)) || [];
  }
}

// Guarda una medición; si ya había una ese día, la reemplaza. La más reciente pasa a ser el peso del perfil.
export async function saveWeight(userId, { id, date, kg, note }) {
  const key = `peso_${userId}`;
  const list = [...((await kvGet(key)) || [])];
  const same = list.find((m) => m.measured_on === date && m.id !== id);
  const rowId = same?.id || id || newWeightId();
  const row = { id: rowId, measured_on: date, kg: Math.round(Number(kg) * 10) / 10, note: note || null };
  const next = list.filter((m) => m.id !== rowId && m.id !== id && m.measured_on !== date).concat(row).sort((a, b) => a.measured_on.localeCompare(b.measured_on));
  await kvSet(key, next);
  if (id && id !== rowId) await enqueue({ kind: 'delete', table: 'body_weights', eq: { id, user_id: userId }, label: 'Peso' });
  await enqueue({ kind: 'upsert', table: 'body_weights', rows: [{ ...row, user_id: userId, updated_at: new Date().toISOString() }], onConflict: 'id', label: 'Peso' });
  await syncProfileWeight(userId, next);
  changed();
  return next;
}

export async function deleteWeight(userId, id) {
  const key = `peso_${userId}`;
  const next = ((await kvGet(key)) || []).filter((m) => m.id !== id);
  await kvSet(key, next);
  await enqueue({ kind: 'delete', table: 'body_weights', eq: { id, user_id: userId }, label: 'Peso' });
  await syncProfileWeight(userId, next);
  changed();
  return next;
}

async function syncProfileWeight(userId, list) {
  const last = list[list.length - 1];
  if (!last) return;
  try {
    const profile = await loadAthleteProfile(userId);
    if (profile && Number(profile.weight_kg) === last.kg) return;
    const { updated_at, ...rest } = profile || {};
    await saveAthleteProfile(userId, { ...rest, weight_kg: last.kg });
  } catch { /* el perfil se actualiza la próxima vez */ }
}

// Resumen para el coach y para la pantalla: último peso y cuánto cambió.
export function weightSummary(list, now = new Date()) {
  if (!list.length) return null;
  const last = list[list.length - 1];
  const prev = list.length > 1 ? list[list.length - 2] : null;
  const ago = (days) => {
    const limit = localDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() - days).getTime());
    const older = list.filter((m) => m.measured_on <= limit);
    return older.length ? older[older.length - 1] : null;
  };
  const m30 = ago(30);
  return {
    last, prev,
    diffPrev: prev ? Math.round((last.kg - prev.kg) * 10) / 10 : null,
    diff30: m30 && m30.id !== last.id ? Math.round((last.kg - m30.kg) * 10) / 10 : null,
    min: Math.min(...list.map((m) => m.kg)), max: Math.max(...list.map((m) => m.kg)),
  };
}
