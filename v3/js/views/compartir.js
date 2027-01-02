// Imagen para compartir un recorrido (historia o publicación de Instagram): el usuario elige el fondo
// y qué datos se ven. Se dibuja en un canvas y se comparte como PNG.
import { esc, toast } from '../ui.js';
import { loadActivities } from '../activity.js';
import { activityTitle } from './actividad.js';
import { idFromHash, longWhen, rideNumbers } from './salida.js';
import { tileSrc, project, fitZoom, ATTRIBUTION } from '../map.js';
import { isNative, nativePlugin } from '../native.js';

const BACK = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"></path></svg>';
const PREFS = 'hat_compartir';
const FORMATS = { historia: { label: 'Historia', w: 1080, h: 1920 }, post: { label: 'Publicación', w: 1080, h: 1350 } };
const BGS = {
  claro: { label: 'Mapa claro', tiles: 'light_all', base: '#ECE7DD', route: '#1F3A5F', casing: '#FFFFFF' },
  oscuro: { label: 'Mapa oscuro', tiles: 'dark_all', base: '#1B2028', route: '#E08C52', casing: '#11151B' },
  color: { label: 'Azul', tiles: null, route: '#F3EEE3', casing: null },
  transparente: { label: 'Transparente', tiles: null, route: '#FFFFFF', casing: null },
};
const S = 2; // cada tile de 256 px del mapa ocupa 512 px de la imagen (así se leen las calles)

function readPrefs() {
  try { return JSON.parse(localStorage.getItem(PREFS) || '{}'); } catch { return {}; }
}
function savePrefs(p) { try { localStorage.setItem(PREFS, JSON.stringify(p)); } catch { /* sin almacenamiento */ } }

const tiles = new Map();
function tile(url) {
  if (!tiles.has(url)) {
    tiles.set(url, new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = url;
    }));
  }
  return tiles.get(url);
}

// Achica la letra hasta que el texto entre en el ancho.
function fit(ctx, text, weight, size, maxW) {
  let s = size;
  ctx.font = `${weight} ${s}px Montserrat, system-ui, sans-serif`;
  while (s > 20 && ctx.measureText(text).width > maxW) { s -= 2; ctx.font = `${weight} ${s}px Montserrat, system-ui, sans-serif`; }
  return s;
}
function ellipsis(ctx, text, maxW) {
  if (ctx.measureText(text).width <= maxW) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(`${t}…`).width > maxW) t = t.slice(0, -1);
  return `${t.trimEnd()}…`;
}

