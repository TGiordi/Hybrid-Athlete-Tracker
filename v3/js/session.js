// Sesión de entrenamiento en curso.
// Vive en el celular desde que tocás "Empezar" hasta que la cerrás, así que
// sobrevive a cortes de internet, a cerrar la app o a que se apague el celular.
// Cada serie y el cierre de la sesión se suben con la cola de sincronización.

import { kvGet, kvSet, kvDelete } from './store.js';
import { enqueue } from './sync.js';

const KEY = 'sesion_abierta';
export const STALE_AFTER_MS = 3 * 60 * 60 * 1000; // 3 h sin actividad: probablemente quedó abierta
const SUGGESTED_GAP_MS = 10 * 60 * 1000;           // fin sugerido: 10 min después de la última serie

const uuid = () => (crypto.randomUUID ? crypto.randomUUID()
  : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  }));

// Fecha local (no UTC) en formato AAAA-MM-DD.
export function localDate(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export const getActiveSession = () => kvGet(KEY);

export async function startSession({ userId, day, noteStart = '' }) {
  const existing = await getActiveSession();
  if (existing) return existing;
  const now = Date.now();
  const session = {
    clientId: uuid(), userId, day, noteStart,
    startedAt: now, lastActivityAt: now,
    exercises: {}, changes: [],
  };
  await kvSet(KEY, session);
  return session;
}

async function update(fn) {
  const session = await getActiveSession();
  if (!session) throw new Error('No hay una sesión abierta.');
  fn(session);
  await kvSet(KEY, session);
  return session;
}

export const setNoteStart = (text) => update((s) => { s.noteStart = text; });

// Cambio del coach que vale solo para esta sesión.
export const addSessionChange = (change) => update((s) => { s.changes.push({ ...change, at: Date.now() }); });

// Guarda las series de un ejercicio. Reemplaza lo que hubiera de ese ejercicio en el día de la sesión.
// sets: [{ n, weight, reps }] para carga o [{ n, seconds }] para cronometrados.
export async function saveExercise(name, { type = 'carga', sets = [], durationSec = 0 }) {
  const session = await update((s) => {
    s.exercises[name] = { type, sets, durationSec, savedAt: Date.now() };
    s.lastActivityAt = Date.now();
  });
  const logDate = localDate(session.startedAt);
  const rows = sets.map((set) => ({
    user_id: session.userId,
    exercise_name: name,
    exercise_type: type,
    set_number: set.n,
    weight: type === 'tiempo' ? 0 : Number(set.weight) || 0,
    reps: type === 'tiempo' ? 0 : parseInt(set.reps, 10) || 0,
    time_seconds: type === 'tiempo' ? parseInt(set.seconds, 10) || 0 : 0,
    exercise_duration: Math.round(durationSec) || 0,
    log_date: logDate,
  }));
  if (rows.length) {
    await enqueue({ kind: 'upsert', table: 'workout_logs', rows, onConflict: 'user_id,exercise_name,log_date,set_number', label: name });
  }
  // Borra las series que se desmarcaron (o todas, si no quedó ninguna).
  await enqueue({
    kind: 'delete', table: 'workout_logs', label: name,
    eq: { user_id: session.userId, exercise_name: name, log_date: logDate },
    notIn: { column: 'set_number', values: sets.map((s) => s.n) },
  });
  return session;
}

// ¿La sesión quedó abierta de más? Devuelve qué proponer.
export function recoveryInfo(session, now = Date.now()) {
  if (!session) return null;
  const last = session.lastActivityAt || session.startedAt;
  const stale = now - last > STALE_AFTER_MS;
  const suggestedEnd = Math.min(now, Math.max(session.startedAt, last + SUGGESTED_GAP_MS));
  return { stale, lastActivityAt: last, suggestedEnd, exercises: Object.keys(session.exercises).length };
}

// Cierra la sesión. endedAt se puede corregir a mano (por ejemplo si te olvidaste de cerrarla).
export async function finishSession({ endedAt = Date.now(), noteEnd = '' } = {}) {
  const session = await getActiveSession();
  if (!session) throw new Error('No hay una sesión abierta.');
  const end = Math.max(endedAt, session.startedAt);
  const row = {
    client_id: session.clientId,
    user_id: session.userId,
    session_date: localDate(session.startedAt),
    duration_seconds: Math.round((end - session.startedAt) / 1000),
    started_at: new Date(session.startedAt).toISOString(),
    ended_at: new Date(end).toISOString(),
    day_of_week: session.day || null,
    note_start: session.noteStart || null,
    note_end: noteEnd || null,
    changes: session.changes.length ? session.changes : null,
  };
  // Primero queda en la cola y recién después se borra la sesión local:
  // si algo falla en el medio, la sesión sigue abierta y no se pierde nada.
  await enqueue({ kind: 'upsert', table: 'workout_sessions', rows: [row], onConflict: 'client_id', label: 'Sesión' });
  await kvDelete(KEY);
  return row;
}

// "Sigo entrenando": marca actividad ahora para que no vuelva a preguntar.
export const touchSession = () => update((s) => { s.lastActivityAt = Date.now(); });

// Descarta la sesión sin registrar su duración. Las series ya guardadas quedan.
export const discardSession = () => kvDelete(KEY);
