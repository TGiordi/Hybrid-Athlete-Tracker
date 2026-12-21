// Reporte PDF del período, dibujado directamente con jsPDF (texto real, tablas y gráficos vectoriales).
// Incluye sesiones con notas y cambios del coach, volumen, detalle por ejercicio (con el tiempo de cada uno),
// recorridos y otros entrenamientos. Tres modos: para imprimir (fondo blanco), claro u oscuro.
import { byExercise, bestOf, weeklyVolume, weeklyKm, summary, fmtExTime } from './stats.js';
import { fmtDuration, fmtKg, setsSummary, describeChange } from './data.js';
import { fmtKm, fmtKmh, fmtPace, fmtHms } from './activity.js';
import { nativePlugin, isNative } from './native.js';

const VENDOR = new URL('../../vendor/jspdf-4.2.1.umd.min.js', import.meta.url).href;
const KIND = { bici: 'Bici', trote: 'Correr', caminata: 'Caminata', deporte: 'Deporte' };

const THEMES = {
  imprimir: { bg: null, card: '#F4F4F2', ink: '#1A2333', muted: '#5F5A50', line: '#D9D6CF', head: '#ECEAE5', primary: '#1F3A5F', warm: '#7A5638', green: '#2F5D46', s: ['#1F3A5F', '#7A5638', '#2F5D46'] },
  claro: { bg: '#F3EEE3', card: '#FBF8F1', ink: '#1A2333', muted: '#5F5A50', line: '#DCD2BF', head: '#E7DFCD', primary: '#1F3A5F', warm: '#7A5638', green: '#2F5D46', s: ['#1F3A5F', '#7A5638', '#2F5D46'] },
  oscuro: { bg: '#11151B', card: '#19202A', ink: '#ECE5D4', muted: '#A49E91', line: '#2C3440', head: '#222B37', primary: '#86A9D6', warm: '#E08C52', green: '#82B79C', s: ['#86A9D6', '#E08C52', '#82B79C'] },
};

const pad2 = (n) => String(n).padStart(2, '0');
const dmy = (s) => { const d = new Date(String(s).length === 10 ? `${s}T12:00` : s); return `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${d.getFullYear()}`; };
const dm = (s) => { const [, m, d] = s.split('-'); return `${Number(d)}/${Number(m)}`; };
const longDate = (d) => d.toLocaleDateString('es-AR', { day: 'numeric', month: 'long', year: 'numeric' });
const num = (v, dec = 1) => (Math.round(v * 10 ** dec) / 10 ** dec).toLocaleString('es-AR');

function loadLib() {
  if (window.jspdf?.jsPDF) return Promise.resolve(window.jspdf.jsPDF);
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = VENDOR;
    s.onload = () => (window.jspdf?.jsPDF ? resolve(window.jspdf.jsPDF) : reject(new Error('Sin generador de PDF')));
    s.onerror = () => reject(new Error('No se pudo cargar el generador de PDF.'));
    document.head.appendChild(s);
  });
}

function niceStep(max, ticks = 4) {
  const raw = max / ticks; const pow = 10 ** Math.floor(Math.log10(raw || 1)); const n = raw / pow;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * pow;
}

// ---------- Armado de páginas ----------
class Page {
  constructor(doc, theme) {
    this.doc = doc; this.t = theme;
    this.W = 210; this.H = 297; this.M = 16; this.bottom = this.H - 18;
    this.y = this.M;
    this.paint();
  }
  paint() {
    if (this.t.bg) { this.doc.setFillColor(this.t.bg); this.doc.rect(0, 0, this.W, this.H, 'F'); }
  }
  get inner() { return this.W - 2 * this.M; }
  newPage() { this.doc.addPage(); this.paint(); this.y = this.M; }
  need(h) { if (this.y + h > this.bottom) this.newPage(); }
  font(size, bold = false, color = this.t.ink) { this.doc.setFont('Montserrat', bold ? 'bold' : 'normal'); this.doc.setFontSize(size); this.doc.setTextColor(color); }
  text(str, x, y, opts) { this.doc.text(str, x, y, opts); }
  wrap(str, width) { return this.doc.splitTextToSize(String(str ?? ''), width); }

