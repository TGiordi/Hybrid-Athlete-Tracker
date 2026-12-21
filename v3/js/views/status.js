// Indicador de guardado y recuperación de una sesión que quedó abierta.
import { onSyncChange, flush, retryFailed, discardFailed, failedOps } from '../sync.js';
import { getActiveSession, recoveryInfo, finishSession, touchSession, discardSession } from '../session.js';
import { esc, toast } from '../ui.js';

// ---------- Hoja inferior genérica ----------
export function openSheet(html, { labelledBy, onClose } = {}) {
  const backdrop = document.createElement('div');
  backdrop.className = 'backdrop';
  backdrop.innerHTML = `<div class="sheet" role="dialog" aria-modal="true" ${labelledBy ? `aria-labelledby="${labelledBy}"` : ''}><div class="grabber"></div>${html}</div>`;
  document.body.appendChild(backdrop);
  let closed = false;
  // Escape (o atrás en el celular) cierra solo la hoja de más arriba.
  const onKey = (e) => {
    if (e.key !== 'Escape') return;
    const all = [...document.querySelectorAll('.backdrop')].filter((b) => b.getClientRects().length > 0);
    if (all[all.length - 1] !== backdrop) return;
    e.stopImmediatePropagation();
    e.preventDefault();
    close();
  };
  function close() {
    if (closed) return;
    closed = true;
    backdrop.remove();
    document.removeEventListener('keydown', onKey, true);
    if (onClose) onClose();
  }
  backdrop.addEventListener('click', (e) => { if (e.target === backdrop) close(); });
  document.addEventListener('keydown', onKey, true);
  const first = backdrop.querySelector('input:not([type="hidden"]), button:not([data-close])');
  if (first && !first.matches('input[type="date"], input[type="datetime-local"]')) setTimeout(() => first.focus({ preventScroll: true }), 50);
  return { el: backdrop, close };
}

// ---------- Indicador de guardado ----------
let chip = null;
let savedTimer = null;
let wasPending = false;

export function mountSyncChip() {
  if (chip) return;
  chip = document.createElement('button');
  chip.type = 'button';
  chip.className = 'sync-chip';
  chip.hidden = true;
  chip.setAttribute('aria-live', 'polite');
  document.getElementById('app').appendChild(chip);
  chip.addEventListener('click', onChipClick);
  onSyncChange(renderChip);
}

function renderChip(st) {
  if (!chip) return;
  clearTimeout(savedTimer);
  chip.className = 'sync-chip';
  const n = st.pending;
  const plural = n === 1 ? 'cambio' : 'cambios';
  if (st.failed) {
    chip.classList.add('is-error');
    chip.textContent = st.failed === 1 ? 'No se pudo guardar 1 cambio' : `No se pudieron guardar ${st.failed} cambios`;
    chip.hidden = false;
  } else if (n && !st.online) {
    chip.classList.add('is-offline');
    chip.textContent = `Sin conexión · ${n} ${plural} en el celular`;
    chip.hidden = false;
  } else if (n) {
    chip.textContent = st.syncing ? 'Guardando…' : `${n} ${plural} sin subir`;
    chip.hidden = false;
  } else if (wasPending) {
    chip.classList.add('is-ok');
    chip.textContent = 'Todo guardado';
    chip.hidden = false;
    savedTimer = setTimeout(() => { chip.hidden = true; }, 2000);
  } else {
    chip.hidden = true;
  }
  wasPending = n > 0 || st.failed > 0;
}

