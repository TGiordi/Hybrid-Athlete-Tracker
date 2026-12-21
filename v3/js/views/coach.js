// Coach con IA: chat, cambios en la rutina (solo hoy o guardados) y rutina nueva.
import { supabase } from '../config.js';
import { esc, toast } from '../ui.js';
import { kvGet, kvSet } from '../store.js';
import {
  DAY_KEYS, DAY_NAMES, dayIndex, loadRoutine, applyChanges, describeChange, saveRoutineDay,
  getTempChanges, setTempChanges, normDay, parseTarget, newId,
} from '../data.js';
import { getActiveSession, replacePlan, localDate } from '../session.js';
import { openSheet } from './status.js';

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

async function contextText(userId) {
  const parts = [];
  const s = await getActiveSession();
  if (s) parts.push(`Está entrenando ahora (${s.title || s.day}). Llegó: ${[s.mood, s.noteStart].filter(Boolean).join(', ') || 'sin comentarios'}.`);
  try {
    const r = await loadRoutine(userId);
    const today = DAY_KEYS[dayIndex()];
    const list = r.byDay[today] || [];
    if (list.length) parts.push(`Rutina de hoy (${DAY_NAMES[dayIndex()]}): ${list.map((e) => `${e.name} ${e.sets}x${e.type === 'tiempo' ? `${e.targetSec}s` : e.scheme}`).join('; ')}.`);
  } catch { /* sin rutina */ }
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
      </header>
      <div class="coach-tools">
        <button type="button" class="tool" id="adjust"><strong>Cambiar la rutina</strong><span>Máquina ocupada, molestia, poco tiempo…</span></button>
        <button type="button" class="tool" id="generate"><strong>Armar una rutina nueva</strong><span>Contale tu objetivo y la arma</span></button>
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