export async function drawShareImage(canvas, row, opts) {
  const F = FORMATS[opts.format] || FORMATS.historia;
  const bg = BGS[opts.bg] || BGS.claro;
  const W = F.w; const H = F.h;
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, W, H);
  try { await document.fonts.load('800 60px Montserrat'); await document.fonts.load('500 30px Montserrat'); } catch { /* letra del sistema */ }

  const track = opts.show.recorrido && Array.isArray(row.track) && row.track.length > 1 ? row.track : null;
  const stats = rideNumbers(row).filter((n) => opts.show[n.key]);
  const title = opts.show.nombre ? activityTitle(row) : '';
  const date = opts.show.fecha ? longWhen(row.started_at) : '';
  const shadow = opts.bg === 'transparente';

  // Medidas del bloque de texto, de abajo hacia arriba.
  const tall = F.h > 1500;
  // Tamaños pensados para verse en el celular: la imagen mide 1080 px y se ve a unos 390.
  const T = tall ? { title: 78, date: 38, label: 36, value: 96, rowH: 196, brand: 46 } : { title: 66, date: 32, label: 30, value: 78, rowH: 156, brand: 40 };
  const M = 84;
  const cols = stats.length <= 1 ? 1 : tall ? 2 : stats.length <= 3 ? stats.length : stats.length === 4 ? 2 : 3;
  const rows = Math.ceil(stats.length / cols);
  const rowH = T.rowH;
  const brandH = T.brand + 24;
  const statsH = rows * rowH;
  const titleH = title ? T.title + 22 : 0;
  const dateH = date ? T.date + 22 : 0;
  const textH = titleH + dateH + (stats.length ? 40 + statsH : 0) + 36 + brandH;
  const textTop = H - M + 8 - textH;

  // Fondo
  if (opts.bg === 'color') {
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#24456F'); g.addColorStop(1, '#11151B');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  }
  // Cuadro del mapa: arriba del texto (con mapa de fondo, el mapa ocupa toda la imagen).
  const box = { x: M, y: M + 40, w: W - 2 * M, h: Math.max(240, textTop - M - 100) };
  let toXY = null;
  if (track) {
    const z = fitZoom(track, box.w / S, box.h / S);
    const xy = track.map((p) => project(p[0], p[1], z));
    const xs = xy.map((p) => p[0]); const ys = xy.map((p) => p[1]);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2; const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    const ox = box.x + box.w / 2 - cx * S; const oy = box.y + box.h / 2 - cy * S;
    toXY = (p) => { const [x, y] = project(p[0], p[1], z); return [ox + x * S, oy + y * S]; };
    if (bg.tiles) {
      ctx.fillStyle = bg.base; ctx.fillRect(0, 0, W, H);
      const T = 256 * S;
      const n = 2 ** z;
      const x0 = Math.floor(-ox / T); const x1 = Math.floor((W - ox) / T);
      const y0 = Math.floor(-oy / T); const y1 = Math.floor((H - oy) / T);
      const jobs = [];
      for (let tx = x0; tx <= x1; tx += 1) {
        for (let ty = y0; ty <= y1; ty += 1) {
          if (ty < 0 || ty >= n) continue;
          const wx = ((tx % n) + n) % n;
          jobs.push(tile(tileSrc(bg.tiles, z, wx, ty)).then((img) => { if (img) ctx.drawImage(img, ox + tx * T, oy + ty * T, T, T); }));
        }
      }
      await Promise.all(jobs);
    }
  } else if (bg.tiles) {
    ctx.fillStyle = opts.bg === 'oscuro' ? '#19202A' : '#24456F'; ctx.fillRect(0, 0, W, H);
  }

  // Degradé para que el texto se lea sobre el mapa.
  if (bg.tiles) {
    const g = ctx.createLinearGradient(0, textTop - 260, 0, H);
    g.addColorStop(0, 'rgba(12,16,22,0)');
    g.addColorStop(0.35, 'rgba(12,16,22,0.62)');
    g.addColorStop(1, 'rgba(12,16,22,0.92)');
    ctx.fillStyle = g; ctx.fillRect(0, textTop - 260, W, H - textTop + 260);
  }

  // Camino
  if (track && toXY) {
    const pts = track.map(toXY);
    const path = () => { ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); };
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    if (bg.casing) { path(); ctx.strokeStyle = bg.casing; ctx.lineWidth = 20; ctx.stroke(); }
    if (!bg.tiles) { ctx.save(); ctx.shadowColor = shadow ? 'rgba(0,0,0,0.45)' : 'rgba(243,238,227,0.35)'; ctx.shadowBlur = shadow ? 14 : 24; }
    path(); ctx.strokeStyle = bg.route; ctx.lineWidth = 11; ctx.stroke();
    if (!bg.tiles) ctx.restore();
    const dot = ([x, y], color) => { ctx.beginPath(); ctx.arc(x, y, 17, 0, Math.PI * 2); ctx.fillStyle = '#FFFFFF'; ctx.fill(); ctx.beginPath(); ctx.arc(x, y, 11, 0, Math.PI * 2); ctx.fillStyle = color; ctx.fill(); };
    dot(pts[0], '#2F5D46');
    dot(pts[pts.length - 1], '#7A5638');
  }

  // Texto
  ctx.save();
  if (shadow) { ctx.shadowColor = 'rgba(0,0,0,0.5)'; ctx.shadowBlur = 12; ctx.shadowOffsetY = 2; }
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#FFFFFF';
  let y = textTop;
  const maxW = W - 2 * M;
  if (title) {
    const s = fit(ctx, title, 800, T.title, maxW);
    ctx.font = `800 ${s}px Montserrat, system-ui, sans-serif`;
    ctx.fillText(ellipsis(ctx, title, maxW), M, y + T.title);
    y += titleH;
  }
  if (date) {
    ctx.font = `500 ${T.date}px Montserrat, system-ui, sans-serif`;
    ctx.fillStyle = 'rgba(255,255,255,0.8)';
    ctx.fillText(date, M, y + T.date + 4);
    y += dateH;
  }
  if (stats.length) {
    y += 40;
    const colW = maxW / cols;
    // Todos los números con el mismo tamaño: el que le sirve al más largo.
    const valueSize = Math.min(...stats.map((n) => fit(ctx, n.value, 800, cols === 1 ? T.value + 16 : T.value, colW - 28)));
    stats.forEach((n, i) => {
      const cx = M + (i % cols) * colW;
      const cy = y + Math.floor(i / cols) * rowH;
      ctx.fillStyle = 'rgba(255,255,255,0.78)';
      ctx.font = `500 ${T.label}px Montserrat, system-ui, sans-serif`;
      ctx.fillText(n.label, cx, cy + T.label);
      ctx.fillStyle = '#FFFFFF';
      const s = valueSize;
      ctx.font = `800 ${s}px Montserrat, system-ui, sans-serif`;
      ctx.fillText(n.value, cx, cy + T.label + s + 10);
    });
    y += statsH;
  }
  // Marca de HAT y crédito del mapa
  y += 36;
  ctx.fillStyle = '#FFFFFF';
  ctx.font = `800 ${T.brand}px Montserrat, system-ui, sans-serif`;
  ctx.fillText('HAT', M, y + T.brand + 4);
  const hatW = ctx.measureText('HAT').width;
  ctx.fillStyle = 'rgba(255,255,255,0.72)';
  ctx.font = `500 ${Math.round(T.brand * 0.62)}px Montserrat, system-ui, sans-serif`;
  ctx.fillText('Hybrid Athlete Tracker', M + hatW + 16, y + T.brand + 2);
  if (track && bg.tiles) {
    ctx.font = '500 22px Montserrat, system-ui, sans-serif';
    ctx.fillStyle = 'rgba(255,255,255,0.62)';
    ctx.textAlign = 'right';
    ctx.fillText(ATTRIBUTION, W - M, y + T.brand + 2);
    ctx.textAlign = 'left';
  }
  ctx.restore();
}

