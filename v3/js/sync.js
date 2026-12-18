// Cola de sincronización: todo lo que se guarda pasa primero por el celular
// y se sube a Supabase cuando hay conexión. Si se corta internet, nada se pierde.
//
// Cada operación es una de estas:
//   { kind: 'upsert', table, rows, onConflict }
//   { kind: 'delete', table, eq: { columna: valor }, notIn: { column, values } }
//   { kind: 'update', table, values: { columna: valor }, eq: { columna: valor } }
// Las operaciones se mandan en orden. Repetir una no duplica datos.

import { supabase } from './config.js';
import { queueAdd, queueAll, queuePut, queueDelete } from './store.js';

const MAX_ATTEMPTS = 4;           // para errores que no son de conexión
const RETRY_STEPS = [2, 5, 15, 30, 60]; // segundos entre reintentos sin conexión

let client = supabase;
let running = null;
let again = false;   // llegó algo nuevo mientras se subía
let retryTimer = null;
let retryIndex = 0;
const listeners = new Set();
const state = { pending: 0, failed: 0, syncing: false, online: navigator.onLine, lastSyncedAt: null, lastError: null };

// Para las pruebas.
export function _setClient(c) { client = c; }

export function onSyncChange(fn) {
  listeners.add(fn);
  fn({ ...state });
  return () => listeners.delete(fn);
}

function emit() {
  for (const fn of listeners) fn({ ...state });
}

async function refreshCounts() {
  const ops = await queueAll();
  state.pending = ops.filter((o) => o.status !== 'failed').length;
  state.failed = ops.filter((o) => o.status === 'failed').length;
  emit();
}

export async function enqueue(op) {
  await queueAdd({ ...op, status: 'pending', attempts: 0, createdAt: Date.now() });
  await refreshCounts();
  flush();
}

// ¿Quedan cambios sin subir en alguna de estas tablas?
export async function hasPendingFor(tables) {
  return (await queueAll()).some((o) => tables.includes(o.table));
}

export async function failedOps() {
  return (await queueAll()).filter((o) => o.status === 'failed');
}

// Vuelve a intentar las operaciones que fallaron por un error de datos.
export async function retryFailed() {
  for (const op of await failedOps()) await queuePut({ ...op, status: 'pending', attempts: 0 });
  await refreshCounts();
  return flush();
}

export async function discardFailed() {
  for (const op of await failedOps()) await queueDelete(op.seq);
  await refreshCounts();
}

function isNetworkError(error, status) {
  if (!navigator.onLine) return true;
  if (!status || status === 408 || status === 429 || status === 401 || status >= 500) return true;
  const msg = `${error?.message || ''} ${error?.details || ''}`;
  return /Failed to fetch|NetworkError|Load failed|network|timeout|JWT expired/i.test(msg);
}

async function execute(op) {
  if (op.kind === 'upsert') {
    return client.from(op.table).upsert(op.rows, { onConflict: op.onConflict });
  }
  if (op.kind === 'delete') {
    let q = client.from(op.table).delete();
    for (const [col, val] of Object.entries(op.eq || {})) q = q.eq(col, val);
    if (op.in) q = q.in(op.in.column, op.in.values);
    if (op.notIn && op.notIn.values.length) q = q.not(op.notIn.column, 'in', `(${op.notIn.values.join(',')})`);
    return q;
  }
  if (op.kind === 'update') {
    let q = client.from(op.table).update(op.values);
    for (const [col, val] of Object.entries(op.eq || {})) q = q.eq(col, val);
    return q;
  }
  return { error: { message: `Operación desconocida: ${op.kind}` }, status: 400 };
}

function scheduleRetry() {
  clearTimeout(retryTimer);
  const wait = RETRY_STEPS[Math.min(retryIndex, RETRY_STEPS.length - 1)] * 1000;
  retryIndex += 1;
  retryTimer = setTimeout(() => { retryTimer = null; flush(); }, wait);
}

// Sube todo lo pendiente. Si ya hay una subida en curso, devuelve esa.
export function flush() {
  if (running) { again = true; return running; }
  again = false;
  running = (async () => {
    const { data } = await client.auth.getSession();
    if (!data?.session) return; // sin sesión no se puede subir; se reintenta al ingresar
    state.syncing = true;
    emit();
    try {
      const ops = (await queueAll()).filter((o) => o.status !== 'failed');
      for (const op of ops) {
        let result;
        try {
          result = await execute(op);
        } catch (e) {
          result = { error: e, status: 0 };
        }
        if (!result.error) {
          await queueDelete(op.seq);
          state.lastSyncedAt = Date.now();
          state.lastError = null;
          retryIndex = 0;
          clearTimeout(retryTimer);
          retryTimer = null;
          await refreshCounts();
          continue;
        }
        state.lastError = result.error.message || String(result.error);
        if (isNetworkError(result.error, result.status)) {
          scheduleRetry(); // se corta la ronda para respetar el orden
          break;
        }
        const attempts = (op.attempts || 0) + 1;
        await queuePut({ ...op, attempts, lastError: state.lastError, status: attempts >= MAX_ATTEMPTS ? 'failed' : 'pending' });
        await refreshCounts();
        if (attempts < MAX_ATTEMPTS) { scheduleRetry(); break; }
      }
    } finally {
      state.syncing = false;
      emit();
      running = null;
    }
    if (again && !retryTimer) flush();
  })();
  return running;
}

export function initSync() {
  window.addEventListener('online', () => { state.online = true; retryIndex = 0; emit(); flush(); });
  window.addEventListener('offline', () => { state.online = false; emit(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') flush(); });
  setInterval(() => { if (state.pending) flush(); }, 30000);
  refreshCounts().then(flush);
}
