// Guía de un ejercicio: qué se necesita y cómo se hace, con las ilustraciones del catálogo.
import { esc, toast } from '../ui.js';
import { loadCatalog, findFor, search, svgMarkup } from '../catalog.js';
import { openExternal } from '../native.js';
import { saveCatalogChoice, loadAthleteProfile, exerciseKey } from '../data.js';
import { kvGet, kvSet } from '../store.js';
import { openSheet } from './status.js';
import { callCoach, miniMarkdown, profileText } from './coach.js';

const SPARK = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l1.8 4.6L18.5 9l-4.7 1.4L12 15l-1.8-4.6L5.5 9l4.7-1.4z"></path><path d="M18 15l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z"></path></svg>';
const explainKey = (name) => `explica_${exerciseKey(name)}`;

// El coach explica el ejercicio con palabras. Se guarda en el celular para no gastar créditos cada vez.
async function openExplanation(ex, entry, { userId, fresh = false } = {}) {
  const key = explainKey(ex.name);
  const sheet = openSheet(`<h2 id="explain-title">${esc(ex.name)}</h2><p class="muted small">Explicación del coach</p><div class="explain-body coach-text"><p class="muted">El coach está armando la explicación…</p></div>`, { labelledBy: 'explain-title' });
  const body = sheet.el.querySelector('.explain-body');
  let saved = fresh ? null : await kvGet(key).catch(() => null);
  if (!saved) {
    try {
      let profile = '';
      try { profile = profileText(userId ? await loadAthleteProfile(userId) : null); } catch { /* sin datos */ }
      const { text, remaining } = await callCoach({
        action: 'explain_exercise', profile,
        exercise: {
          name: ex.name, type: ex.type === 'tiempo' ? 'por tiempo' : 'con repeticiones',
          scheme: ex.type === 'tiempo' ? `${ex.targetSec} s` : ex.scheme,
          sides: ex.sides === 2 ? 'de los dos lados (un lado y después el otro)' : 'a la vez',
          weight: ex.usesWeight === false ? 'sin peso' : 'con peso',
          notes: ex.notes || '',
          similar: entry ? { name: entry.name, equipment: entry.equipment, muscles: entry.muscles } : null,
        },
      });
      if (!text.trim()) throw new Error('El coach no respondió. Probá de nuevo.');
      saved = { text, at: Date.now() };
      kvSet(key, saved).catch(() => {});
      if (remaining !== undefined && remaining !== '∞') toast(`Te quedan ${remaining} créditos del coach.`);
    } catch (err) {
      body.innerHTML = `<p>${esc(err.message || 'No se pudo hablar con el coach.')}</p><div class="guide-actions"><button type="button" class="btn btn-ghost btn-block" data-close>Cerrar</button></div>`;
      body.querySelector('[data-close]').addEventListener('click', sheet.close);
      return;
    }
  }
  body.innerHTML = `${miniMarkdown(saved.text)}
    <p class="muted tiny">Lo explica el coach con inteligencia artificial. Si algo te duele, frená y consultalo con quien te entrena.</p>
    <div class="guide-actions">
      <button type="button" class="btn btn-outline btn-block" data-again>Pedir otra explicación (usa un crédito)</button>
      <button type="button" class="btn btn-ghost btn-block" data-close>Cerrar</button>
    </div>`;
  body.querySelector('[data-close]').addEventListener('click', sheet.close);
  body.querySelector('[data-again]').addEventListener('click', () => { sheet.close(); openExplanation(ex, entry, { userId, fresh: true }); });
}

async function figures(entry) {
  const labels = entry.img.length > 1 ? ['Posición inicial', 'Posición final'] : ['Posición'];
  const svgs = await Promise.all(entry.img.map(svgMarkup));
  return `<div class="guide-figs">${svgs.map((svg, i) => `<figure class="guide-fig">${svg || '<div class="guide-noimg"></div>'}<figcaption>${labels[i]}</figcaption></figure>`).join('')}</div>`;
}

export function guideBody(entry) {
  return `
    <div class="guide-tags">
      <div><span class="muted small">Qué necesitás</span><p>${entry.equipment.map(esc).join(', ')}</p></div>
      <div><span class="muted small">Músculos</span><p>${esc([...entry.muscles, ...entry.secondary].join(', '))}</p></div>
    </div>
    <h3 class="h3">Cómo se hace</h3>
    <ol class="guide-steps">${entry.steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>
    <p class="muted tiny">Ilustración: Everkinetic (CC BY-SA 4.0), colores adaptados.</p>`;
}

