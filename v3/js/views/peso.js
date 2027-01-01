// Peso: anotar mediciones (también de días pasados), ver la evolución y elegir cada cuánto pesarse y cuándo avisar.
import { esc, toast } from '../ui.js';
import { DAY_NAMES, DAY_SHORT, MONTHS, dayIndex } from '../data.js';
import { localDate } from '../session.js';
import { lineChart, bindChartTips } from '../stats.js';
import { loadWeights, saveWeight, deleteWeight, weightSummary, missedMeasurement, freqText, FREQS, normalizeWeightSettings } from '../weight.js';
import { loadReminderSettings, saveReminderSettings } from '../reminders.js';
import { isNative, ensureNotifyPermission } from '../native.js';
import { openSheet } from './status.js';

const ICO = {
  back: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"></path></svg>',
  scale: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="3.5" width="17" height="17" rx="4"></rect><path d="M8 9a5 5 0 0 1 8 0l-2.5 2.2"></path></svg>',
};
const fmt = (n) => (Math.round(n * 10) / 10).toLocaleString('es-AR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const signed = (n) => (n > 0 ? `+${fmt(n)}` : n < 0 ? `−${fmt(Math.abs(n))}` : '0,0');
const parseDate = (s) => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, m - 1, d); };
const dateText = (s) => { const d = parseDate(s); return `${DAY_NAMES[dayIndex(d)].toLowerCase()} ${d.getDate()} de ${MONTHS[d.getMonth()]}${d.getFullYear() !== new Date().getFullYear() ? ` de ${d.getFullYear()}` : ''}`; };
const RANGES = [['3m', '3 meses', 91], ['6m', '6 meses', 183], ['1a', '1 año', 366], ['todo', 'Todo', 0]];