export async function renderCompartir(root, { user }) {
  const id = idFromHash();
  const list = await loadActivities(user.id);
  const row = list.find((r) => r.client_id === id);
  if (!row) { location.hash = '#/actividad'; return () => {}; }
  const nums = rideNumbers(row);
  const saved = readPrefs();
  const hasTrack = Array.isArray(row.track) && row.track.length > 1;
  const opts = {
    format: FORMATS[saved.format] ? saved.format : 'historia',
    bg: BGS[saved.bg] ? saved.bg : (hasTrack ? 'claro' : 'color'),
    show: { recorrido: true, nombre: true, fecha: true, distancia: true, tiempo: true, velocidad: true, ritmo: true, ...(saved.show || {}) },
  };
  if (!hasTrack && BGS[opts.bg].tiles) opts.bg = 'color';
  const toggles = [
    ...(hasTrack ? [{ key: 'recorrido', label: 'Recorrido' }] : []),
    { key: 'nombre', label: 'Nombre' }, { key: 'fecha', label: 'Fecha' },
    ...nums.map((n) => ({ key: n.key, label: n.label })),
  ];

  root.innerHTML = `
    <header class="view-header">
      <a class="icon-btn" href="#/salida?id=${encodeURIComponent(id)}" aria-label="Volver al recorrido">${BACK}</a>
      <h1 class="h1 grow">Compartir</h1>
    </header>
    <div class="share-preview section" data-bg="${opts.bg}"><canvas id="cv" aria-label="Vista previa de la imagen"></canvas></div>
    <section class="section">
      <span class="field-label">Formato</span>
      <div class="segmented" role="radiogroup" aria-label="Formato">${Object.entries(FORMATS).map(([k, f]) => `<button type="button" role="radio" data-format="${k}" aria-checked="${k === opts.format}">${f.label}</button>`).join('')}</div>
    </section>
    <section class="section">
      <span class="field-label">Fondo</span>
      <div class="chips-wrap" role="radiogroup" aria-label="Fondo">${Object.entries(BGS).filter(([, b]) => hasTrack || !b.tiles).map(([k, b]) => `<button type="button" role="radio" class="chip" data-bg="${k}" aria-checked="${k === opts.bg}">${b.label}</button>`).join('')}</div>
      <p class="muted small" id="bg-hint"></p>
    </section>
    <section class="section">
      <span class="field-label">Qué se ve</span>
      <div class="chips-wrap">${toggles.map((t) => `<button type="button" class="chip check" data-show="${t.key}" aria-pressed="${Boolean(opts.show[t.key])}">${esc(t.label)}</button>`).join('')}</div>
    </section>
    <section class="section stack">
      <button type="button" class="btn btn-primary btn-block" id="share">Compartir</button>
      <p class="muted small center">Se abre el menú del celular: elegí Instagram (historia o publicación) o guardala en la galería.</p>
    </section>`;

  const $ = (s) => root.querySelector(s);
  const cv = $('#cv');
  let seq = 0;
  async function redraw() {
    const my = ++seq;
    const off = document.createElement('canvas');
    await drawShareImage(off, row, opts);
    if (my !== seq) return;
    cv.width = off.width; cv.height = off.height;
    cv.getContext('2d').drawImage(off, 0, 0);
    root.querySelector('.share-preview').dataset.bg = opts.bg;
    $('#bg-hint').textContent = opts.bg === 'transparente' ? 'Sin fondo: en Instagram la podés poner encima de una foto tuya.' : '';
  }
  function persist() { savePrefs(opts); redraw(); }

  root.querySelectorAll('[data-format]').forEach((b) => b.addEventListener('click', () => {
    opts.format = b.dataset.format;
    root.querySelectorAll('[data-format]').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
    persist();
  }));
  root.querySelectorAll('.chips-wrap [data-bg]').forEach((b) => b.addEventListener('click', () => {
    opts.bg = b.dataset.bg;
    root.querySelectorAll('.chips-wrap [data-bg]').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
    persist();
  }));
  root.querySelectorAll('[data-show]').forEach((b) => b.addEventListener('click', () => {
    const k = b.dataset.show;
    opts.show[k] = !opts.show[k];
    b.setAttribute('aria-pressed', String(opts.show[k]));
    persist();
  }));

  $('#share').addEventListener('click', async () => {
    const btn = $('#share');
    btn.disabled = true;
    try {
      await redraw();
      const name = `HAT ${activityTitle(row).replace(/[^\p{L}\p{N} _-]+/gu, ' ').replace(/\s+/g, ' ').trim()}.png`;
      let dataUrl;
      try { dataUrl = cv.toDataURL('image/png'); } catch { toast('No se pudo armar la imagen con el mapa. Probá con otro fondo.'); return; }
      const fs = isNative() ? nativePlugin('Filesystem') : null;
      const share = isNative() ? nativePlugin('Share') : null;
      if (fs && share) {
        const res = await fs.writeFile({ path: name, data: dataUrl.split(',')[1], directory: 'CACHE' });
        await share.share({ title: 'Mi recorrido', files: [res.uri], dialogTitle: 'Compartir el recorrido' });
        return;
      }
      const blob = await (await fetch(dataUrl)).blob();
      const file = new File([blob], name, { type: 'image/png' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: 'Mi recorrido' });
      } else {
        const a = document.createElement('a');
        a.href = dataUrl; a.download = name; document.body.appendChild(a); a.click(); a.remove();
        toast('Imagen descargada.');
      }
    } catch (e) {
      if (!/cancel|abort/i.test(String(e?.message || e))) toast('No se pudo compartir la imagen.');
    } finally {
      btn.disabled = false;
    }
  });

  redraw();
  return () => { seq += 1; };
}
