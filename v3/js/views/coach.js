// Coach con IA: chat, cambios en la rutina (solo hoy o guardados) y rutina nueva.
import { supabase } from '../config.js';
import { esc, toast, TOOLS_BTN } from '../ui.js';
import { kvGet, kvSet } from '../store.js';
import {
  DAY_KEYS, DAY_NAMES, dayIndex, loadRoutine, applyChanges, describeChange, saveRoutineDay,
  getTempChanges, setTempChanges, normDay, parseTarget, newId,
  loadHistory, loadAthleteProfile, saveAthleteProfile, saveSuggestedWeights, fmtKg,
} from '../data.js';
import { getActiveSession, replacePlan, localDate } from '../session.js';
import { openSheet } from './status.js';
import { loadMealPlan, dayMeals, loadMealLogs } from '../meals.js';
import { loadWeights, weightSummary } from '../weight.js';

const MAX_MSGS = 30;

// Markdown mínimo y seguro: negritas, listas y párrafos.
export function miniMarkdown(text) {
  const lines = esc(text).split('\n');
  let html = '';
  let inList = false;
  for (const raw of lines) {
    const line = raw.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
    const li = line.match(/^\s*(?:[-*•]|\d+\.)\s+(.*)/);
    if (li) { if (!inList) { html += '<ul>'; inList = true; } html += `<li>${li[1]}</li>`; continue; }
    if (inList) { html += '</ul>'; inList = false; }
    if (line.trim()) html += `<p>${line}</p>`;
  }
  if (inList) html += '</ul>';
  return html;
}

async function credits(userId) {
  try {
    const { data } = await supabase.from('profiles').select('ai_credits, has_infinite_credits').eq('id', userId).maybeSingle();
    return data ? (data.has_infinite_credits ? '∞' : data.ai_credits) : null;
  } catch { return null; }
}

export async function callCoach(body) {
  if (!navigator.onLine) throw new Error('El coach necesita conexión a internet.');
  const { data, error } = await supabase.functions.invoke('coach', { body });
  if (error) throw new Error('No se pudo hablar con el coach. Probá de nuevo en un rato.');
  if (data?.error) throw new Error(data.error);
  const text = data?.response?.candidates?.[0]?.content?.parts?.map((p) => p.text).join('') || '';
  return { text, remaining: data.remaining_credits };
}

const SEX = { hombre: 'Hombre', mujer: 'Mujer', otro: 'Prefiero no decir' };
// Experiencia con cada ejercicio (no con el entrenamiento en general).
const EX_EXP = { nunca: 'Nunca lo hice', alguna: 'Alguna vez', seguido: 'Lo hago seguido' };

export function profileText(pr) {
  if (!pr) return '';
  const age = pr.birth_year ? new Date().getFullYear() - pr.birth_year : null;
  return [
    pr.sex && pr.sex !== 'otro' ? SEX[pr.sex].toLowerCase() : '',
    age ? `${age} años` : '',
    pr.height_cm ? `${pr.height_cm} cm` : '',
    pr.weight_kg ? `${pr.weight_kg} kg` : '',
    pr.notes ? `lesiones o molestias: ${pr.notes}` : '',
  ].filter(Boolean).join(', ');
}
const profileComplete = (pr) => Boolean(pr && pr.height_cm && pr.weight_kg && pr.birth_year);