async function onChipClick() {
  const failed = await failedOps();
  if (!failed.length) {
    flush();
    toast(navigator.onLine ? 'Subiendo los cambios…' : 'Se suben solos cuando vuelva la conexión.');
    return;
  }
  const items = failed.map((op) => `<li><strong>${esc(op.label || op.table)}</strong><span class="muted small">${esc(op.lastError || '')}</span></li>`).join('');
  const sheet = openSheet(`
    <h2 id="sync-title">Cambios sin guardar</h2>
    <p class="muted center">Supabase rechazó estos cambios. Siguen guardados en el celular.</p>
    <ul class="list error-list">${items}</ul>
    <button type="button" class="btn btn-primary btn-block" data-act="retry">Reintentar</button>
    <button type="button" class="btn btn-ghost danger-text" data-act="discard">Descartarlos</button>`, { labelledBy: 'sync-title' });
  sheet.el.addEventListener('click', async (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'retry') { sheet.close(); await retryFailed(); }
    if (act === 'discard') { sheet.close(); await discardFailed(); toast('Cambios descartados.'); }
  });
}

// ---------- Sesión que quedó abierta ----------
const pad = (n) => String(n).padStart(2, '0');
const toLocalInput = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const DAYS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const fmtTime = (ms) => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const fmtWhen = (ms) => { const d = new Date(ms); return `${DAYS[d.getDay()]} ${d.getDate()}/${d.getMonth() + 1} a las ${fmtTime(ms)}`; };
function fmtDuration(ms) {
  const min = Math.max(0, Math.round(ms / 60000));
  const h = Math.floor(min / 60);
  return h ? `${h} h ${pad(min % 60)} min` : `${min} min`;
}

export async function checkRecovery(user) {
  const session = await getActiveSession();
  if (!session) return false;
  if (session.userId !== user.id) return false;
  const info = recoveryInfo(session);
  if (!info.stale) return false;

  const last = info.exercises
    ? `La última serie la guardaste a las ${fmtTime(info.lastActivityAt)}.`
    : 'No guardaste ninguna serie.';
  const sheet = openSheet(`
    <h2 id="rec-title">Quedó una sesión abierta</h2>
    <p class="center">Empezaste a entrenar el ${esc(fmtWhen(session.startedAt))}. ${esc(last)}</p>
    <label class="field">¿A qué hora terminaste?
      <input class="input" type="datetime-local" id="rec-end" value="${toLocalInput(info.suggestedEnd)}" min="${toLocalInput(session.startedAt)}" max="${toLocalInput(Date.now())}">
    </label>
    <p class="muted small" id="rec-dur"></p>
    <button type="button" class="btn btn-primary btn-block" data-act="close">Cerrar la sesión</button>
    <button type="button" class="btn btn-outline btn-block" data-act="keep">Sigo entrenando</button>
    <button type="button" class="btn btn-ghost danger-text" data-act="discard">Descartar la duración</button>
    <p class="muted small center">Las series que guardaste quedan registradas en cualquier caso.</p>`, { labelledBy: 'rec-title' });

  const input = sheet.el.querySelector('#rec-end');
  const dur = sheet.el.querySelector('#rec-dur');
  let edited = false;
  const endMs = () => {
    if (!edited) return info.suggestedEnd; // sin tocar: la hora exacta sugerida, con segundos
    const v = new Date(input.value).getTime();
    return Number.isFinite(v) ? Math.min(Date.now(), Math.max(session.startedAt, v)) : info.suggestedEnd;
  };
  const showDur = () => { dur.textContent = `Duración: ${fmtDuration(endMs() - session.startedAt)}`; };
  input.addEventListener('input', () => { edited = true; showDur(); });
  showDur();

  sheet.el.addEventListener('click', async (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (!act) return;
    try {
      if (act === 'close') { await finishSession({ endedAt: endMs() }); toast(`Sesión cerrada: ${fmtDuration(endMs() - session.startedAt)}.`); }
      if (act === 'keep') await touchSession();
      if (act === 'discard') { await discardSession(); toast('Sesión descartada. Las series quedan.'); }
      sheet.close();
      window.dispatchEvent(new CustomEvent('hat:session-changed'));
    } catch (err) {
      toast(err.message || 'No se pudo cerrar la sesión.');
    }
  });
  return true;
}