  h1(str) { this.need(14); this.font(18, true); this.text(str, this.M, this.y + 6); this.y += 11; }
  // keep: alto de lo que viene después y tiene que quedar en la misma página que el título.
  h2(str, sub, keep = 22) {
    this.need((sub ? 18 : 12) + keep);
    this.y += 3;
    this.font(13, true, this.t.primary); this.text(str, this.M, this.y + 5); this.y += 8;
    if (sub) { this.font(8.5, false, this.t.muted); const lines = this.wrap(sub, this.inner); this.text(lines, this.M, this.y + 3); this.y += lines.length * 3.8 + 2; }
  }
  h3(str) { this.font(10.5, true); this.text(str, this.M, this.y + 4); this.y += 6.5; }
  para(str, size = 9, color = this.t.muted) {
    this.font(size, false, color);
    const lines = this.wrap(str, this.inner);
    this.need(lines.length * size * 0.45 + 2);
    this.text(lines, this.M, this.y + size * 0.38);
    this.y += lines.length * size * 0.45 + 2;
  }

  // Tabla con encabezado repetido en cada página y filas que se ajustan al texto.
  table(cols, rows, { size = 8.5 } = {}) {
    const total = cols.reduce((s, c) => s + c.w, 0);
    const widths = cols.map((c) => (c.w / total) * this.inner);
    const lineH = size * 0.42;
    const padY = 1.6;
    const header = () => {
      const h = lineH + padY * 2 + 0.6;
      this.doc.setFillColor(this.t.head);
      this.doc.roundedRect(this.M, this.y, this.inner, h, 1.2, 1.2, 'F');
      this.font(size - 0.5, true, this.t.muted);
      let x = this.M;
      cols.forEach((c, i) => { this.text(c.label, c.align === 'right' ? x + widths[i] - 2 : x + 2, this.y + padY + lineH * 0.85, { align: c.align === 'right' ? 'right' : 'left' }); x += widths[i]; });
      this.y += h;
    };
    this.need(lineH * 3 + 10);
    header();
    rows.forEach((row) => {
      this.font(size, false);
      const cells = row.map((v, i) => this.wrap(v ?? '', widths[i] - 4));
      const h = Math.max(...cells.map((c) => c.length)) * lineH * 1.2 + padY * 2;
      if (this.y + h > this.bottom) { this.newPage(); header(); }
      let x = this.M;
      cells.forEach((lines, i) => {
        const c = cols[i];
        this.font(size, Boolean(c.bold), c.muted ? this.t.muted : this.t.ink);
        this.text(lines, c.align === 'right' ? x + widths[i] - 2 : x + 2, this.y + padY + lineH * 0.82, { align: c.align === 'right' ? 'right' : 'left', lineHeightFactor: 1.2 });
        x += widths[i];
      });
      this.y += h;
      this.doc.setDrawColor(this.t.line); this.doc.setLineWidth(0.2);
      this.doc.line(this.M, this.y, this.M + this.inner, this.y);
    });
    this.y += 4;
  }

  // Tarjetas de resumen en grilla.
  cards(items, perRow = 3) {
    const gap = 3; const w = (this.inner - gap * (perRow - 1)) / perRow; const h = 17;
    const rowsN = Math.ceil(items.length / perRow);
    this.need(rowsN * (h + gap));
    items.forEach(([big, small], i) => {
      const x = this.M + (i % perRow) * (w + gap);
      const y = this.y + Math.floor(i / perRow) * (h + gap);
      this.doc.setFillColor(this.t.card); this.doc.setDrawColor(this.t.line); this.doc.setLineWidth(0.25);
      this.doc.roundedRect(x, y, w, h, 2, 2, 'FD');
      this.font(13, true); this.text(big, x + 4, y + 7.5);
      this.font(8, false, this.t.muted); this.text(this.wrap(small, w - 8)[0], x + 4, y + 13);
    });
    this.y += rowsN * (h + gap) + 2;
  }

  // Gráfico de barras (apiladas si hay varias series), con ejes y unidad.
  bars(data, { unit, keys = ['value'], h = 46 }) {
    if (!data.length) return;
    this.need(h + 16);
    const x0 = this.M + 12; const y0 = this.y + 6; const w = this.inner - 14;
    const totals = data.map((d) => keys.reduce((s, k) => s + (d[k] || 0), 0));
    const max = Math.max(...totals) || 1;
    const step = niceStep(max); const hi = Math.ceil(max / step) * step;
    this.doc.setLineWidth(0.15); this.doc.setDrawColor(this.t.line);
    this.font(7, false, this.t.muted);
    for (let v = 0; v <= hi + 1e-9; v += step) {
      const y = y0 + h - (v / hi) * h;
      this.doc.line(x0, y, x0 + w, y);
      this.text(num(v, step < 1 ? 1 : 0), x0 - 1.5, y + 1.2, { align: 'right' });
    }
    this.text(unit, x0 - 1.5, y0 - 3, { align: 'right' });
    const colW = w / data.length; const bw = Math.min(9, colW * 0.68);
    data.forEach((d, i) => {
      let acc = 0;
      keys.forEach((k, si) => {
        const v = d[k] || 0; if (!v) return;
        const bh = (v / hi) * h;
        this.doc.setFillColor(this.t.s[si]);
        this.doc.rect(x0 + colW * i + (colW - bw) / 2, y0 + h - (acc / hi) * h - bh, bw, bh, 'F');
        acc += v;
      });
    });
    this.font(7, false, this.t.muted);
    const every = Math.ceil(data.length / 8);
    data.forEach((d, i) => { if (i % every === 0 || i === data.length - 1) this.text(dm(d.label), x0 + colW * (i + 0.5), y0 + h + 4.5, { align: 'center' }); });
    this.y = y0 + h + 9;
  }

