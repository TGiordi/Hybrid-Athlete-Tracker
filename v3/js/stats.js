// Datos para Progreso y el reporte: series, sesiones y actividades de un período.
import { supabase } from './config.js';
import { kvGet, kvSet } from './store.js';
import { loadActivities } from './activity.js';
import { localDate } from './session.js';
import { exerciseKey } from './data.js';

// Supabase devuelve como máximo 1000 filas por consulta: se pide por páginas.
async function fetchAll(build, pageSize = 1000) {
  const out = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await build().range(from, from + pageSize - 1);
    if (error) throw error;
    out.push(...(data || []));
    if (!data || data.length < pageSize) break;
  }
  return out;
}

export function periodRange(kind, custom = {}) {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const end = new Date(today.getTime() + 864e5 - 1);
  if (kind === 'semana') { const d = (today.getDay() + 6) % 7; return { from: new Date(today.getTime() - d * 864e5), to: end }; }
  if (kind === 'mes') return { from: new Date(now.getFullYear(), now.getMonth(), 1), to: end };
  if (kind === '3m') return { from: new Date(today.getTime() - 91 * 864e5), to: end };
  if (kind === 'todo') return { from: custom.first ? new Date(`${custom.first}T00:00`) : new Date(2020, 0, 1), to: end };
  const from = custom.from ? new Date(`${custom.from}T00:00`) : new Date(today.getTime() - 30 * 864e5);
  const to = custom.to ? new Date(`${custom.to}T23:59:59`) : end;
  return { from, to };
}

export async function loadPeriod(userId, { from, to }) {
  const f = localDate(from.getTime());
  const t = localDate(to.getTime());
  const cacheKey = `periodo_${userId}_${f}_${t}`;
  try {
    const [logs, sessions, acts] = await Promise.all([
      fetchAll(() => supabase.from('workout_logs').select('exercise_name, exercise_type, weight, reps, time_seconds, set_number, log_date, exercise_duration')
        .eq('user_id', userId).gte('log_date', f).lte('log_date', t).order('log_date', { ascending: true }).order('exercise_name').order('set_number')),
      fetchAll(() => supabase.from('workout_sessions').select('*').eq('user_id', userId).gte('session_date', f).lte('session_date', t).order('session_date', { ascending: true })),
      loadActivities(userId),
    ]);
    const activities = acts.filter((a) => { const d = new Date(a.started_at); return d >= from && d <= to; });
    const result = { logs, sessions, activities };
    await kvSet(cacheKey, result);
    return { ...result, fromCache: false };
  } catch {
    const cached = await kvGet(cacheKey);
    if (cached) return { ...cached, fromCache: true };
    throw new Error('Sin conexión y sin datos guardados para este período.');
  }
}

// Fecha del primer registro del usuario (series, sesiones o actividades), AAAA-MM-DD.
// Es el límite del calendario: antes de esa fecha no hay nada que mostrar.
export async function firstRecordDate(userId) {
  const key = `primer_registro_${userId}`;
  try {
    const [l, s, a] = await Promise.all([
      supabase.from('workout_logs').select('log_date').eq('user_id', userId).order('log_date', { ascending: true }).limit(1),
      supabase.from('workout_sessions').select('session_date').eq('user_id', userId).order('session_date', { ascending: true }).limit(1),
      supabase.from('activities').select('started_at').eq('user_id', userId).order('started_at', { ascending: true }).limit(1),
    ]);
    const dates = [l.data?.[0]?.log_date, s.data?.[0]?.session_date, a.data?.[0]?.started_at && localDate(new Date(a.data[0].started_at).getTime())].filter(Boolean).sort();
    const first = dates[0] || localDate(Date.now());
    await kvSet(key, first);
    return first;
  } catch {
    return (await kvGet(key)) || null;
  }
}

// Minutos y segundos para mostrar el tiempo de un ejercicio.
export function fmtExTime(sec) {
  if (!sec) return '';
  const m = Math.round(sec / 60);
  return m >= 1 ? `${m} min` : `${sec} s`;
}