// Formulario corto con lo que el coach necesita para sugerir pesos. Devuelve el perfil guardado o null.
export function askProfile(user, current = null) {
  return new Promise((resolve) => {
    let saved = null;
    const pr = current || {};
    const chips = (name, map, value) => Object.entries(map).map(([k, l]) => `<button type="button" class="chip" data-${name}="${k}" aria-pressed="${value === k}">${l}</button>`).join('');
    const sheet = openSheet(`
      <h2 id="pr-title">Tus datos</h2>
      <p class="muted small">Con esto el coach puede sugerirte pesos para arrancar aunque nunca hayas hecho el ejercicio. Solo lo usa el coach.</p>
      <div class="two">
        <label class="field">Altura (cm)<input class="input" id="pr-h" type="number" inputmode="numeric" min="100" max="250" value="${pr.height_cm ?? ''}" placeholder="178"></label>
        <label class="field">Peso (kg)<input class="input" id="pr-w" type="number" inputmode="decimal" min="30" max="250" value="${pr.weight_kg ?? ''}" placeholder="75"></label>
      </div>
      <label class="field">Año de nacimiento<input class="input" id="pr-y" type="number" inputmode="numeric" min="1920" max="2020" value="${pr.birth_year ?? ''}" placeholder="2002"></label>
      <div class="field"><span>Sexo</span><div class="chips-wrap" id="pr-sex">${chips('sex', SEX, pr.sex)}</div></div>
      <label class="field">Lesiones o molestias (opcional)<input class="input" id="pr-n" maxlength="500" value="${esc(pr.notes || '')}" placeholder="Ej.: tendinitis en las rodillas"></label>
      <button type="button" class="btn btn-primary btn-block" data-ok>Guardar</button>`, { labelledBy: 'pr-title', onClose: () => resolve(saved) });
    let sex = pr.sex || null;
    sheet.el.addEventListener('click', async (e) => {
      const sx = e.target.closest('[data-sex]');
      if (sx) { sex = sx.dataset.sex; sheet.el.querySelectorAll('[data-sex]').forEach((b) => b.setAttribute('aria-pressed', String(b === sx))); return; }
      if (!e.target.closest('[data-ok]')) return;
      const num = (id) => { const v = parseFloat(String(sheet.el.querySelector(id).value).replace(',', '.')); return Number.isFinite(v) ? v : null; };
      const values = { height_cm: num('#pr-h'), weight_kg: num('#pr-w'), birth_year: num('#pr-y'), sex, notes: sheet.el.querySelector('#pr-n').value.trim() || null };
      if (!values.height_cm || values.height_cm < 100 || values.height_cm > 250) { toast('Poné tu altura en centímetros, por ejemplo 178.'); return; }
      if (!values.weight_kg || values.weight_kg < 30 || values.weight_kg > 250) { toast('Poné tu peso en kilos, por ejemplo 75.'); return; }
      if (!values.birth_year || values.birth_year < 1920 || values.birth_year > 2020) { toast('Poné tu año de nacimiento, por ejemplo 2002.'); return; }
      saved = await saveAthleteProfile(user.id, values);
      toast('Datos guardados.');
      sheet.close();
    });
  });
}

// Tope de seguridad para el peso de aproximación, más allá de lo que diga el coach.
// Con mancuernas el peso es el de una sola.
export function safeStartKg(kg, { exp, usualKg, bodyKg, name }) {
  const dumbbell = /mancuerna/i.test(name);
  const round = (v) => (dumbbell && v < 10 ? Math.floor(v) : Math.floor(v / 2.5) * 2.5);
  let cap;
  if (exp === 'seguido' && usualKg > 0) cap = usualKg * 0.7; // aproximación: 70 % de lo que ya usás
  else if (exp === 'alguna') cap = (dumbbell ? 0.18 : 0.6) * bodyKg;
  else cap = (dumbbell ? 0.12 : 0.4) * bodyKg; // nunca lo hizo: bien liviano
  return Math.max(0, round(Math.min(kg, cap)));
}