  // Gráfico de línea (mejor serie de cada sesión).
  line(points, { unit, h = 34 }) {
    if (points.length < 2) return;
    this.need(h + 14);
    const x0 = this.M + 12; const y0 = this.y + 6; const w = this.inner - 16;
    const max = Math.max(...points.map((p) => p.y)); const min = Math.min(...points.map((p) => p.y));
    const lo0 = Math.min(min, max * 0.6);
    const step = niceStep(Math.max(1, max - lo0)); const lo = Math.max(0, Math.floor(lo0 / step) * step); const hi = Math.ceil(max / step) * step || step;
    this.doc.setLineWidth(0.15); this.doc.setDrawColor(this.t.line);
    this.font(7, false, this.t.muted);
    for (let v = lo; v <= hi + 1e-9; v += step) {
      const y = y0 + h - ((v - lo) / (hi - lo || 1)) * h;
      this.doc.line(x0, y, x0 + w, y);
      this.text(num(v, 1), x0 - 1.5, y + 1.2, { align: 'right' });
    }
    this.text(unit, x0 - 1.5, y0 - 3, { align: 'right' });
    const px = (i) => x0 + (i * w) / (points.length - 1);
    const py = (v) => y0 + h - ((v - lo) / (hi - lo || 1)) * h;
    this.doc.setDrawColor(this.t.green); this.doc.setLineWidth(0.6);
    for (let i = 1; i < points.length; i += 1) this.doc.line(px(i - 1), py(points[i - 1].y), px(i), py(points[i].y));
    this.doc.setFillColor(this.t.green);
    points.forEach((p, i) => this.doc.circle(px(i), py(p.y), 0.8, 'F'));
    this.font(7, false, this.t.muted);
    const every = Math.ceil(points.length / 7);
    points.forEach((p, i) => { if (i % every === 0 || i === points.length - 1) this.text(dm(p.x), px(i), y0 + h + 4.5, { align: 'center' }); });
    this.y = y0 + h + 8;
  }

  legend(items) {
    this.need(6);
    let x = this.M;
    this.font(8, false, this.t.muted);
    items.forEach(([label, color]) => { this.doc.setFillColor(color); this.doc.rect(x, this.y + 0.6, 3, 3, 'F'); this.text(label, x + 4.5, this.y + 3.2); x += this.doc.getTextWidth(label) + 12; });
    this.y += 6;
  }
}