// Agrupa las series por ejercicio y fecha.
export function byExercise(logs) {
  const map = new Map();
  for (const l of logs) {
    // El mismo ejercicio aunque cambien mayúsculas o tildes; se muestra con el nombre más reciente.
    const key = exerciseKey(l.exercise_name);
    if (!map.has(key)) map.set(key, { name: l.exercise_name, type: l.exercise_type === 'tiempo' ? 'tiempo' : 'carga', days: new Map() });
    const ex = map.get(key);
    ex.name = l.exercise_name;
    if (!ex.days.has(l.log_date)) ex.days.set(l.log_date, []);
    ex.days.get(l.log_date).push({ n: l.set_number, weight: Number(l.weight) || 0, reps: l.reps || 0, seconds: l.time_seconds || 0, dur: l.exercise_duration || 0 });
  }
  // dur: segundos desde que empezó el ejercicio hasta la última serie (lo guarda la sesión).
  return [...map.values()].map((ex) => ({ ...ex, days: [...ex.days.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([date, sets]) => ({ date, sets: sets.sort((a, b) => a.n - b.n), dur: Math.max(0, ...sets.map((x) => x.dur)) })) }))
    .sort((a, b) => b.days.length - a.days.length || a.name.localeCompare(b.name));
}

// Isometrías con peso: el progreso se mide en kilos (el tiempo suele quedar fijo).
export const isWeightedTime = (ex) => ex.type === 'tiempo' && ex.days.some((d) => d.sets.some((s) => s.weight > 0));
export const unitOf = (ex) => (ex.type === 'tiempo' && !isWeightedTime(ex) ? 's' : 'kg');

export function bestOf(ex, day) {
  if (ex.type === 'tiempo' && !isWeightedTime(ex)) return Math.max(...day.sets.map((s) => s.seconds));
  return Math.max(...day.sets.map((s) => s.weight));
}

// Texto de la mejor serie del día: "40 kg × 10", "45 s" o "40 kg × 45 s".
export function topSetText(ex, day) {
  if (ex.type === 'tiempo') {
    if (!isWeightedTime(ex)) return `${Math.max(...day.sets.map((s) => s.seconds))} s`;
    const t = day.sets.reduce((a, x) => (x.weight > a.weight ? x : a), day.sets[0]);
    return `${String(Math.round(t.weight * 100) / 100).replace('.', ',')} kg × ${t.seconds} s`;
  }
  const t = day.sets.reduce((a, x) => (x.weight > a.weight ? x : a), day.sets[0]);
  return `${String(Math.round(t.weight * 100) / 100).replace('.', ',')} kg × ${t.reps}`;
}

// Lunes de la semana de una fecha AAAA-MM-DD.
export function weekStart(dateStr) {
  const d = new Date(`${dateStr}T12:00`);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return localDate(d.getTime());
}

export function weeklyVolume(logs) {
  const map = new Map();
  for (const l of logs) {
    const w = weekStart(l.log_date);
    map.set(w, (map.get(w) || 0) + (Number(l.weight) || 0) * (l.reps || 0));
  }
  return [...map.entries()].sort().map(([week, kg]) => ({ week, kg }));
}

export function weeklyKm(activities) {
  const map = new Map();
  for (const a of activities) {
    if (!['bici', 'trote', 'caminata'].includes(a.kind) || !Number(a.distance_m)) continue;
    const w = weekStart(localDate(new Date(a.started_at).getTime()));
    const row = map.get(w) || { week: w, bici: 0, trote: 0, caminata: 0 };
    row[a.kind] += Number(a.distance_m) / 1000;
    map.set(w, row);
  }
  return [...map.values()].sort((a, b) => a.week.localeCompare(b.week));
}