// ex: ejercicio de la rutina o de la sesión. userId permite guardar otra imagen elegida.
export async function openGuide(ex, { userId, onChange } = {}) {
  const sheet = openSheet(`<h2 id="guide-title">${esc(ex.name)}</h2><div class="guide-body"><p class="muted">Cargando…</p></div>`, { labelledBy: 'guide-title' });
  const body = sheet.el.querySelector('.guide-body');
  let entry = null;
  try { entry = await findFor(ex); } catch { /* sin catálogo */ }
  const yt = ex.youtubeUrl && /^[\w-]{6,}$/.test(ex.youtubeUrl) ? `https://www.youtube.com/watch?v=${ex.youtubeUrl}` : ex.youtubeUrl;
  const canChange = Boolean(userId && ex.routineId);
  body.innerHTML = entry
    ? `${entry.name.toLowerCase() !== ex.name.toLowerCase() ? `<p class="muted small">Imagen: ${esc(entry.name)}</p>` : ''}
       ${await figures(entry)}${guideBody(entry)}`
    : `<p>Este ejercicio no tiene imagen en el catálogo. Buscalo en YouTube o pedile al coach que te lo explique.</p>${canChange ? '<p class="muted small">Si encontrás uno parecido en el catálogo, elegilo y queda guardado para la próxima.</p>' : ''}`;
  // Búsqueda en YouTube con el nombre limpio (sin "Superserie:" ni "Circuito core:").
  const clean = String(ex.name).replace(/^\s*(superserie|circuito[^:]*)\s*:\s*/i, '').trim();
  const query = `${clean || ex.name} ejercicio cómo se hace`;
  const hasExplain = Boolean(await kvGet(explainKey(ex.name)).catch(() => null));
  const ytSearch = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
  body.insertAdjacentHTML('beforeend', `
    <div class="guide-actions">
    <button type="button" class="btn ${entry ? 'btn-outline' : 'btn-primary'} btn-block yt-btn" data-yt>
      <svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><rect x="2.5" y="5.5" width="19" height="13" rx="4"></rect><path d="M10 9.2v5.6l4.8-2.8z" fill="currentColor"></path></svg>
      Buscar en YouTube</button>
    <button type="button" class="btn btn-outline btn-block coach-btn" data-explain>${SPARK}${hasExplain ? 'Ver la explicación del coach' : 'Que me lo explique el coach'}</button>
    ${canChange ? `<button type="button" class="btn btn-outline btn-block" data-pick>${entry ? 'Cambiar imagen' : 'Elegir del catálogo'}</button>` : ''}
    ${yt ? '<button type="button" class="btn btn-ghost" data-video>Ver el video que tenías cargado</button>' : ''}
    <button type="button" class="btn btn-ghost btn-block" data-close>Cerrar</button>
    </div>`);
  body.querySelector('[data-yt]').addEventListener('click', () => openExternal(ytSearch));
  body.querySelector('[data-explain]').addEventListener('click', () => { sheet.close(); openExplanation(ex, entry, { userId }); });
  body.querySelector('[data-video]')?.addEventListener('click', () => openExternal(yt));
  body.querySelector('[data-close]').addEventListener('click', sheet.close);
  body.querySelector('[data-pick]')?.addEventListener('click', async () => {
    sheet.close();
    const picked = await pickFromCatalog(ex.name);
    if (!picked) return;
    await saveCatalogChoice(userId, ex.routineId, picked.id);
    ex.catalogId = picked.id;
    toast('Imagen guardada.');
    if (onChange) onChange(picked);
    openGuide(ex, { userId, onChange });
  });
}

// Selector del catálogo con búsqueda. Devuelve el ejercicio elegido o null.
export function pickFromCatalog(initial = '') {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    const sheet = openSheet(`
      <h2 id="pick-title">Elegir del catálogo</h2>
      <label class="field"><span class="sr-only">Buscar</span>
        <input class="input" type="search" id="pick-q" placeholder="Buscá por nombre, músculo o elemento" value="${esc(initial)}" autocomplete="off"></label>
      <ul class="pick-list" aria-live="polite"></ul>
      <button type="button" class="btn btn-ghost" data-close>Cancelar</button>`, { labelledBy: 'pick-title' });
    const list = sheet.el.querySelector('.pick-list');
    const input = sheet.el.querySelector('#pick-q');
    const obs = new MutationObserver(() => { if (!document.body.contains(sheet.el)) { obs.disconnect(); finish(null); } });
    obs.observe(document.body, { childList: true });
    let catalog = [];
    const draw = () => {
      const items = search(catalog, input.value, 40);
      list.innerHTML = items.length ? items.map((e) => `
        <li><button type="button" class="pick-item" data-id="${e.id}">
          <span class="pick-thumb" data-img="${e.img[0]}"></span>
          <span class="pick-text"><span class="pick-name">${esc(e.name)}</span><span class="muted small">${esc(e.equipment.join(', '))} · ${esc(e.muscles.join(', '))}</span></span>
        </button></li>`).join('') : '<li class="muted">No hay resultados. Probá con otra palabra.</li>';
      list.querySelectorAll('[data-img]').forEach(async (el) => { el.innerHTML = await svgMarkup(el.dataset.img); });
    };
    loadCatalog().then((c) => { catalog = c; draw(); }).catch(() => { list.innerHTML = '<li class="muted">No se pudo cargar el catálogo.</li>'; });
    let t = null;
    input.addEventListener('input', () => { clearTimeout(t); t = setTimeout(draw, 150); });
    list.addEventListener('click', (e) => {
      const b = e.target.closest('[data-id]');
      if (!b) return;
      finish(catalog.find((x) => x.id === b.dataset.id));
      sheet.close();
    });
    sheet.el.querySelector('[data-close]').addEventListener('click', () => { finish(null); sheet.close(); });
  });
}
