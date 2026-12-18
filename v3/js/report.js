// Reporte PDF del período: sesiones con notas y cambios del coach, detalle por ejercicio,
// volumen, recorridos y otros entrenamientos.
import { esc } from './ui.js';
import { byExercise, bestOf, weeklyVolume, weeklyKm, summary, lineChart, barChart } from './stats.js';
import { fmtDuration, fmtKg, setsSummary, describeChange } from './data.js';
import { fmtKm, fmtKmh, fmtPace, fmtHms } from './activity.js';

const VENDOR = new URL('../../vendor/html2pdf-0.10.1.bundle.min.js', import.meta.url).href;
const pad = (n) => String(n).padStart(2, '0');
const dmy = (s) => { const d = new Date(String(s).length === 10 ? `${s}T12:00` : s); return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`; };
const longDate = (d) => d.toLocaleDateString('es-AR', { day: 'numeric', month: 'long', year: 'numeric' });
const KIND = { bici: 'Bici', trote: 'Correr', caminata: 'Caminata', deporte: 'Deporte' };

function loadLib() {
  if (window.html2pdf) return Promise.resolve(window.html2pdf);
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = VENDOR;
    s.onload = () => resolve(window.html2pdf);
    s.onerror = () => reject(new Error('No se pudo cargar el generador de PDF.'));
    document.head.appendChild(s);
  });
}

const CSS = `
.report { width: 700px; padding: 0; background: #FBF8F1; color: #1A2333; font-family: Montserrat, Arial, sans-serif; font-size: 11px; line-height: 1.45; }
.report h1 { font-size: 22px; margin: 18px 0 4px; color: #1A2333; }
.report h2 { font-size: 15px; margin: 18px 0 6px; color: #1F3A5F; page-break-after: avoid; }
.report h3 { font-size: 12px; margin: 12px 0 4px; }
.report .top { display: flex; justify-content: space-between; border-bottom: 2px solid #1F3A5F; padding-bottom: 6px; }
.report .brand { font-weight: 800; font-size: 16px; color: #1F3A5F; }
.report .muted { color: #5F5A50; }
.report table { width: 100%; border-collapse: collapse; margin: 4px 0 8px; }
.report th { text-align: left; font-weight: 700; color: #5F5A50; border-bottom: 1px solid #DCD2BF; padding: 4px 6px; font-size: 10px; }
.report td { border-bottom: 1px solid #E7DFCD; padding: 4px 6px; vertical-align: top; }
.report .cards { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin: 8px 0; }
.report .cards div { border: 1px solid #DCD2BF; border-radius: 8px; padding: 8px; }
.report .cards strong { display: block; font-size: 16px; }
.report .chart { display: block; margin: 4px 0 8px; }
.report .chart .grid { stroke: #E7DFCD; stroke-width: 1; }
.report .chart .axis { fill: #5F5A50; font-size: 10px; }
.report .chart .line { fill: none; stroke: #2F5D46; stroke-width: 2.5; }
.report .chart .dot { fill: #2F5D46; }
.report .chart .bar.s0 { fill: #1F3A5F; } .report .chart .bar.s1 { fill: #7A5638; } .report .chart .bar.s2 { fill: #2F5D46; }
.report .legend span { margin-right: 12px; } .report .legend i { display: inline-block; width: 10px; height: 10px; border-radius: 2px; margin-right: 4px; vertical-align: -1px; }
.report .avoid { page-break-inside: avoid; }
.report .note { color: #5F5A50; font-size: 10px; }
.report .tag { display: inline-block; padding: 1px 6px; border-radius: 6px; background: #E7DFCD; font-size: 9px; margin-right: 4px; }
`;

export function reportHtml({ logs, sessions, activities, range, email }) {
  const sum = summary({ logs, sessions, activities });
  const exercises = byExercise(logs);
  const vol = weeklyVolume(logs).map((v) => ({ label: v.week, value: Math.round(v.kg) }));
  const km = weeklyKm(activities).map((r) => ({ label: r.week, bici: r.bici, trote: r.trote, caminata: r.caminata }));
  const trips = activities.filter((a) => a.kind !== 'deporte').sort((a, b) => new Date(a.started_at) - new Date(b.started_at));
  const sports = activities.filter((a) => a.kind === 'deporte').sort((a, b) => new Date(a.started_at) - new Date(b.started_at));
  const changes = sessions.flatMap((s) => (s.changes || []).map((c) => ({ date: s.session_date, c })));
  const period = `Del ${longDate(range.from)} al ${longDate(range.to)}`;

  const tripStats = ['bici', 'trote', 'caminata'].map((k) => {
    const rows = trips.filter((t) => t.kind === k && Number(t.distance_m) > 0);
    if (!rows.length) return '';
    const m = rows.reduce((s, r) => s + Number(r.distance_m), 0);
    const t = rows.reduce((s, r) => s + (r.moving_seconds || r.duration_seconds), 0);
    const best = rows.reduce((b, r) => { const sp = (Number(r.distance_m) / 1000) / ((r.moving_seconds || r.duration_seconds) / 3600); return sp > b ? sp : b; }, 0);
    const avg = k === 'bici' ? fmtKmh((m / 1000) / (t / 3600)) : fmtPace(t / (m / 1000));
    const bestTxt = k === 'bici' ? fmtKmh(best) : fmtPace(3600 / best);
    return `<tr><td>${KIND[k]}</td><td>${rows.length}</td><td>${fmtKm(m)}</td><td>${fmtHms(t)}</td><td>${avg}</td><td>${bestTxt}</td></tr>`;
  }).join('');

  return `<div class="report">
    <div class="top"><span class="brand">HAT</span><span class="muted">Reporte de entrenamiento · ${esc(email)}</span></div>
    <h1>Resumen</h1>
    <p class="muted">${period}. Generado el ${longDate(new Date())}.</p>
    <div class="cards">
      <div><strong>${sum.sessions}</strong>sesiones de gimnasio</div>
      <div><strong>${fmtHms(sum.sessionSecs)}</strong>en el gimnasio</div>
      <div><strong>${(sum.volume / 1000).toFixed(1).replace('.', ',')} t</strong>levantadas (${sum.sets} series)</div>
      <div><strong>${fmtKm(sum.km * 1000)}</strong>en bici y a pie</div>
      <div><strong>${trips.length}</strong>recorridos</div>
      <div><strong>${sports.length}</strong>otros entrenamientos (${fmtHms(sports.reduce((s, a) => s + a.duration_seconds, 0))})</div>
    </div>

    <h2>Sesiones</h2>
    ${sessions.length ? `<table><thead><tr><th>Fecha</th><th>Duración</th><th>Al empezar</th><th>Al terminar</th><th>Cambios del coach</th></tr></thead><tbody>
      ${sessions.map((s) => `<tr class="avoid"><td>${dmy(s.session_date)}</td><td>${fmtDuration(s.duration_seconds * 1000)}</td><td>${esc(s.note_start || '')}</td><td>${esc(s.note_end || '')}</td>
        <td>${(s.changes || []).map((c) => `${esc(describeChange(c))}${c.permanente ? ' <span class="tag">en la rutina</span>' : ' <span class="tag">solo ese día</span>'}`).join('<br>')}</td></tr>`).join('')}
    </tbody></table>` : '<p class="muted">Sin sesiones registradas.</p>'}

    ${changes.length ? `<h2>Cambios temporales de la rutina</h2><table><thead><tr><th>Fecha</th><th>Cambio</th><th>Motivo</th></tr></thead><tbody>
      ${changes.map(({ date, c }) => `<tr class="avoid"><td>${dmy(date)}</td><td>${esc(describeChange(c))}${c.permanente ? ' (quedó en la rutina)' : ''}</td><td>${esc(c.reason || '')}</td></tr>`).join('')}</tbody></table>` : ''}

    <h2>Volumen semanal</h2>
    <p class="note">Kilos totales levantados (peso × repeticiones) por semana, desde el lunes. Eje vertical en kg.</p>
    ${vol.length ? barChart(vol, { unit: 'kg', w: 600, h: 200 }) : '<p class="muted">Sin datos.</p>'}

    <h2 style="page-break-before: always">Detalle por ejercicio</h2>
    ${exercises.map((ex) => {
      const pts = ex.days.map((d) => ({ x: d.date, y: bestOf(ex, d) }));
      return `<div class="avoid"><h3>${esc(ex.name)}</h3>
        ${pts.length > 1 ? lineChart(pts, { unit: ex.type === 'tiempo' ? 's' : 'kg', w: 600, h: 150 }) : ''}
        <table><thead><tr><th>Fecha</th><th>Series</th><th>${ex.type === 'tiempo' ? 'Mejor tiempo' : 'Mejor serie'}</th></tr></thead><tbody>
        ${ex.days.map((d) => { const top = ex.type === 'tiempo' ? `${bestOf(ex, d)} s` : (() => { const s = d.sets.reduce((a, x) => (x.weight > a.weight ? x : a), d.sets[0]); return `${fmtKg(s.weight)} kg × ${s.reps}`; })(); return `<tr><td>${dmy(d.date)}</td><td>${esc(setsSummary(ex.type, d.sets))}</td><td>${top}</td></tr>`; }).join('')}
        </tbody></table></div>`;
    }).join('') || '<p class="muted">Sin series en este período.</p>'}

    <h2>Recorridos</h2>
    ${tripStats ? `<table><thead><tr><th>Tipo</th><th>Salidas</th><th>Distancia</th><th>En movimiento</th><th>Promedio</th><th>Mejor</th></tr></thead><tbody>${tripStats}</tbody></table>` : '<p class="muted">Sin recorridos en este período.</p>'}
    ${km.length ? `<h3>Kilómetros por semana</h3><div class="legend"><span><i style="background:#1F3A5F"></i>Bici</span><span><i style="background:#7A5638"></i>Correr</span><span><i style="background:#2F5D46"></i>Caminata</span></div>${barChart(km, { unit: 'km', series: ['bici', 'trote', 'caminata'], w: 600, h: 180 })}` : ''}
    ${trips.length ? `<h3>Detalle de recorridos</h3><table><thead><tr><th>Fecha</th><th>Nombre</th><th>Tipo</th><th>Distancia</th><th>Tiempo</th><th>Velocidad o ritmo</th></tr></thead><tbody>
      ${trips.map((r) => { const t = r.moving_seconds || r.duration_seconds; const m = Number(r.distance_m) || 0; return `<tr class="avoid"><td>${dmy(r.started_at)}</td><td>${esc(r.title || '')}${r.source === 'manual' ? ' <span class="tag">a mano</span>' : ''}</td><td>${KIND[r.kind]}</td><td>${m ? fmtKm(m) : '—'}</td><td>${fmtHms(t)}</td><td>${m ? (r.kind === 'bici' ? fmtKmh((m / 1000) / (t / 3600)) : fmtPace(t / (m / 1000))) : '—'}</td></tr>`; }).join('')}
    </tbody></table>` : ''}

    <h2>Otros entrenamientos</h2>
    ${sports.length ? `<table><thead><tr><th>Fecha</th><th>Actividad</th><th>Duración</th><th>Intensidad</th><th>Comentario</th></tr></thead><tbody>
      ${sports.map((r) => `<tr class="avoid"><td>${dmy(r.started_at)}</td><td>${esc(r.title || 'Deporte')}</td><td>${fmtHms(r.duration_seconds)}</td><td>${esc(r.intensity || '')}</td><td>${esc(r.note || '')}</td></tr>`).join('')}
    </tbody></table>` : '<p class="muted">Sin otros entrenamientos en este período.</p>'}
    <p class="note">Ilustraciones del catálogo: Everkinetic (CC BY-SA 4.0).</p>
  </div>`;
}

export async function buildReport(data) {
  const html2pdf = await loadLib();
  const holder = document.createElement('div');
  holder.style.cssText = 'position:fixed;left:-10000px;top:0;';
  holder.innerHTML = `<style>${CSS}</style>${reportHtml(data)}`;
  document.body.appendChild(holder);
  const f = data.range.from; const t = data.range.to;
  const filename = `HAT reporte ${pad(f.getDate())}-${pad(f.getMonth() + 1)}-${f.getFullYear()} al ${pad(t.getDate())}-${pad(t.getMonth() + 1)}-${t.getFullYear()}.pdf`;
  try {
    const worker = html2pdf().set({
      margin: [12, 10, 14, 10], filename,
      image: { type: 'jpeg', quality: 0.95 },
      html2canvas: { scale: 2, backgroundColor: '#FBF8F1', useCORS: true },
      jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' },
      pagebreak: { mode: ['css', 'legacy'], avoid: ['tr', '.avoid'] },
    }).from(holder.querySelector('.report')).toPdf().get('pdf').then((pdf) => {
      const n = pdf.internal.getNumberOfPages();
      for (let i = 1; i <= n; i += 1) {
        pdf.setPage(i);
        pdf.setFontSize(8);
        pdf.setTextColor(95, 90, 80);
        pdf.text(`HAT · ${data.email} · Página ${i} de ${n}`, 105, 290, { align: 'center' });
      }
    });
    const native = window.Capacitor?.isNativePlatform?.();
    if (native && window.Capacitor.Plugins?.Filesystem && window.Capacitor.Plugins?.Share) {
      // En la app de Android no hay descargas: se guarda y se abre el menú para compartir o guardar.
      const uri = await worker.output('datauristring');
      const { Filesystem, Share } = window.Capacitor.Plugins;
      const res = await Filesystem.writeFile({ path: filename, data: uri.split(',')[1], directory: 'CACHE' });
      await Share.share({ title: 'Reporte de HAT', files: [res.uri], dialogTitle: 'Guardar o enviar el reporte' });
    } else {
      await worker.save();
    }
  } finally {
    holder.remove();
  }
}