export function summary({ logs, sessions, activities }) {
  const volume = logs.reduce((s, l) => s + (Number(l.weight) || 0) * (l.reps || 0), 0);
  const sessionSecs = sessions.reduce((s, x) => s + (x.duration_seconds || 0), 0);
  const actSecs = activities.reduce((s, a) => s + (a.duration_seconds || 0), 0);
  const km = activities.reduce((s, a) => s + (Number(a.distance_m) || 0), 0) / 1000;
  const dates = new Set([...logs.map((l) => l.log_date), ...sessions.map((x) => x.session_date)]);
  return { sessions: Math.max(sessions.length, dates.size), sets: logs.length, volume, sessionSecs, actSecs, km, activities: activities.length };
}

// ---------- Gráficos en SVG con ejes y unidades ----------
const niceStep = (max, ticks = 4) => {
  const raw = max / ticks;
  const pow = 10 ** Math.floor(Math.log10(raw || 1));
  const n = raw / pow;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * pow;
};
const fmtNum = (v) => (Math.round(v * 10) / 10).toLocaleString('es-AR');
const shortDate = (s) => { const [, m, d] = s.split('-'); return `${Number(d)}/${Number(m)}`; };

const tipAttr = (t) => ` data-tip="${String(t).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')}"`;

// points: [{ x: 'AAAA-MM-DD', y, tip? }]. Al tocar un punto se ve su valor (bindChartTips).
// tight: el eje arranca cerca del valor más bajo (para el peso del cuerpo, que cambia poco).
export function lineChart(points, { unit = 'kg', w = 340, h = 200, tight = false } = {}) {
  if (!points.length) return '';
  const L = 44; const R = 10; const T = 24; const B = 30;
  const max = Math.max(...points.map((p) => p.y));
  const min = Math.min(...points.map((p) => p.y));
  const pad = Math.max(0.5, (max - min) * 0.25);
  const base = tight ? min - pad : Math.min(min, max * 0.6);
  const top = tight ? max + pad : max;
  const step = niceStep(Math.max(tight ? 0.5 : 1, top - base));
  const lo = Math.max(0, Math.floor(base / step) * step);
  const hi = Math.ceil(top / step) * step || step;
  const x = (i) => L + (points.length === 1 ? (w - L - R) / 2 : (i * (w - L - R)) / (points.length - 1));
  const y = (v) => T + (h - T - B) * (1 - (v - lo) / (hi - lo || 1));
  let grid = '';
  for (let v = lo; v <= hi + 1e-9; v += step) grid += `<line x1="${L}" x2="${w - R}" y1="${y(v)}" y2="${y(v)}" class="grid"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end" class="axis">${fmtNum(v)}</text>`;
  const every = Math.ceil(points.length / 5);
  const labels = points.map((p, i) => (i % every === 0 || i === points.length - 1 ? `<text x="${x(i)}" y="${h - 10}" text-anchor="middle" class="axis">${shortDate(p.x)}</text>` : '')).join('');
  const d = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(p.y).toFixed(1)}`).join(' ');
  const colW = points.length > 1 ? (w - L - R) / (points.length - 1) : w - L - R;
  const dots = points.map((p, i) => `<circle cx="${x(i)}" cy="${y(p.y)}" r="3.5" class="dot" data-i="${i}"></circle>`).join('');
  const hits = points.map((p, i) => `<rect class="hit" x="${(x(i) - colW / 2).toFixed(1)}" y="${T}" width="${Math.max(colW, 14).toFixed(1)}" height="${h - T - B}" data-i="${i}" data-cx="${x(i).toFixed(1)}" data-cy="${y(p.y).toFixed(1)}"${tipAttr(p.tip || `${shortDate(p.x)}: ${fmtNum(p.y)} ${unit}`)}></rect>`).join('');
  return `<div class="chart-wrap"><svg class="chart" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="Gráfico de evolución en ${unit}. Tocá un punto para ver el valor.">${grid}<text x="${L - 6}" y="12" text-anchor="end" class="axis">${unit}</text>${labels}<path d="${d}" class="line"/>${dots}${hits}</svg></div>`;
}

// bars: [{ label: 'AAAA-MM-DD', value | series..., tip? }]
export function barChart(bars, { unit = 'kg', w = 340, h = 200, series = null } = {}) {
  if (!bars.length) return '';
  const L = 48; const R = 8; const T = 24; const B = 30;
  const keys = series || ['value'];
  const totals = bars.map((b) => keys.reduce((s, k) => s + (b[k] || 0), 0));
  const step = niceStep(Math.max(...totals) || 1);
  const hi = Math.ceil(Math.max(...totals) / step) * step || step;
  const bw = Math.min(28, ((w - L - R) / bars.length) * 0.7);
  const colW = (w - L - R) / bars.length;
  const x = (i) => L + ((i + 0.5) * (w - L - R)) / bars.length;
  const y = (v) => T + (h - T - B) * (1 - v / hi);
  let grid = '';
  for (let v = 0; v <= hi + 1e-9; v += step) grid += `<line x1="${L}" x2="${w - R}" y1="${y(v)}" y2="${y(v)}" class="grid"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end" class="axis">${fmtNum(v)}</text>`;
  const every = Math.ceil(bars.length / 6);
  const rects = bars.map((b, i) => {
    let acc = 0;
    return keys.map((k, si) => {
      const v = b[k] || 0;
      if (!v) return '';
      const r = `<rect x="${(x(i) - bw / 2).toFixed(1)}" y="${y(acc + v).toFixed(1)}" width="${bw.toFixed(1)}" height="${(y(acc) - y(acc + v)).toFixed(1)}" rx="3" class="bar s${si}" data-i="${i}"></rect>`;
      acc += v;
      return r;
    }).join('');
  }).join('');
  const hits = bars.map((b, i) => `<rect class="hit" x="${(x(i) - colW / 2).toFixed(1)}" y="${T}" width="${colW.toFixed(1)}" height="${h - T - B}" data-i="${i}" data-cx="${x(i).toFixed(1)}" data-cy="${y(totals[i]).toFixed(1)}"${tipAttr(b.tip || `${shortDate(b.label)}: ${fmtNum(totals[i])} ${unit}`)}></rect>`).join('');
  const labels = bars.map((b, i) => (i % every === 0 || i === bars.length - 1 ? `<text x="${x(i)}" y="${h - 10}" text-anchor="middle" class="axis">${shortDate(b.label)}</text>` : '')).join('');
  return `<div class="chart-wrap"><svg class="chart" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="Gráfico de barras en ${unit}. Tocá una barra para ver el valor.">${grid}<text x="${L - 6}" y="12" text-anchor="end" class="axis">${unit}</text>${rects}${labels}${hits}</svg></div>`;
}

