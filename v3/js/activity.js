// Recorridos con GPS (bici, trote, caminata), trayectos guardados y otros entrenamientos.
import { supabase } from './config.js';
import { kvGet, kvSet, kvDelete } from './store.js';
import { enqueue } from './sync.js';
import { newId } from './data.js';

export const KINDS = {
  bici: { label: 'Bici', verb: 'Salir en bici' },
  trote: { label: 'Correr', verb: 'Salir a correr' },
  caminata: { label: 'Caminata', verb: 'Salir a caminar' },
  deporte: { label: 'Deporte', verb: 'Anotar otro entrenamiento' },
};
export const SPORTS = ['Partido de voley', 'Voley', 'Partido de fútbol', 'Fútbol', 'Básquet', 'Natación', 'Pádel', 'Tenis', 'Funcional', 'Otro'];
export const INTENSITIES = ['Suave', 'Media', 'Intensa'];
export const ASK_AFTER_MS = 12 * 60 * 60 * 1000; // a las 12 h se pregunta si sigue el recorrido

const KEY = 'actividad_abierta';
const MAX_ACCURACY_M = 35;
const MAX_SPEED_MS = 30; // descarta saltos del GPS de más de 108 km/h
const MIN_STEP_M = 4;

export function haversine(a, b) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b[0] - a[0]);
  const dLng = toRad(b[1] - a[1]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a[0])) * Math.cos(toRad(b[0])) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// Suma distancia y tiempo en movimiento de una lista de puntos [lat, lng, t].
export function measure(points) {
  let distance = 0;
  let moving = 0;
  for (let i = 1; i < points.length; i += 1) {
    const d = haversine(points[i - 1], points[i]);
    const dt = (points[i][2] - points[i - 1][2]) / 1000;
    if (dt <= 0) continue;
    distance += d;
    if (d / dt > 0.6 && dt < 60) moving += dt;
  }
  return { distanceM: Math.round(distance), movingSec: Math.round(moving) };
}

// Deja un punto cada ~15 m para guardar el dibujo del recorrido sin ocupar de más.
export function simplify(points, step = 15) {
  if (points.length < 3) return points;
  const out = [points[0]];
  for (const p of points.slice(1, -1)) if (haversine(out[out.length - 1], p) >= step) out.push(p);
  out.push(points[points.length - 1]);
  return out.map(([lat, lng, t]) => [Math.round(lat * 1e5) / 1e5, Math.round(lng * 1e5) / 1e5, t]);
}

// ---------- Recorrido en curso ----------
export const getOpenActivity = () => kvGet(KEY);

export async function startActivity({ userId, kind }) {
  const existing = await getOpenActivity();
  if (existing) return existing;
  const a = { clientId: newId(), userId, kind, startedAt: Date.now(), points: [], pausedMs: 0, pausedAt: 0, title: '', routeId: null };
  await kvSet(KEY, a);
  mem = a;
  pend = [];
  return a;
}

const update = async (fn) => { const a = await getOpenActivity(); if (!a) return null; fn(a); await kvSet(KEY, a); mem = a; return a; };
export const setActivityMeta = (meta) => update((a) => Object.assign(a, meta));
export const pauseActivity = async () => { await flushPoints(); return update((a) => { if (!a.pausedAt) a.pausedAt = Date.now(); }); };
export const resumeActivity = () => update((a) => { if (a.pausedAt) { a.pausedMs += Date.now() - a.pausedAt; a.pausedAt = 0; } });

export function elapsedMs(a, now = Date.now()) {
  return (a.pausedAt || now) - a.startedAt - a.pausedMs;
}

// ---------- Puntos del GPS del navegador ----------
// Se juntan en memoria y se guardan de a tandas cada 5 segundos: guardar todo el recorrido en cada punto
// se vuelve lento con recorridos largos. (En la app de Android los puntos los guarda el servicio nativo.)
let mem = null;
let pend = [];
let flushTimer = null;
export const pendingPoints = () => pend;

export async function addPoint(pos) {
  const { latitude, longitude, accuracy } = pos.coords;
  if (accuracy > MAX_ACCURACY_M) return false;
  if (!mem) mem = await getOpenActivity();
  if (!mem || mem.pausedAt) return false;
  const p = [latitude, longitude, pos.timestamp || Date.now()];
  const last = pend[pend.length - 1] || mem.points[mem.points.length - 1];
  if (last) {
    const d = haversine(last, p);
    const dt = (p[2] - last[2]) / 1000;
    if (d < MIN_STEP_M || (dt > 0 && d / dt > MAX_SPEED_MS)) return false;
  }
  pend.push(p);
  if (!flushTimer) flushTimer = setTimeout(flushPoints, 5000);
  return true;
}