// Pregunta, ejercicio por ejercicio, si ya lo hizo y con cuánto. Devuelve la lista o null.
function askExperience(list) {
  return new Promise((resolve) => {
    let result = null;
    const state = list.map(() => ({ exp: 'nunca', usualKg: null }));
    const sheet = openSheet(`
      <h2 id="xp-title">¿Ya hiciste estos ejercicios?</h2>
      <p class="muted small">Así el coach te sugiere un peso de aproximación a tu medida. Si alguno lo hacés seguido, contale con cuánto.</p>
      <ul class="xp-list">${list.map((e, i) => `
        <li class="xp-row">
          <span class="ex-name">${esc(e.name)}</span>
          <div class="chips-wrap">${Object.entries(EX_EXP).map(([k, l]) => `<button type="button" class="chip" data-i="${i}" data-xp="${k}" aria-pressed="${k === 'nunca'}">${l}</button>`).join('')}</div>
          <label class="field xp-kg" data-kgrow="${i}" hidden>¿Con cuántos kilos? (opcional)<input class="input" data-kg="${i}" type="text" inputmode="decimal" placeholder="Ej.: 20"></label>
        </li>`).join('')}</ul>
      <button type="button" class="btn btn-primary btn-block" data-ok>Pedirle los pesos al coach</button>`, { labelledBy: 'xp-title', onClose: () => resolve(result) });
    sheet.el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-xp]');
      if (b) {
        const i = Number(b.dataset.i);
        state[i].exp = b.dataset.xp;
        sheet.el.querySelectorAll(`[data-xp][data-i="${i}"]`).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
        sheet.el.querySelector(`[data-kgrow="${i}"]`).hidden = b.dataset.xp !== 'seguido';
        return;
      }
      if (!e.target.closest('[data-ok]')) return;
      sheet.el.querySelectorAll('[data-kg]').forEach((inp) => {
        const v = parseFloat(String(inp.value).replace(',', '.'));
        state[Number(inp.dataset.kg)].usualKg = Number.isFinite(v) && v > 0 ? v : null;
      });
      result = list.map((e, i) => ({ ...e, exp: state[i].exp, usualKg: state[i].exp === 'seguido' ? state[i].usualKg : null }));
      sheet.close();
    });
  });
}

// Pesos para arrancar en ejercicios sin historial. exercises: lista concreta, o null para toda la rutina.
export async function openStartWeights(user, { exercises = null, onSaved, onCredits } = {}) {
  let profile = await loadAthleteProfile(user.id);
  if (!profileComplete(profile)) {
    profile = await askProfile(user, profile);
    if (!profileComplete(profile)) return;
  }
  const routine = await loadRoutine(user.id);
  const all = Object.values(routine.byDay || {}).flat();
  const names = [...new Set(all.map((e) => e.name))];
  const history = await loadHistory(user.id, names);
  let list = exercises || all.filter((e) => !history[e.name]?.sets?.length);
  list = list.filter((e, i, arr) => e.usesWeight !== false && arr.findIndex((x) => x.name === e.name) === i); // solo los que llevan peso
  if (!list.length) { toast('Todos tus ejercicios ya tienen pesos anotados: la app te propone los de la vez pasada.'); return; }
  const withExp = await askExperience(list);
  if (!withExp) return;

  const sheet = openSheet(`<h2 id="sw-title">Pesos para arrancar</h2><div class="sw-body"><p class="muted" aria-busy="true">El coach está calculando…</p></div>`, { labelledBy: 'sw-title' });
  const body = sheet.el.querySelector('.sw-body');
  let items = [];
  try {
    const { text, remaining } = await callCoach({
      action: 'starting_weights',
      profile: profileText(profile),
      exercises: withExp.map((e) => ({
        name: e.name, type: e.type, scheme: e.type === 'tiempo' ? `${e.targetSec} s${e.sides === 2 ? ' por lado' : ''}` : e.scheme, sets: e.sets, notes: e.notes || '',
        experience: EX_EXP[e.exp], usual_kg: e.usualKg,
      })),
    });
    if (remaining !== undefined && onCredits) onCredits(remaining);
    const parsed = JSON.parse(text.replace(/^```json\s*|```$/g, ''));
    const bodyKg = Number(profile.weight_kg) || 70;
    items = (Array.isArray(parsed) ? parsed : parsed.items || []).filter((x) => x && x.name && Number.isFinite(Number(x.kg)))
      .map((x) => {
        const ex = withExp.find((e) => e.name === String(x.name));
        if (!ex) return null;
        const kg = safeStartKg(Number(x.kg), { exp: ex.exp, usualKg: ex.usualKg, bodyKg, name: ex.name });
        return { name: ex.name, kg, note: String(x.note || '').slice(0, 120) };
      }).filter(Boolean);
    if (!items.length) throw new Error('El coach no pudo sugerir pesos. Probá de nuevo.');
  } catch (err) {
    body.innerHTML = `<p>${esc(err.message || 'No se pudo hablar con el coach.')}</p><button type="button" class="btn btn-ghost btn-block" data-close>Cerrar</button>`;
    body.querySelector('[data-close]').addEventListener('click', sheet.close);
    return;
  }
  body.innerHTML = `
    <p class="muted small">Son pesos de aproximación para la primera serie, calculados con tus datos (${esc(profileText(profile))}). Si te resulta muy fácil, subí de a poco: 2,5 kg por serie (1 kg en mancuernas livianas) hasta que cueste sin perder la técnica. Podés cambiar cualquier número antes de guardar.</p>
    <ul class="sw-list">${items.map((x, i) => `
      <li class="sw-row"><div class="grow"><span class="ex-name">${esc(x.name)}</span>${x.note ? `<span class="ex-meta">${esc(x.note)}</span>` : ''}</div>
        <label class="sw-kg"><input class="input" type="text" inputmode="decimal" data-i="${i}" value="${fmtKg(x.kg)}" aria-label="Kilos para ${esc(x.name)}"><span>kg</span></label></li>`).join('')}</ul>
    <button type="button" class="btn btn-primary btn-block" data-save>Guardar en la rutina</button>
    <button type="button" class="btn btn-ghost btn-block" data-edit-profile>Cambiar mis datos</button>`;
  body.querySelector('[data-edit-profile]').addEventListener('click', async () => { sheet.close(); const pr = await askProfile(user, profile); if (pr) openStartWeights(user, { exercises, onSaved, onCredits }); });
  body.querySelector('[data-save]').addEventListener('click', async () => {
    body.querySelectorAll('[data-i]').forEach((inp) => { const v = parseFloat(String(inp.value).replace(',', '.')); if (Number.isFinite(v) && v >= 0) items[Number(inp.dataset.i)].kg = v; });
    const toSave = [];
    for (const it of items) all.filter((e) => e.name === it.name).forEach((e) => toSave.push({ routineId: e.routineId, kg: it.kg }));
    await saveSuggestedWeights(user.id, toSave);
    toast('Pesos guardados: la sesión te los va a proponer en la primera serie.');
    sheet.close();
    if (onSaved) onSaved(items);
  });
}