export async function renderPeso(root, { user }) {
  root.innerHTML = '<p class="muted" aria-busy="true">Cargando…</p>';
  let [list, settings] = await Promise.all([loadWeights(user.id), loadReminderSettings(user.id)]);
  let range = '3m';
  const wantsLog = /anotar=1/.test(location.hash);
  if (wantsLog) history.replaceState(null, '', '#/peso');

  // ---------- Anotar o editar una medición ----------
  function openLog({ item = null, date = null } = {}) {
    const today = localDate(Date.now());
    const d = item?.measured_on || date || today;
    const last = list[list.length - 1];
    const sheet = openSheet(`
      <h2 id="pw-title">${item ? 'Editar medición' : 'Anotar peso'}</h2>
      <label class="field">Fecha<input class="input" id="pw-date" type="date" max="${today}" value="${d}"></label>
      <label class="field">Peso (kg)<input class="input big-input" id="pw-kg" type="number" inputmode="decimal" step="0.1" min="20" max="400" value="${item ? item.kg : ''}" placeholder="${last ? fmt(last.kg).replace(',', '.') : 'Ej.: 72.5'}"></label>
      <label class="field">Nota (opcional)<input class="input" id="pw-note" value="${esc(item?.note || '')}" placeholder="Ej.: en ayunas, después del baño"></label>
      <p class="muted small" id="pw-same" hidden>Ese día ya tiene una medición: se reemplaza.</p>
      <div class="guide-actions">
        <button type="button" class="btn btn-primary btn-block" data-a="ok">Guardar</button>
        ${item ? '<button type="button" class="btn btn-outline btn-block danger" data-a="del">Borrar medición</button>' : ''}
        <button type="button" class="btn btn-ghost btn-block" data-a="no">Cancelar</button>
      </div>`, { labelledBy: 'pw-title' });
    const $ = (s) => sheet.el.querySelector(s);
    const checkSame = () => { $('#pw-same').hidden = !list.some((m) => m.measured_on === $('#pw-date').value && m.id !== item?.id); };
    $('#pw-date').addEventListener('change', checkSame);
    checkSame();
    setTimeout(() => $('#pw-kg').focus(), 80);
    sheet.el.addEventListener('click', async (e) => {
      const a = e.target.closest('[data-a]')?.dataset.a;
      if (!a) return;
      if (a === 'no') { sheet.close(); return; }
      if (a === 'del') { list = await deleteWeight(user.id, item.id); sheet.close(); toast('Medición borrada.'); draw(); return; }
      const kg = parseFloat(String($('#pw-kg').value).replace(',', '.'));
      const date = $('#pw-date').value;
      if (!date || date > today) { toast('Elegí una fecha de hoy o de antes.'); return; }
      if (!Number.isFinite(kg) || kg < 20 || kg > 400) { toast('Escribí tu peso en kilos, por ejemplo 72,5.'); $('#pw-kg').focus(); return; }
      list = await saveWeight(user.id, { id: item?.id, date, kg, note: $('#pw-note').value.trim() });
      sheet.close();
      toast(`Anotado: ${fmt(kg)} kg.`);
      draw();
    });
  }

  // ---------- Cada cuánto y cuándo avisar ----------
  function openSettings(first = false) {
    const w = { ...settings.weight };
    const sheet = openSheet(`
      <h2 id="ps-title">${first ? 'Registrar tu peso' : 'Cuándo te pesás'}</h2>
      <p class="muted small">Te avisamos a esa hora para que lo anotes. Si un día no lo anotás, lo podés cargar después.</p>
      <span class="field-label" id="ps-f">¿Cada cuánto?</span>
      <div class="chips" role="radiogroup" aria-labelledby="ps-f">${FREQS.map(([k, l]) => `<button type="button" class="chip" role="radio" data-freq="${k}" aria-checked="${w.freq === k}">${l}</button>`).join('')}</div>
      <div id="ps-day-box" ${w.freq === 'diaria' ? 'hidden' : ''}>
        <span class="field-label" id="ps-d">¿Qué día?</span>
        <div class="chips" role="radiogroup" aria-labelledby="ps-d">${DAY_SHORT.map((d, i) => `<button type="button" class="chip" role="radio" data-day="${i}" aria-checked="${w.day === i}" aria-label="${DAY_NAMES[i]}">${d}</button>`).join('')}</div>
      </div>
      <label class="field">Hora del aviso<input class="input" id="ps-time" type="time" value="${w.time}"></label>
      ${isNative() ? '' : '<p class="muted small">El aviso llega en la app de Android.</p>'}
      <div class="guide-actions">
        <button type="button" class="btn btn-primary btn-block" data-a="ok">${first ? 'Empezar a registrar' : 'Guardar'}</button>
        ${!first ? '<button type="button" class="btn btn-outline btn-block danger" data-a="off">Dejar de registrar mi peso</button>' : ''}
        <button type="button" class="btn btn-ghost btn-block" data-a="no">Cancelar</button>
      </div>`, { labelledBy: 'ps-title' });
    const $ = (s) => sheet.el.querySelector(s);
    const radio = (attr, set) => sheet.el.querySelectorAll(`[data-${attr}]`).forEach((b) => b.addEventListener('click', () => { set(b.dataset[attr]); sheet.el.querySelectorAll(`[data-${attr}]`).forEach((x) => x.setAttribute('aria-checked', String(x === b))); }));
    radio('freq', (v) => { w.freq = v; $('#ps-day-box').hidden = v === 'diaria'; });
    radio('day', (v) => { w.day = Number(v); });
    sheet.el.addEventListener('click', async (e) => {
      const a = e.target.closest('[data-a]')?.dataset.a;
      if (!a) return;
      if (a === 'no') { sheet.close(); return; }
      if (a === 'off') {
        settings = await saveReminderSettings(user.id, { ...settings, weight: { ...settings.weight, on: false } });
        sheet.close(); toast('Dejaste de registrar tu peso. Tus mediciones quedan guardadas.'); draw(); return;
      }
      const next = normalizeWeightSettings({ ...w, on: true, time: $('#ps-time').value || w.time, since: first || w.freq !== settings.weight.freq ? localDate(Date.now()) : w.since });
      settings = await saveReminderSettings(user.id, { ...settings, weight: next });
      if (isNative()) ensureNotifyPermission();
      sheet.close();
      toast(freqText(next));
      draw();
    });
  }

  function draw() {
    const w = settings.weight;
    if (!w.on && !list.length) {
      root.innerHTML = `
        <header class="view-header"><a class="icon-btn" href="#/progreso" aria-label="Volver">${ICO.back}</a><h1 class="h1 grow">Peso</h1></header>
        <section class="section card pad">
          <h2 class="h2">Registrá tu peso</h2>
          <p>Anotá tu peso cada cuánto quieras y mirá cómo cambia en un gráfico. HAT te avisa el día y la hora que elijas, y si un día no lo anotás lo cargás después.</p>
          <button type="button" class="btn btn-primary btn-block" id="enable">Empezar a registrar</button>
          <p class="muted small">Es opcional: si no lo activás, no te pregunta nada.</p>
        </section>`;
      root.querySelector('#enable').addEventListener('click', () => openSettings(true));
      return;
    }
    const sum = weightSummary(list);
    const missed = missedMeasurement(w, list);
    const days = RANGES.find((r) => r[0] === range)[2];
    const limit = days ? localDate(Date.now() - days * 86400000) : '';
    const shown = list.filter((m) => !limit || m.measured_on >= limit);
    const chart = shown.length >= 2
      ? lineChart(shown.map((m) => ({ x: m.measured_on, y: m.kg, tip: `${dateText(m.measured_on)}: ${fmt(m.kg)} kg` })), { unit: 'kg', tight: true })
      : `<p class="muted">${shown.length ? 'Con la próxima medición ya ves la línea.' : 'No hay mediciones en este período.'}</p>`;
    const rows = [...list].reverse().map((m, i, arr) => {
      const prev = arr[i + 1];
      const diff = prev ? Math.round((m.kg - prev.kg) * 10) / 10 : null;
      return `<li><button type="button" class="w-row" data-w="${esc(m.id)}"><span class="grow"><span class="ex-name">${fmt(m.kg)} kg</span><span class="ex-meta">${esc(dateText(m.measured_on))}${m.note ? `. ${esc(m.note)}` : ''}</span></span>${diff != null ? `<span class="w-diff">${signed(diff)}</span>` : ''}</button></li>`;
    }).join('');
    root.innerHTML = `
      <header class="view-header"><a class="icon-btn" href="#/progreso" aria-label="Volver">${ICO.back}</a><h1 class="h1 grow">Peso</h1></header>
      ${missed ? `<section class="section card pad missed"><p><strong>El ${esc(dateText(missed))} no anotaste tu peso.</strong> Si te pesaste, cargalo ahora.</p>
        <button type="button" class="btn btn-outline btn-block" id="log-missed">Cargar el del ${esc(dateText(missed).split(' ').slice(0, 2).join(' '))}</button></section>` : ''}
      <section class="section stats3">
        <div><strong>${sum ? `${fmt(sum.last.kg)} kg` : '—'}</strong><span>${sum ? esc(dateText(sum.last.measured_on).split(' ').slice(1, 4).join(' ')) : 'sin mediciones'}</span></div>
        <div><strong>${sum?.diffPrev != null ? signed(sum.diffPrev) : '—'}</strong><span>contra la anterior</span></div>
        <div><strong>${sum?.diff30 != null ? signed(sum.diff30) : '—'}</strong><span>en 30 días</span></div>
      </section>
      <button type="button" class="btn btn-primary btn-block section" id="log">Anotar peso</button>
      <section class="section card pad">
        <div class="row-between"><h2 class="h2">Evolución</h2></div>
        <div class="segmented" role="tablist" aria-label="Período">${RANGES.map(([k, l]) => `<button type="button" role="tab" data-range="${k}" aria-selected="${range === k}">${l}</button>`).join('')}</div>
        <div class="w-chart">${chart}</div>
      </section>
      <section class="section card pad">
        <div class="row-between"><h2 class="h2">Cuándo te pesás</h2><button type="button" class="link-btn" id="settings">${w.on ? 'Cambiar' : 'Activar'}</button></div>
        <p class="muted">${w.on ? esc(freqText(w)) : 'No tenés el registro activado: no hay avisos.'}</p>
      </section>
      <section class="section">
        <h2 class="h2">Mediciones</h2>
        ${rows ? `<ul class="edit-list">${rows}</ul>` : '<p class="muted">Todavía no anotaste ninguna. Podés cargar también las de antes, con su fecha.</p>'}
        <button type="button" class="btn btn-outline" id="log-past">Cargar una medición de otro día</button>
      </section>`;
    const $ = (s) => root.querySelector(s);
    $('#log').addEventListener('click', () => openLog());
    $('#log-past').addEventListener('click', () => openLog({ date: localDate(Date.now() - 86400000) }));
    $('#log-missed')?.addEventListener('click', () => openLog({ date: missed }));
    $('#settings').addEventListener('click', () => openSettings(!w.on));
    root.querySelectorAll('[data-range]').forEach((b) => b.addEventListener('click', () => { range = b.dataset.range; draw(); }));
    root.querySelectorAll('[data-w]').forEach((b) => b.addEventListener('click', () => openLog({ item: list.find((m) => m.id === b.dataset.w) })));
    bindChartTips(root);
  }

  draw();
  if (wantsLog) openLog();
}