export async function flushPoints() {
  clearTimeout(flushTimer);
  flushTimer = null;
  if (!pend.length) return;
  const add = pend;
  pend = [];
  await update((a) => { a.points.push(...add); });
}

// points: todos los puntos del recorrido (los del servicio nativo incluidos); si no vienen, los guardados acá.
export async function finishActivity({ endedAt = Date.now(), title = '', routeId = null, note = '', points = null } = {}) {
  await flushPoints();
  const a = await getOpenActivity();
  if (!a) throw new Error('No hay un recorrido en curso.');
  if (a.pausedAt) { a.pausedMs += endedAt - a.pausedAt; a.pausedAt = 0; }
  if (points) a.points = points;
  const { distanceM, movingSec } = measure(a.points);
  const row = {
    client_id: a.clientId, user_id: a.userId, kind: a.kind, source: 'gps',
    title: title || a.title || null, route_id: routeId || a.routeId || null,
    started_at: new Date(a.startedAt).toISOString(), ended_at: new Date(endedAt).toISOString(),
    duration_seconds: Math.max(0, Math.round((endedAt - a.startedAt - a.pausedMs) / 1000)),
    moving_seconds: movingSec, distance_m: distanceM, track: simplify(a.points, 8), note: note || null,
  };
  await enqueue({ kind: 'upsert', table: 'activities', rows: [row], onConflict: 'client_id', label: KINDS[a.kind].label });
  await kvDelete(KEY);
  mem = null;
  await rememberLocal(a.userId, row);
  return row;
}

export const discardActivity = () => { pend = []; clearTimeout(flushTimer); flushTimer = null; mem = null; return kvDelete(KEY); };

// ---------- Carga manual (deportes, partidos o un trayecto sin GPS) ----------
export async function addManualActivity({ userId, kind, title, startedAt, durationMin, distanceKm = null, routeId = null, intensity = null, note = '' }) {
  const start = new Date(startedAt).getTime();
  const secs = Math.round(Number(durationMin) * 60);
  const row = {
    client_id: newId(), user_id: userId, kind, source: 'manual', title: title || null, route_id: routeId,
    started_at: new Date(start).toISOString(), ended_at: new Date(start + secs * 1000).toISOString(),
    duration_seconds: secs, moving_seconds: kind === 'deporte' ? null : secs,
    distance_m: distanceKm ? Math.round(Number(distanceKm) * 1000) : null, track: null, intensity, note: note || null,
  };
  await enqueue({ kind: 'upsert', table: 'activities', rows: [row], onConflict: 'client_id', label: title || KINDS[kind].label });
  await rememberLocal(userId, row);
  return row;
}

export async function updateActivity(userId, row, values) {
  await enqueue({ kind: 'update', table: 'activities', values, eq: { client_id: row.client_id, user_id: userId }, label: 'Recorrido' });
  const list = (await kvGet(`actividades_${userId}`)) || [];
  await kvSet(`actividades_${userId}`, list.map((r) => (r.client_id === row.client_id ? { ...r, ...values } : r)));
}

export async function deleteActivity(userId, row) {
  await enqueue({ kind: 'delete', table: 'activities', eq: { client_id: row.client_id, user_id: userId }, label: 'Recorrido' });
  const list = (await kvGet(`actividades_${userId}`)) || [];
  await kvSet(`actividades_${userId}`, list.filter((r) => r.client_id !== row.client_id));
}

async function rememberLocal(userId, row) {
  const list = (await kvGet(`actividades_${userId}`)) || [];
  await kvSet(`actividades_${userId}`, [row, ...list.filter((r) => r.client_id !== row.client_id)]);
}

// Lista de actividades (últimos 2 años), con copia local para usar sin señal.
export async function loadActivities(userId) {
  const key = `actividades_${userId}`;
  const local = (await kvGet(key)) || [];
  try {
    const since = new Date(Date.now() - 730 * 864e5).toISOString();
    const { data, error } = await supabase.from('activities').select('*').eq('user_id', userId).gte('started_at', since).order('started_at', { ascending: false }).limit(1000);
    if (error) throw error;
    const ids = new Set((data || []).map((r) => r.client_id));
    // Lo cargado sin señal que todavía no subió también se muestra.
    const merged = [...local.filter((r) => !ids.has(r.client_id) && Date.now() - new Date(r.started_at).getTime() < 7 * 864e5), ...(data || [])]
      .sort((a, b) => new Date(b.started_at) - new Date(a.started_at));
    await kvSet(key, merged);
    return merged;
  } catch {
    return local;
  }
}