export async function contextText(userId, { meals = true } = {}) {
  const parts = [];
  try { const pr = await loadAthleteProfile(userId); const t = profileText(pr); if (t) parts.push(`Datos del usuario: ${t}.`); } catch { /* sin datos */ }
  const s = await getActiveSession();
  if (s) parts.push(`Está entrenando ahora (${s.title || s.day}). Llegó: ${[s.mood, s.noteStart].filter(Boolean).join(', ') || 'sin comentarios'}.`);
  try {
    const r = await loadRoutine(userId);
    const today = DAY_KEYS[dayIndex()];
    const list = r.byDay[today] || [];
    if (list.length) parts.push(`Rutina de hoy (${DAY_NAMES[dayIndex()]}): ${list.map((e) => `${e.name} ${e.sets}x${e.type === 'tiempo' ? `${e.targetSec}s` : e.scheme}`).join('; ')}.`);
  } catch { /* sin rutina */ }
  try {
    const w = weightSummary(await loadWeights(userId));
    if (w) parts.push(`Peso: ${w.last.kg} kg (medido el ${w.last.measured_on})${w.diff30 != null ? `, cambió ${w.diff30 > 0 ? '+' : ''}${w.diff30} kg en 30 días` : ''}.`);
  } catch { /* sin registro de peso */ }
  if (meals) {
    try {
      const plan = await loadMealPlan(userId);
      if (plan && !plan.disabled) {
        const list = dayMeals(plan, new Date(), await loadMealLogs(userId, new Date()));
        const txt = list.map((m) => `${m.slot.name}: ${m.dish ? m.dish.name : (m.text || 'sin elegir')}${m.done ? ' (ya comió)' : ''}`).join('; ');
        if (txt) parts.push(`Comidas de hoy según su plan: ${txt}.`);
      }
    } catch { /* sin plan de comidas */ }
  }
  return parts.join(' ');
}