// ---------- Contenido ----------
function draw(p, { logs, sessions, activities, range, email }) {
  const sum = summary({ logs, sessions, activities });
  const exercises = byExercise(logs);
  const trips = activities.filter((a) => a.kind !== 'deporte').sort((a, b) => new Date(a.started_at) - new Date(b.started_at));
  const sports = activities.filter((a) => a.kind === 'deporte').sort((a, b) => new Date(a.started_at) - new Date(b.started_at));
  const changes = sessions.flatMap((s) => (s.changes || []).map((c) => ({ date: s.session_date, c })));
  const t = p.t;

  // Encabezado
  p.font(22, true, t.primary); p.text('HAT', p.M, p.y + 8);
  p.font(9, false, t.muted); p.text('Reporte de entrenamiento', p.M + 20, p.y + 8);
  p.text(email, p.W - p.M, p.y + 8, { align: 'right' });
  p.y += 12;
  p.doc.setDrawColor(t.primary); p.doc.setLineWidth(0.6); p.doc.line(p.M, p.y, p.W - p.M, p.y);
  p.y += 6;
  p.font(11, true); p.text(`Del ${longDate(range.from)} al ${longDate(range.to)}`, p.M, p.y + 4); p.y += 6;
  p.font(8.5, false, t.muted); p.text(`Generado el ${longDate(new Date())}`, p.M, p.y + 3); p.y += 8;

  p.cards([
    [String(sum.sessions), 'sesiones de gimnasio'],
    [fmtHms(sum.sessionSecs), 'en el gimnasio'],
    [`${num(sum.volume / 1000)} t`, `levantadas en ${sum.sets} series`],
    [fmtKm(sum.km * 1000), 'en bici y a pie'],
    [String(trips.length), 'recorridos'],
    [String(sports.length), `otros entrenamientos${sports.length ? `, ${fmtHms(sports.reduce((s, a) => s + a.duration_seconds, 0))}` : ''}`],
  ]);

  // Sesiones
  p.h2('Sesiones', 'Duración de cada sesión, cómo llegaste, cómo terminaste y los cambios que hizo el coach.');
  if (sessions.length) {
    p.table(
      [{ label: 'Fecha', w: 17 }, { label: 'Duración', w: 14 }, { label: 'Al empezar', w: 24 }, { label: 'Al terminar', w: 35 }, { label: 'Cambios del coach', w: 30 }],
      sessions.map((s) => [dmy(s.session_date), fmtDuration(s.duration_seconds * 1000), s.note_start || '', s.note_end || '',
        (s.changes || []).map((c) => `${describeChange(c)} (${c.permanente ? 'quedó en la rutina' : 'solo ese día'})`).join('\n')]),
    );
  } else p.para('Sin sesiones registradas en este período.');

  if (changes.length) {
    p.h2('Cambios temporales de la rutina');
    p.table([{ label: 'Fecha', w: 16 }, { label: 'Cambio', w: 48 }, { label: 'Motivo', w: 36 }],
      changes.map(({ date, c }) => [dmy(date), `${describeChange(c)}${c.permanente ? ' (quedó en la rutina)' : ''}`, c.reason || '']));
  }

  // Volumen
  const vol = weeklyVolume(logs).map((v) => ({ label: v.week, value: Math.round(v.kg) }));
  if (vol.length) {
    p.h2('Volumen semanal', 'Kilos totales levantados (peso × repeticiones) por semana. Cada barra empieza el lunes.', 64);
    p.bars(vol, { unit: 'kg' });
  }

  // Detalle por ejercicio
  if (exercises.length) {
    p.newPage();
    p.h1('Detalle por ejercicio');
    p.para('Mejor serie de cada sesión, todas las series y el tiempo que te llevó cada ejercicio (desde que lo empezaste hasta la última serie).');
    exercises.forEach((ex) => {
      const pts = ex.days.map((d) => ({ x: d.date, y: bestOf(ex, d) }));
      const startRows = Math.min(ex.days.length, 5);
      p.need(10 + (pts.length > 1 ? 50 : 0) + 10 + startRows * 5.5); // título, gráfico y el comienzo de la tabla juntos
      p.y += 2;
      p.h3(ex.name);
      p.line(pts, { unit: ex.type === 'tiempo' ? 's' : 'kg' });
      p.table([{ label: 'Fecha', w: 16 }, { label: 'Series', w: 50 }, { label: ex.type === 'tiempo' ? 'Mejor tiempo' : 'Mejor serie', w: 20 }, { label: 'Tiempo', w: 14, align: 'right', muted: true }],
        ex.days.map((d) => {
          const top = ex.type === 'tiempo' ? `${bestOf(ex, d)} s` : (() => { const s = d.sets.reduce((a, x) => (x.weight > a.weight ? x : a), d.sets[0]); return `${fmtKg(s.weight)} kg × ${s.reps}`; })();
          return [dmy(d.date), setsSummary(ex.type, d.sets), top, fmtExTime(d.dur) || '—'];
        }), { size: 8 });
    });
  }

  // Recorridos y otros entrenamientos
  p.newPage();
  p.h1('Recorridos y otros entrenamientos');
  const stats = ['bici', 'trote', 'caminata'].map((k) => {
    const rows = trips.filter((r) => r.kind === k && Number(r.distance_m) > 0);
    if (!rows.length) return null;
    const m = rows.reduce((s, r) => s + Number(r.distance_m), 0);
    const secs = rows.reduce((s, r) => s + (r.moving_seconds || r.duration_seconds), 0);
    const best = rows.reduce((b, r) => Math.max(b, (Number(r.distance_m) / 1000) / ((r.moving_seconds || r.duration_seconds) / 3600)), 0);
    return [KIND[k], String(rows.length), fmtKm(m), fmtHms(secs), k === 'bici' ? fmtKmh((m / 1000) / (secs / 3600)) : fmtPace(secs / (m / 1000)), k === 'bici' ? fmtKmh(best) : fmtPace(3600 / best)];
  }).filter(Boolean);
  p.h2('Resumen de recorridos');
  if (stats.length) p.table([{ label: 'Tipo', w: 14 }, { label: 'Salidas', w: 12 }, { label: 'Distancia', w: 16 }, { label: 'En movimiento', w: 18 }, { label: 'Promedio', w: 18 }, { label: 'Mejor', w: 18 }], stats);
  else p.para('Sin recorridos en este período.');
  const km = weeklyKm(activities).map((r) => ({ label: r.week, bici: r.bici, trote: r.trote, caminata: r.caminata }));
  if (km.length) {
    p.h2('Kilómetros por semana', '', 64);
    p.legend([['Bici', t.s[0]], ['Correr', t.s[1]], ['Caminata', t.s[2]]]);
    p.bars(km, { unit: 'km', keys: ['bici', 'trote', 'caminata'], h: 40 });
  }
  if (trips.length) {
    p.h2('Detalle de recorridos');
    p.table([{ label: 'Fecha', w: 15 }, { label: 'Nombre', w: 30 }, { label: 'Tipo', w: 12 }, { label: 'Distancia', w: 14 }, { label: 'Tiempo', w: 14 }, { label: 'Velocidad o ritmo', w: 17 }],
      trips.map((r) => {
        const secs = r.moving_seconds || r.duration_seconds; const m = Number(r.distance_m) || 0;
        return [dmy(r.started_at), `${r.title || ''}${r.source === 'manual' ? ' (anotado a mano)' : ''}`, KIND[r.kind], m ? fmtKm(m) : '—', fmtHms(secs), m ? (r.kind === 'bici' ? fmtKmh((m / 1000) / (secs / 3600)) : fmtPace(secs / (m / 1000))) : '—'];
      }));
  }
  p.h2('Otros entrenamientos', 'Partidos, deportes y actividades anotadas a mano.');
  if (sports.length) {
    p.table([{ label: 'Fecha', w: 15 }, { label: 'Actividad', w: 30 }, { label: 'Duración', w: 14 }, { label: 'Intensidad', w: 14 }, { label: 'Comentario', w: 37 }],
      sports.map((r) => [dmy(r.started_at), r.title || 'Deporte', fmtHms(r.duration_seconds), r.intensity || '', r.note || '']));
  } else p.para('Sin otros entrenamientos en este período.');
  p.y += 4;
  p.para('Ilustraciones de ejercicios de la app: Everkinetic (CC BY-SA 4.0).', 7.5);
}