// ---------- Trayectos guardados ----------
export async function loadRoutes(userId) {
  const key = `trayectos_${userId}`;
  try {
    const { data, error } = await supabase.from('routes').select('*').eq('user_id', userId).order('created_at', { ascending: true });
    if (error) throw error;
    await kvSet(key, data || []);
    return data || [];
  } catch {
    return (await kvGet(key)) || [];
  }
}

export async function saveRoute(userId, route) {
  const row = { id: route.id || newId(), user_id: userId, name: route.name, kind: route.kind || 'bici', distance_m: Math.round(Number(route.km) * 1000) };
  await enqueue({ kind: 'upsert', table: 'routes', rows: [row], onConflict: 'id', label: 'Trayecto' });
  const list = (await kvGet(`trayectos_${userId}`)) || [];
  await kvSet(`trayectos_${userId}`, [...list.filter((r) => r.id !== row.id), row]);
  return row;
}

export async function deleteRoute(userId, id) {
  await enqueue({ kind: 'delete', table: 'routes', eq: { id, user_id: userId }, label: 'Trayecto' });
  const list = (await kvGet(`trayectos_${userId}`)) || [];
  await kvSet(`trayectos_${userId}`, list.filter((r) => r.id !== id));
}

// ---------- Números ----------
// Velocidad media por tipo con lo medido (km/h) y ritmo (min/km).
export function averages(list, days = 90) {
  const since = Date.now() - days * 864e5;
  const out = {};
  for (const kind of ['bici', 'trote', 'caminata']) {
    const rows = list.filter((r) => r.kind === kind && r.distance_m > 200 && new Date(r.started_at).getTime() >= since);
    const m = rows.reduce((s, r) => s + Number(r.distance_m), 0);
    const t = rows.reduce((s, r) => s + (r.moving_seconds || r.duration_seconds || 0), 0);
    out[kind] = t > 0 && m > 0 ? { kmh: (m / 1000) / (t / 3600), paceSecKm: t / (m / 1000) } : null;
  }
  return out;
}

export const fmtKm = (m) => `${(Number(m) / 1000).toFixed(1).replace('.', ',')} km`;
export function fmtPace(secKm) {
  if (!secKm || !Number.isFinite(secKm)) return '—';
  const s = Math.round(secKm);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} min/km`;
}
export const fmtKmh = (kmh) => (kmh ? `${kmh.toFixed(1).replace('.', ',')} km/h` : '—');
export function fmtHms(sec) {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (!h && !m) return `${s} s`;
  return h ? `${h} h ${String(m).padStart(2, '0')} min` : `${m} min`;
}
// Tiempo estimado de un trayecto con la velocidad propia.
export function estimate(distanceM, avg, fallbackKmh) {
  const kmh = avg?.kmh || fallbackKmh;
  return fmtHms((Number(distanceM) / 1000) / kmh * 3600);
}

// Dibujo del recorrido como SVG (sin mapa, funciona sin conexión).
export function trackSvg(points, { w = 320, h = 180 } = {}) {
  if (!points || points.length < 2) return '';
  const lats = points.map((p) => p[0]);
  const lngs = points.map((p) => p[1]);
  const minLat = Math.min(...lats); const maxLat = Math.max(...lats);
  const minLng = Math.min(...lngs); const maxLng = Math.max(...lngs);
  const k = Math.cos(((minLat + maxLat) / 2) * Math.PI / 180);
  const spanX = (maxLng - minLng) * k || 1e-6;
  const spanY = (maxLat - minLat) || 1e-6;
  const scale = Math.min((w - 24) / spanX, (h - 24) / spanY);
  const ox = (w - spanX * scale) / 2;
  const oy = (h - spanY * scale) / 2;
  const xy = points.map((p) => [ox + (p[1] - minLng) * k * scale, h - (oy + (p[0] - minLat) * scale)]);
  const d = xy.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
  const [sx, sy] = xy[0];
  const [ex, ey] = xy[xy.length - 1];
  return `<svg class="track" viewBox="0 0 ${w} ${h}" role="img" aria-label="Dibujo del recorrido"><path d="${d}" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/><circle cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="6" class="track-start"/><circle cx="${ex.toFixed(1)}" cy="${ey.toFixed(1)}" r="6" class="track-end"/></svg>`;
}