export async function renderCoach(root, { user }) {
  const key = `coach_chat_${user.id}`;
  let msgs = (await kvGet(key)) || [];
  let left = await credits(user.id);
  let busy = false;

  function draw() {
    root.innerHTML = `
      <header class="view-header">
        <h1 class="h1 grow">Coach</h1>
        <span class="credit-pill" title="Se recarga 1 por hora, hasta 10">${left === null ? '' : left === '∞' ? 'Créditos ilimitados' : `${left} ${left === 1 ? 'crédito' : 'créditos'}`}</span>
        ${TOOLS_BTN}
      </header>
      <div class="coach-tools">
        <button type="button" class="tool" id="adjust"><strong>Cambiar la rutina</strong><span>Máquina ocupada, molestia, poco tiempo…</span></button>
        <button type="button" class="tool" id="generate"><strong>Armar una rutina nueva</strong><span>Contale tu objetivo y la arma</span></button>
        <button type="button" class="tool wide" id="weights"><strong>Pesos para arrancar</strong><span>Te sugiere con cuánto empezar los ejercicios que nunca hiciste</span></button>
      </div>
      <p class="muted small">Cada mensaje usa 1 crédito. Se recarga 1 por hora, hasta 10.</p>
      <section class="chat" aria-live="polite">
        ${msgs.length ? msgs.map((m) => `<div class="bubble ${m.role === 'user' ? 'me' : 'coach'}">${m.role === 'user' ? `<p>${esc(m.text)}</p>` : miniMarkdown(m.text)}</div>`).join('')
          : '<div class="bubble coach"><p>¡Hola! Preguntame lo que quieras sobre tu entrenamiento: técnica, cargas, descansos o cómo seguir si algo te molesta.</p></div>'}
        ${busy ? '<div class="bubble coach typing"><p>Escribiendo…</p></div>' : ''}
      </section>
      ${msgs.length ? '<button type="button" class="btn btn-ghost" id="clear">Empezar una charla nueva</button>' : ''}
      <form class="chat-form" id="form">
        <label class="sr-only" for="msg">Mensaje para el coach</label>
        <textarea class="input textarea" id="msg" rows="2" placeholder="Escribí tu pregunta" ${busy ? 'disabled' : ''}></textarea>
        <button type="submit" class="btn btn-primary" ${busy ? 'disabled' : ''}>Enviar</button>
      </form>`;
    root.querySelector('#form').addEventListener('submit', send);
    root.querySelector('#adjust').addEventListener('click', () => openAdjust(user, (l) => { left = l; draw(); }));
    root.querySelector('#generate').addEventListener('click', () => openGenerate(user, (l) => { left = l; draw(); }));
    root.querySelector('#weights').addEventListener('click', () => openStartWeights(user, { onCredits: (l) => { left = l; draw(); } }));
    root.querySelector('#clear')?.addEventListener('click', async () => { msgs = []; await kvSet(key, msgs); draw(); });
    const chat = root.querySelector('.chat');
    chat.lastElementChild?.scrollIntoView({ block: 'end' });
  }

  async function send(e) {
    e.preventDefault();
    const input = root.querySelector('#msg');
    const text = input.value.trim();
    if (!text || busy) return;
    msgs.push({ role: 'user', text });
    busy = true;
    draw();
    try {
      const history = msgs.slice(-MAX_MSGS).map((m) => ({ role: m.role === 'user' ? 'user' : 'model', parts: [{ text: m.text }] }));
      const { text: answer, remaining } = await callCoach({ action: 'chat', history, context: await contextText(user.id) });
      msgs.push({ role: 'coach', text: answer || 'No tengo una respuesta para eso. Probá preguntarlo de otra forma.' });
      if (remaining !== undefined) left = remaining;
    } catch (err) {
      msgs.pop();
      toast(err.message);
      setTimeout(() => { const i = root.querySelector('#msg'); if (i) i.value = text; }, 0);
    }
    busy = false;
    msgs = msgs.slice(-MAX_MSGS);
    await kvSet(key, msgs);
    draw();
  }

  draw();
}