// Muestra el valor del punto o la barra tocada. Se llama una vez por pantalla.
export function bindChartTips(root) {
  const hide = () => {
    root.querySelectorAll('.chart-tip').forEach((t) => t.remove());
    root.querySelectorAll('.chart .sel').forEach((e) => e.classList.remove('sel'));
  };
  root.addEventListener('click', (e) => {
    const hit = e.target.closest('.chart .hit');
    if (!hit) { if (!e.target.closest('.chart-tip')) hide(); return; }
    const wrap = hit.closest('.chart-wrap');
    const svg = wrap.querySelector('svg');
    const already = hit.classList.contains('sel');
    hide();
    if (already) return;
    hit.classList.add('sel');
    svg.querySelectorAll(`[data-i="${hit.dataset.i}"]:not(.hit)`).forEach((el) => el.classList.add('sel'));
    const vb = svg.viewBox.baseVal;
    const box = svg.getBoundingClientRect();
    const sx = box.width / vb.width; const sy = box.height / vb.height;
    const tip = document.createElement('div');
    tip.className = 'chart-tip';
    tip.setAttribute('role', 'status');
    tip.textContent = hit.dataset.tip;
    wrap.appendChild(tip);
    const cx = Number(hit.dataset.cx) * sx; const cy = Number(hit.dataset.cy) * sy;
    const half = tip.offsetWidth / 2;
    tip.style.left = `${Math.min(Math.max(cx, half + 2), box.width - half - 2)}px`;
    tip.style.top = `${Math.max(cy - 10, 0)}px`;
  });
}