export async function buildReport(data) {
  const jsPDF = await loadLib();
  const { MONTSERRAT_REGULAR, MONTSERRAT_BOLD } = await import('./report-fonts.js');
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true });
  doc.addFileToVFS('Montserrat-Regular.ttf', MONTSERRAT_REGULAR);
  doc.addFont('Montserrat-Regular.ttf', 'Montserrat', 'normal');
  doc.addFileToVFS('Montserrat-Bold.ttf', MONTSERRAT_BOLD);
  doc.addFont('Montserrat-Bold.ttf', 'Montserrat', 'bold');
  const theme = THEMES[data.mode] || THEMES.imprimir;
  const page = new Page(doc, theme);
  draw(page, data);

  // Pie de página con el número de página.
  const n = doc.getNumberOfPages();
  for (let i = 1; i <= n; i += 1) {
    doc.setPage(i);
    doc.setFont('Montserrat', 'normal'); doc.setFontSize(7.5); doc.setTextColor(theme.muted);
    doc.text(`HAT · ${data.email}`, page.M, page.H - 9);
    doc.text(`Página ${i} de ${n}`, page.W - page.M, page.H - 9, { align: 'right' });
  }

  const f = data.range.from; const t = data.range.to;
  const filename = `HAT reporte ${pad2(f.getDate())}-${pad2(f.getMonth() + 1)}-${f.getFullYear()} al ${pad2(t.getDate())}-${pad2(t.getMonth() + 1)}-${t.getFullYear()}.pdf`;
  const fs = isNative() ? nativePlugin('Filesystem') : null;
  const share = isNative() ? nativePlugin('Share') : null;
  if (fs && share) {
    // En la app de Android no hay descargas: se guarda y se abre el menú para compartirlo o guardarlo.
    const b64 = doc.output('datauristring').split(',')[1];
    const res = await fs.writeFile({ path: filename, data: b64, directory: 'CACHE' });
    await share.share({ title: 'Reporte de HAT', files: [res.uri], dialogTitle: 'Guardar o enviar el reporte' });
  } else {
    doc.save(filename);
  }
  return { pages: n, filename };
}