// ---------- Cambiar la rutina ----------
export async function openAdjust(user, onCredits) {
  const session = await getActiveSession();
  const routine = await loadRoutine(user.id);
  const day = session?.day || DAY_KEYS[dayIndex()];
  const date = localDate(session?.startedAt || Date.now());
  const temp = (await getTempChanges(user.id, date, day)) || [];
  const base = session ? session.plan : applyChanges(routine.byDay[day] || [], temp);
  const sheet = openSheet(`
    <h2 id="adj-title">Cambiar la rutina del ${DAY_NAMES[DAY_KEYS.indexOf(day)].toLowerCase()}</h2>
    <label class="field">¿Qué pasa?
      <textarea class="input textarea" id="adj-req" rows="3" placeholder="Ej.: la prensa está ocupada, dame una alternativa. O: me molesta la rodilla, adaptá las piernas."></textarea></label>
    <button type="button" class="btn btn-primary btn-block" data-ask>Pedir cambios (1 crédito)</button>
    <div class="adj-result"></div>`, { labelledBy: 'adj-title' });
  const el = sheet.el;
  el.querySelector('[data-ask]').addEventListener('click', async (ev) => {
    const req = el.querySelector('#adj-req').value.trim();
    if (!req) { toast('Contá qué querés cambiar.'); return; }
    ev.currentTarget.disabled = true;
    const out = el.querySelector('.adj-result');
    out.innerHTML = '<p class="muted">Pensando…</p>';
    try {
      const { text, remaining } = await callCoach({
        action: 'adjust', request: req, context: await contextText(user.id),
        routine: base.map((e) => ({ name: e.name, sets: e.sets, type: e.type, scheme: e.scheme, targetSec: e.targetSec, restSec: e.restSec })),
      });
      if (onCredits && remaining !== undefined) onCredits(remaining);
      let parsed;
      try { parsed = JSON.parse(text.replace(/^```json|```$/g, '')); } catch { throw new Error('El coach respondió algo que no pude leer. Probá de nuevo.'); }
      const changes = (parsed.changes || []).filter((c) => ['replace', 'add', 'remove', 'modify'].includes(c.op)).slice(0, 6);
      if (!changes.length) { out.innerHTML = `<p>${esc(parsed.summary || 'No hace falta cambiar nada.')}</p>`; ev.currentTarget.disabled = false; return; }
      out.innerHTML = `
        <p>${esc(parsed.summary || '')}</p>
        <ul class="change-list">${changes.map((c, i) => `<li><label class="check"><input type="checkbox" data-c="${i}" checked><span><strong>${esc(describeChange(c))}</strong>${c.reason ? `<span class="muted small">${esc(c.reason)}</span>` : ''}</span></label></li>`).join('')}</ul>
        <button type="button" class="btn btn-primary btn-block" data-apply="temp">Solo por hoy</button>
        <button type="button" class="btn btn-outline btn-block" data-apply="perm">Guardar en la rutina</button>
        <p class="muted small center">"Solo por hoy" no toca tu rutina y queda anotado en el reporte.</p>`;
      out.querySelectorAll('[data-apply]').forEach((b) => b.addEventListener('click', async () => {
        const chosen = changes.filter((_, i) => out.querySelector(`[data-c="${i}"]`).checked);
        if (!chosen.length) { toast('Elegí al menos un cambio.'); return; }
        if (b.dataset.apply === 'temp') {
          if (session) await replacePlan(applyChanges(session.plan, chosen), chosen);
          else await setTempChanges(user.id, date, day, [...temp, ...chosen]);
          toast(session ? 'Cambios aplicados a la sesión de hoy.' : 'Cambios aplicados para hoy.');
        } else {
          const current = routine.byDay[day] || [];
          const next = applyChanges(current, chosen);
          const keep = new Set(next.map((e) => e.routineId));
          await saveRoutineDay(user.id, day, { title: routine.days[day]?.title || '', warmup: routine.days[day]?.warmup || [], exercises: next, removedIds: current.filter((e) => !keep.has(e.routineId)).map((e) => e.routineId) });
          if (session) await replacePlan(applyChanges(session.plan, chosen), chosen.map((c) => ({ ...c, permanente: true })));
          toast('Rutina actualizada.');
        }
        sheet.close();
        window.dispatchEvent(new CustomEvent('hat:session-changed'));
        if (['#/hoy', '#/sesion'].some((h) => location.hash.startsWith(h))) window.dispatchEvent(new HashChangeEvent('hashchange'));
      }));
    } catch (err) {
      out.innerHTML = `<p class="danger-text">${esc(err.message)}</p>`;
      ev.currentTarget.disabled = false;
    }
  });
}

// ---------- Rutina nueva ----------
export function openGenerate(user, onCredits) {
  const sheet = openSheet(`
    <h2 id="gen-title">Armar una rutina nueva</h2>
    <label class="field">Contale al coach qué buscás
      <textarea class="input textarea" id="gen-req" rows="4" placeholder="Ej.: pretemporada de voley, 4 días de gimnasio (2 de piernas y 2 de tren superior), cuidar las rodillas"></textarea></label>
    <button type="button" class="btn btn-primary btn-block" data-ask>Armar rutina (1 crédito)</button>
    <div class="gen-result"></div>`, { labelledBy: 'gen-title' });
  const el = sheet.el;
  el.querySelector('[data-ask]').addEventListener('click', async (ev) => {
    const req = el.querySelector('#gen-req').value.trim();
    if (!req) { toast('Contá qué rutina querés.'); return; }
    ev.currentTarget.disabled = true;
    const out = el.querySelector('.gen-result');
    out.innerHTML = '<p class="muted">Armando la rutina…</p>';
    try {
      const { text, remaining } = await callCoach({ action: 'generate_routine', prompt: req });
      if (onCredits && remaining !== undefined) onCredits(remaining);
      const json = text.slice(text.indexOf('['), text.lastIndexOf(']') + 1);
      const rows = JSON.parse(json);
      const byDay = {};
      for (const r of rows) {
        const d = normDay(r.day_of_week);
        if (!DAY_KEYS.includes(d) || !r.exercise_name) continue;
        const parsed = parseTarget(r.target_reps, 'carga');
        (byDay[d] = byDay[d] || []).push({ routineId: newId(), name: r.exercise_name, sets: parseInt(r.sets, 10) || 3, type: 'carga', scheme: parsed.scheme || String(r.target_reps || '10 reps'), repsHint: parsed.repsHint || 10, restSec: parsed.restSec ?? 90, targetSec: 45, catalogId: '', group: '', notes: '' });
      }
      const days = DAY_KEYS.filter((d) => byDay[d]);
      if (!days.length) throw new Error('No llegó una rutina válida. Probá de nuevo.');
      out.innerHTML = `
        ${days.map((d) => `<h3 class="h3">${DAY_NAMES[DAY_KEYS.indexOf(d)]}</h3><ul class="list small">${byDay[d].map((e) => `<li>${esc(e.name)}, ${e.sets} × ${esc(e.scheme)}</li>`).join('')}</ul>`).join('')}
        <button type="button" class="btn btn-primary btn-block" data-use>Usar esta rutina</button>
        <p class="muted small center">Reemplaza los días que aparecen arriba. Los demás días quedan como están.</p>`;
      out.querySelector('[data-use]').addEventListener('click', async () => {
        const routine = await loadRoutine(user.id);
        for (const d of days) {
          await saveRoutineDay(user.id, d, { title: routine.days[d]?.title || '', warmup: routine.days[d]?.warmup || [], exercises: byDay[d], removedIds: (routine.byDay[d] || []).map((e) => e.routineId) });
        }
        sheet.close();
        toast('Rutina nueva guardada.');
        location.hash = '#/hoy';
      });
    } catch (err) {
      out.innerHTML = `<p class="danger-text">${esc(err.message)}</p>`;
      ev.currentTarget.disabled = false;
    }
  });
}
