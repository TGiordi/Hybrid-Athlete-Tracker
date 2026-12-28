// Sesión en curso: series con kg y reps (o tiempo), descanso a la vista y orden libre de ejercicios.
import { esc, toast, flash } from '../ui.js';
import { tap } from '../native.js';
import { Timer, formatClock, view as timerView } from '../timer.js';
import { playSound, unlockAudio } from '../sound.js';
import { getActiveSession, saveExercise, setCurrent, setRestOverride } from '../session.js';
import { loadHistory, saveRestPreference, fmtKg, fmtRest, setsSummary, groupMembers, isHandExercise, saveSides } from '../data.js';
import { openSheet } from './status.js';
import { openGuide } from './guia.js';
import { openAdjust, openStartWeights } from './coach.js';

const REST_CHIPS = [45, 60, 90, 120, 180];
const HELP = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"></circle><path d="M9.6 9.3a2.5 2.5 0 1 1 3.4 2.3c-.7.3-1 .8-1 1.5v.4M12 16.8v.2"></path></svg>';
const BACK = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"></path></svg>';
const CHECK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"></path></svg>';

// ---------- Temporizadores de la sesión (siguen andando aunque cambies de pantalla) ----------
let rest = null;
let work = null;
let restUi = null;
let workUi = null;

// El temporizador de la serie es uno solo para toda la app. Se anota de qué ejercicio es y, si termina
// mientras estás en otra pantalla (por ejemplo, el cronómetro), queda pendiente y se guarda al volver.
const OWNER_KEY = 'hat_serie_de';
const PENDING_KEY = 'hat_serie_pendiente';
const lsGet = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k, v) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* nada */ } };
function markPendingWork(secs) {
  const owner = lsGet(OWNER_KEY);
  if (owner) lsSet(PENDING_KEY, JSON.stringify({ owner, secs }));
  lsSet(OWNER_KEY, null);
}
function takePendingWork(name) {
  try {
    const p = JSON.parse(lsGet(PENDING_KEY) || 'null');
    if (!p || p.owner !== name) return null;
    lsSet(PENDING_KEY, null);
    return p.secs;
  } catch { lsSet(PENDING_KEY, null); return null; }
}
const cue = { rest10: false, ready: null };

let timersReady = null;
export function initSessionTimers() {
  if (!timersReady) timersReady = createSessionTimers().catch((err) => { timersReady = null; throw err; });
  return timersReady;
}

async function createSessionTimers() {
  rest = new Timer('descanso', {
    mode: 'countdown', durationMs: 90000, readyMs: 0,
    notify: { id: 101, title: 'Terminó el descanso', body: 'Seguí con la próxima serie.' },
    onTick: (v) => {
      if (v.phase === 'running' && v.durationMs >= 30000 && v.remainingMs <= 10000 && !cue.rest10) { cue.rest10 = true; playSound('last10'); }
      if (v.phase !== 'running') cue.rest10 = false;
      if (restUi) restUi(v);
    },
    onDone: (v) => { playSound('restEnd', v); toast('Terminó el descanso. ¡Siguiente serie!'); },
  });
  work = new Timer('serie', {
    mode: 'countdown', durationMs: 45000,
    notify: { id: 102, title: 'Terminó la serie', body: 'Ya podés soltar. Anotá el tiempo en HAT.' },
    onTick: (v) => {
      if (v.phase === 'ready') {
        const n = Math.ceil(v.readyLeftMs / 1000);
        if (n !== cue.ready && n >= 1 && n <= 3) { cue.ready = n; playSound('tick'); }
      } else cue.ready = null;
      if (workUi) workUi(v);
    },
    onPhase: (phase, prev) => { if (phase === 'running' && prev === 'ready') playSound('go'); },
    onDone: (v) => {
      playSound('restEnd', v);
      if (workUi && workUi.done) workUi.done();
      else markPendingWork(Math.round(v.durationMs / 1000)); // estabas en otra pantalla: se guarda al volver
    },
  });
  await Promise.all([rest.restore(), work.restore()]);
}

function pendingOf(session) {
  return session.plan.filter((ex) => (session.exercises[ex.name]?.sets.length || 0) < ex.sets);
}

export async function renderSesion(root, { user }) {
  await initSessionTimers();
  let session = await getActiveSession();
  if (!session) {
    root.innerHTML = `<div class="card pad"><h2 class="h2">No hay una sesión en curso</h2>
      <p class="muted">Empezá una desde Hoy.</p><a class="btn btn-primary" href="#/hoy">Ir a Hoy</a></div>`;
    return () => {};
  }
  const history = await loadHistory(user.id, session.plan.map((p) => p.name));

  // Valores del selector de la serie actual
  let kg = 0;
  let reps = 0;
  let restSec = 90;
  let keepRest = false;
  let justSaved = null; // la última serie guardada se resalta un momento
  let readKgNow = () => {};

  // Ejercicios de los dos lados: el primer lado queda anotado hasta que termina el segundo.
  const SIDE_KEY = 'hat_lado';
  const sideOf = (e) => {
    try { const v = JSON.parse(localStorage.getItem(SIDE_KEY) || 'null'); if (v && v.name === e.name && v.n === setsOf(e.name).length + 1) return v; } catch { /* nada */ }
    return { first: null };
  };
  const setSide = (e, first) => { try { if (first == null) localStorage.removeItem(SIDE_KEY); else localStorage.setItem(SIDE_KEY, JSON.stringify({ name: e.name, n: setsOf(e.name).length + 1, first })); } catch { /* nada */ } };

  const exOf = (name) => session.plan.find((p) => p.name === name);
  // En una superserie el descanso es el del último ejercicio del grupo.
  const restOwner = (e) => { const m = groupMembers(session.plan, e); return m[m.length - 1]; };
  const setsOf = (name) => session.exercises[name]?.sets || [];

  function current() {
    let ex = exOf(session.current);
    if (!ex) ex = pendingOf(session)[0] || session.plan[0];
    return ex;
  }

  function defaultsFor(ex) {
    const done = setsOf(ex.name);
    const prev = history[ex.name]?.sets || [];
    if (done.length) { kg = done[done.length - 1].weight || 0; reps = done[done.length - 1].reps; }
    else if (prev.length) { kg = prev[0].weight || 0; reps = prev[0].reps; }
    else { kg = ex.suggestedKg ?? 0; reps = ex.repsHint || 10; } // sin historial: el peso que sugirió el coach
    const owner = restOwner(ex);
    restSec = session.restOverride?.[owner.name] ?? owner.restSec ?? 90;
    keepRest = false;
  }

  let ex = current();
  if (ex) defaultsFor(ex);

  function draw() {
    ex = current();
    if (!ex) {
      root.innerHTML = `<div class="card pad"><h2 class="h2">La sesión no tiene ejercicios</h2><a class="btn btn-primary" href="#/fin">Terminar la sesión</a></div>`;
      return;
    }
    const idx = session.plan.findIndex((p) => p.name === ex.name);
    const done = setsOf(ex.name);
    const setNow = done.length + 1;
    const complete = done.length >= ex.sets;
    const prev = history[ex.name];
    const pending = pendingOf(session).filter((p) => p.name !== ex.name);
    const finished = session.plan.filter((p) => p.name !== ex.name && setsOf(p.name).length >= p.sets);
    const timed = ex.type === 'tiempo';
    const members = groupMembers(session.plan, ex);
    const inGroup = members.length > 1;
    const roundNow = inGroup ? Math.min(...members.map((m) => Math.min(setsOf(m.name).length, m.sets))) + 1 : 0;
    const roundsTotal = inGroup ? Math.max(...members.map((m) => m.sets)) : 0;
    const groupBanner = inGroup ? `
      <div class="group-banner" role="note">
        <strong>${members.length === 2 ? 'Superserie' : `Circuito de ${members.length}`}, vuelta ${Math.min(roundNow, roundsTotal)} de ${roundsTotal}</strong>
        <span>${members.map((m) => (m === ex ? `<b>${esc(m.name)}</b>` : esc(m.name))).join(' → ')}</span>
        <span class="muted small">Hacé una serie de cada uno y después descansá ${fmtRest(restSec)}.</span>
      </div>` : '';

    const setRows = Array.from({ length: Math.max(ex.sets, done.length + (complete ? 0 : 1)) }, (_, i) => {
      const s = done[i];
      const now = !s && i === done.length;
      const value = s ? (timed ? `${Number(s.weight) > 0 ? `${fmtKg(s.weight)} kg × ` : ''}${s.seconds} s${ex.sides === 2 ? ' por lado' : ''}` : (Number(s.weight) > 0 || ex.usesWeight !== false ? `${fmtKg(s.weight)} kg × ${s.reps}` : `${s.reps} reps`)) : (now ? 'Ahora' : 'Pendiente');
      return s
        ? `<li><button type="button" class="set-row done${justSaved && justSaved.name === ex.name && justSaved.n === i + 1 ? ' just-saved' : ''}" data-edit="${i}" aria-label="Editar serie ${i + 1}: ${esc(value)}"><span>Serie ${i + 1}</span><span class="v">${esc(value)}</span></button></li>`
        : `<li><div class="set-row${now ? ' now' : ''}"><span>Serie ${i + 1}</span><span class="v">${value}</span></div></li>`;
    }).join('');

    const side = sideOf(ex);
    const kgStepper = `
        <div class="stepper kg-inline">
          <label class="big-num small-num"><input class="num-input" id="kg" type="text" inputmode="decimal" value="${fmtKg(kg)}" aria-label="Kilos"><span class="unit">kg</span></label>
          <div class="stepper-row"><button type="button" class="btn step" data-kg="-2.5" aria-label="Bajar 2,5 kg">−2,5</button><button type="button" class="btn step" data-kg="2.5" aria-label="Subir 2,5 kg">+2,5</button></div>
        </div>`;
    const weighted = ex.usesWeight !== false;
    // Con las manos: elegís si va con las dos a la vez o una y después la otra (queda guardado en la rutina).
    const hands = isHandExercise(ex.name) ? `
      <div class="hands"><span class="muted small" id="hands-title">Cómo lo hacés</span>
        <div class="segmented" role="radiogroup" aria-labelledby="hands-title">
          <button type="button" role="radio" data-hands="1" aria-checked="${ex.sides !== 2}">Las dos manos a la vez</button>
          <button type="button" role="radio" data-hands="2" aria-checked="${ex.sides === 2}">Una mano y después la otra</button>
        </div></div>` : '';
    if (!weighted) kg = 0;
    const handWord = isHandExercise(ex.name);
    const sidesNote = ex.sides === 2 ? (timed
      ? `<div class="side-note" role="note"><strong>${handWord ? 'Una mano y después la otra' : 'De los dos lados'}</strong>
        <span>Cada serie es ${handWord ? 'una mano y después la otra' : 'un lado y después el otro'}. Tocá Empezar para ${handWord ? 'la primera mano' : 'el primer lado'}; cuando termina el tiempo, cambiá ${handWord ? 'de mano' : 'de lado'} y tocá Empezar otra vez. La serie se guarda al terminar ${handWord ? 'la segunda' : 'el segundo lado'}.</span></div>`
      : `<div class="side-note" role="note"><strong>${handWord ? 'Una mano y después la otra' : 'De los dos lados'}</strong>
        <span>En cada serie hacé las repeticiones ${handWord ? 'con una mano y después con la otra. Anotá las de una mano.' : 'de un lado y después las del otro. Anotá las de un lado.'}</span></div>`) : '';
    const input = timed ? `
      ${hands}${sidesNote}
      ${weighted ? kgStepper : ''}
      <div class="work">
        ${ex.sides === 2 ? `<p class="side-step"><span class="${side.first == null ? 'on' : 'ok'}">${handWord ? 'Mano 1' : 'Lado 1'}</span><span class="${side.first == null ? '' : 'on'}">${handWord ? 'Mano 2' : 'Lado 2'}</span></p>` : ''}
        <div class="work-clock" aria-live="polite"><span class="work-prep" hidden></span><span class="work-time">${formatClock(ex.targetSec * 1000)}</span><span class="muted small work-sub">objetivo ${ex.targetSec} s</span></div>
        <div class="stepper-row">
          <button type="button" class="btn step" data-target="-5" aria-label="5 segundos menos">−5 s</button>
          <button type="button" class="btn step" data-target="5" aria-label="5 segundos más">+5 s</button>
        </div>
        <button type="button" class="btn btn-primary btn-block" id="work-main">Empezar</button>
        <button type="button" class="btn btn-outline btn-block" id="work-save" hidden></button>
      </div>` : `
      ${hands}${sidesNote}
      <div class="steppers${weighted ? '' : ' single'}">
        ${weighted ? `<div class="stepper">
          <label class="big-num"><input class="num-input" id="kg" type="text" inputmode="decimal" value="${fmtKg(kg)}" aria-label="Kilos"><span class="unit">kg</span></label>
          <div class="stepper-row"><button type="button" class="btn step" data-kg="-2.5" aria-label="Bajar 2,5 kg">−2,5</button><button type="button" class="btn step" data-kg="2.5" aria-label="Subir 2,5 kg">+2,5</button></div>
        </div>` : ''}
        <div class="stepper">
          <label class="big-num"><input class="num-input" id="reps" type="text" inputmode="numeric" value="${reps}" aria-label="Repeticiones"><span class="unit">reps</span></label>
          <div class="stepper-row"><button type="button" class="btn step" data-reps="-1" aria-label="Una repetición menos">−1</button><button type="button" class="btn step" data-reps="1" aria-label="Una repetición más">+1</button></div>
        </div>
      </div>
      <button type="button" class="btn btn-primary btn-block" id="save-set">${complete ? 'Guardar serie extra' : 'Guardar serie'}</button>`;

    const queue = pending.map((p) => `
      <li class="queue-row"><div><span class="ex-name">${esc(p.name)}</span><span class="ex-meta">${p.sets} × ${esc(p.type === 'tiempo' ? `${p.targetSec} s` : p.scheme)}${setsOf(p.name).length ? `, ${setsOf(p.name).length} hechas` : ''}</span></div>
      <button type="button" class="btn btn-pill" data-now="${esc(p.name)}">Hacer ahora</button></li>`).join('');

    root.innerHTML = `
      <header class="session-header">
        <a class="icon-btn" href="#/hoy" aria-label="Volver a Hoy">${BACK}</a>
        <div class="session-clock"><span class="muted small">Sesión</span><span class="elapsed" id="elapsed"></span></div>
        <a class="btn btn-pill" href="#/fin">Terminar</a>
      </header>
      <section class="section">
        <p class="muted">Ejercicio ${idx + 1} de ${session.plan.length}, objetivo ${ex.sets} × ${esc(timed ? `${ex.targetSec} s${ex.sides === 2 ? ' por lado' : ''}` : ex.scheme)}</p>
        <h1 class="h1">${esc(ex.name)}</h1>
        ${groupBanner}
        <div class="link-row-inline"><button type="button" class="link-btn" id="guide">${HELP}Cómo se hace</button><button type="button" class="link-btn" id="coach-adj">Cambiar con el coach</button></div>
      </section>
      <section class="section card pad set-card" aria-label="Serie actual">
        <p class="set-title">${complete ? `Listo: ${done.length} de ${ex.sets} series` : `Serie ${setNow} de ${ex.sets}`}</p>
        ${weighted && !done.length && !prev?.sets?.length ? (ex.suggestedKg != null
          ? `<p class="suggest muted small">Peso de aproximación que sugirió el coach: <strong>${fmtKg(ex.suggestedKg)} kg</strong>. Si te resulta muy fácil, subí de a poco (2,5 kg por serie) hasta que cueste sin perder la técnica.</p>`
          : `<button type="button" class="btn btn-outline btn-block ask-weight" id="ask-weight">
              <svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l1.8 4.6L18.5 9l-4.7 1.4L12 15l-1.8-4.6L5.5 9l4.7-1.4z"></path><path d="M18 15l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z"></path></svg>
              <span>Primera vez con este ejercicio: pedile al coach un peso para arrancar</span></button>`) : ''}
        ${input}
      </section>
      <section class="section">
        <ol class="set-list">${setRows}</ol>
        ${prev?.sets?.length ? `<p class="muted small">La vez pasada (${esc(prev.date.split('-').reverse().slice(0, 2).join('/'))}): ${esc(setsSummary(ex.type, prev.sets))}</p>` : ''}
      </section>
      ${pending.length ? `<section class="section"><h2 class="h2">A continuación</h2><p class="muted small">¿Máquina ocupada? Hacé otro y volvés después.</p><ul class="queue">${queue}</ul></section>` : ''}
      ${finished.length ? `<section class="section"><h2 class="h2">Hechos</h2><ul class="queue">${finished.map((p) => `<li class="queue-row"><div><span class="ex-name">${esc(p.name)}</span><span class="ex-meta">${esc(setsSummary(p.type, setsOf(p.name)))}</span></div><button type="button" class="btn btn-ghost" data-now="${esc(p.name)}">Ver</button></li>`).join('')}</ul></section>` : ''}
      ${!pending.length && complete ? '<section class="section"><a class="btn btn-primary btn-block" href="#/fin">Terminar la sesión</a></section>' : ''}
      <aside class="rest-panel" aria-label="Descanso">
        <div class="rest-top">
          <div><span class="muted small">Descanso</span><span class="rest-time" id="rest-time"></span></div>
          <div class="rest-actions">
            <button type="button" class="btn step" data-rest="-15" aria-label="Restar 15 segundos">−15</button>
            <button type="button" class="btn step" data-rest="15" aria-label="Sumar 15 segundos">+15</button>
            <button type="button" class="btn step" id="rest-skip">Saltar</button>
          </div>
        </div>
        <div class="rest-bar" role="progressbar" aria-label="Descanso restante" aria-valuemin="0"><div id="rest-fill"></div></div>
        <div class="rest-chips" role="radiogroup" aria-label="Duración del descanso">
          ${REST_CHIPS.map((s) => `<button type="button" role="radio" class="chip" data-restchip="${s}" aria-checked="${s === restSec}">${fmtRest(s)}</button>`).join('')}
        </div>
        ${restOwner(ex).routineId ? `<button type="button" class="keep" id="keep" aria-pressed="${keepRest}"><span class="box">${CHECK}</span><span>Usar este descanso siempre en ${esc(inGroup ? (members.length === 2 ? 'esta superserie' : 'este circuito') : ex.name)}</span></button>` : ''}
      </aside>`;

    bind(ex, timed, complete);
    tickElapsed();
    rest.tick();
    if (timed) work.tick();
  }

  // ---------- Eventos ----------
  function bind(ex, timed) {
    const $ = (s) => root.querySelector(s);
    $('#guide')?.addEventListener('click', () => openGuide(ex, { userId: user.id }));
    $('#coach-adj')?.addEventListener('click', () => openAdjust(user));

    const kgIn = $('#kg');
    const readKg = () => { if (!kgIn) { kg = 0; return; } const v = parseFloat(String(kgIn.value).replace(',', '.')); kg = Number.isFinite(v) && v >= 0 ? Math.round(v * 100) / 100 : 0; };
    kgIn?.addEventListener('change', () => { readKg(); kgIn.value = fmtKg(kg); });
    kgIn?.addEventListener('focus', () => kgIn.select());
    root.querySelectorAll('[data-kg]').forEach((b) => b.addEventListener('click', () => { readKg(); kg = Math.max(0, kg + Number(b.dataset.kg)); kgIn.value = fmtKg(kg); }));
    readKgNow = readKg;
    root.querySelectorAll('[data-hands]').forEach((b) => b.addEventListener('click', async () => {
      const sides = Number(b.dataset.hands);
      if (sides === ex.sides) return;
      if (timed && !['idle', 'done'].includes(work.state.phase)) { toast('Terminá o cancelá el tiempo antes de cambiar.'); return; }
      readKg();
      setSide(ex, null);
      await saveSides(user.id, ex, sides);
      tap('LIGHT');
      draw();
    }));
    $('#ask-weight')?.addEventListener('click', () => openStartWeights(user, {
      exercises: [ex],
      onSaved: (list) => {
        const hit = list.find((x) => x.name === ex.name);
        if (hit) { session.plan.forEach((p) => { if (p.name === ex.name) p.suggestedKg = hit.kg; }); ex.suggestedKg = hit.kg; kg = hit.kg; draw(); }
      },
    }));

    if (!timed) {
      const repsIn = $('#reps');
      const readReps = () => { const v = parseInt(repsIn.value, 10); reps = Number.isFinite(v) && v >= 0 ? v : 0; };
      repsIn.addEventListener('change', () => { readReps(); repsIn.value = reps; });
      repsIn.addEventListener('focus', () => repsIn.select());
      root.querySelectorAll('[data-reps]').forEach((b) => b.addEventListener('click', () => { readReps(); reps = Math.max(0, reps + Number(b.dataset.reps)); repsIn.value = reps; }));
      $('#save-set').addEventListener('click', async () => {
        readKg(); readReps();
        if (reps <= 0) { toast('Poné cuántas repeticiones hiciste.'); repsIn.focus(); return; }
        await addSet(ex, { weight: kg, reps });
      });
    } else {
      bindWork(ex);
    }

    root.querySelectorAll('[data-now]').forEach((b) => b.addEventListener('click', async () => {
      session = await setCurrent(b.dataset.now);
      if (work.state.phase !== 'idle') await work.reset();
      defaultsFor(current());
      draw();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }));
    root.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => editSet(ex, Number(b.dataset.edit))));

    // Descanso
    root.querySelectorAll('[data-rest]').forEach((b) => b.addEventListener('click', () => rest.adjust(Number(b.dataset.rest) * 1000)));
    $('#rest-skip').addEventListener('click', () => rest.reset());
    root.querySelectorAll('[data-restchip]').forEach((b) => b.addEventListener('click', async () => {
      restSec = Number(b.dataset.restchip);
      session = await setRestOverride(restOwner(ex).name, restSec);
      root.querySelectorAll('[data-restchip]').forEach((x) => x.setAttribute('aria-checked', String(Number(x.dataset.restchip) === restSec)));
      const ph = rest.state.phase;
      if (ph === 'running' || ph === 'paused') await rest.start(restSec * 1000);
      else await rest.setDuration(restSec * 1000);
      if (keepRest) await saveRestPreference(user.id, restOwner(ex).routineId, restSec);
    }));
    $('#keep')?.addEventListener('click', async (e) => {
      keepRest = !keepRest;
      e.currentTarget.setAttribute('aria-pressed', String(keepRest));
      if (keepRest) {
        const owner = restOwner(ex);
        await saveRestPreference(user.id, owner.routineId, restSec);
        owner.restSec = restSec;
        toast(`${owner.name}: descanso de ${fmtRest(restSec)} guardado en tu rutina.`);
      }
    });
  }

  function bindWork(ex) {
    const $ = (s) => root.querySelector(s);
    const prep = $('.work-prep');
    const time = $('.work-time');
    const sub = $('.work-sub');
    const main = $('#work-main');
    const save = $('#work-save');
    let target = ex.targetSec;
    let lastPrep = null;
    const unit = isHandExercise(ex.name) ? 'mano' : 'lado';

    const elapsedSecs = (v) => Math.round((v.durationMs - v.remainingMs) / 1000);
    workUi = (v) => {
      const ready = v.phase === 'ready';
      prep.hidden = !ready;
      time.hidden = ready;
      if (ready) {
        const n = Math.max(1, Math.ceil(v.readyLeftMs / 1000));
        if (n !== lastPrep) { lastPrep = n; prep.textContent = n; prep.classList.remove('pop'); void prep.offsetWidth; prep.classList.add('pop'); }
      } else lastPrep = null;
      time.textContent = formatClock(v.phase === 'idle' ? target * 1000 : v.remainingMs);
      sub.textContent = ready ? '' : v.phase === 'paused' ? 'En pausa' : `objetivo ${target} s`;
      const second = ex.sides === 2 && sideOf(ex).first != null;
      const startLabel = ex.sides === 2 ? (second ? `Empezar ${unit} 2` : `Empezar ${unit} 1`) : 'Empezar';
      main.textContent = { idle: startLabel, ready: 'Cancelar', running: 'Pausar', paused: 'Seguir', done: startLabel }[v.phase];
      const secs = elapsedSecs(v);
      save.hidden = v.phase !== 'paused' || secs <= 0;
      save.textContent = ex.sides === 2 && !second ? `Terminar ${unit === 'mano' ? 'la mano' : 'el lado'} 1 con ${secs} s` : `Guardar serie con ${secs} s`;
    };
    // Termina un tramo: en ejercicios de un lado se guarda; en los de dos lados, el primero espera al segundo.
    const finishPart = async (secs) => {
      await work.reset();
      readKgNow();
      if (ex.sides === 2 && sideOf(ex).first == null) {
        setSide(ex, secs);
        tap('MEDIUM');
        flash(unit === 'mano' ? 'Mano 1 lista. Cambiá de mano' : 'Lado 1 listo. Cambiá de lado');
        draw();
        return;
      }
      const first = ex.sides === 2 ? sideOf(ex).first : null;
      setSide(ex, null);
      await addSet(ex, { seconds: first != null ? Math.min(first, secs) : secs, weight: kg });
    };
    const owner = () => lsGet(OWNER_KEY);
    const setOwner = (name) => lsSet(OWNER_KEY, name || null);
    workUi.done = async () => {
      if (owner() && owner() !== ex.name) { await work.reset(); setOwner(null); return; } // era de otro ejercicio
      setOwner(null);
      await finishPart(Math.round(work.state.durationMs / 1000));
    };
    const refresh = () => { if (workUi) workUi(timerView(work.state, Date.now())); };
    // −5 s / +5 s: antes de empezar cambia el objetivo; en marcha o en pausa, suma o resta al tiempo que queda.
    root.querySelectorAll('[data-target]').forEach((b) => b.addEventListener('click', async () => {
      const d = Number(b.dataset.target);
      const ph = work.state.phase;
      if (ph === 'idle' || ph === 'done') {
        target = Math.max(5, target + d);
        ex.targetSec = target;
        if (ph === 'done') await work.reset();
        await work.setDuration(target * 1000);
      } else if (ph === 'ready') {
        // En el 3-2-1 todavía no corre: se cambia el tiempo que va a contar.
        target = Math.max(5, target + d);
        ex.targetSec = target;
        await work.apply({ ...work.state, durationMs: target * 1000, endsAt: work.state.readyEndsAt + target * 1000 });
      } else {
        if (d < 0 && timerView(work.state, Date.now()).remainingMs <= 5000) return;
        target = Math.max(5, target + d);
        ex.targetSec = target;
        const prevDur = work.state.durationMs;
        await work.adjust(d * 1000);
        // La duración total cambia lo mismo que lo sumado, así el tiempo hecho sigue bien contado.
        await work.apply({ ...work.state, durationMs: Math.max(1000, prevDur + d * 1000) });
      }
      refresh();
    }));
    main.addEventListener('click', async () => {
      unlockAudio();
      const ph = work.state.phase;
      if (ph === 'idle' || ph === 'done') { setOwner(ex.name); await rest.reset(); await work.start(target * 1000); }
      else if (ph === 'running' || ph === 'ready') await work.pause();
      else if (ph === 'paused') await work.resume();
    });
    save.addEventListener('click', async () => {
      const secs = elapsedSecs(work.state.phase === 'paused' ? { durationMs: work.state.durationMs, remainingMs: work.state.remainingMs } : { durationMs: 0, remainingMs: 0 });
      await finishPart(secs);
    });
    // Si el tiempo terminó mientras estabas en otra pantalla (por ejemplo, el cronómetro), la serie se guarda ahora.
    const pending = takePendingWork(ex.name);
    if (pending != null) finishPart(pending);
    else if (work.state.phase === 'idle') work.setDuration(target * 1000).then(refresh);
    else if (work.state.phase === 'done' && owner() === ex.name) workUi.done();
  }

  async function addSet(ex, values) {
    unlockAudio();
    const sets = [...setsOf(ex.name), { n: setsOf(ex.name).length + 1, ...values }];
    session = await saveExercise(ex.name, { type: ex.type, sets });
    playSound('saved');
    tap('HEAVY');
    flash(`Serie ${sets.length} guardada`);
    justSaved = { name: ex.name, n: sets.length };
    setTimeout(() => { justSaved = null; }, 1500);
    const members = groupMembers(session.plan, ex);

    if (members.length > 1) {
      // Superserie: pasa al siguiente del grupo que todavía no hizo esta vuelta, sin descanso.
      const round = sets.length;
      const i = members.indexOf(ex);
      const order = [...members.slice(i + 1), ...members.slice(0, i)];
      const next = order.find((m) => setsOf(m.name).length < round && setsOf(m.name).length < m.sets);
      if (next) {
        await rest.reset();
        session = await setCurrent(next.name);
        defaultsFor(next);
        toast(`Sigue ${next.name}, sin descanso.`);
        draw();
        return;
      }
      // Terminó la vuelta: ahora sí, descanso.
      await rest.start(restSec * 1000);
      const again = members.find((m) => setsOf(m.name).length < m.sets);
      const after = again || pendingOf(session)[0];
      if (after) {
        session = await setCurrent(after.name);
        defaultsFor(after);
        toast(again ? `Vuelta terminada. Descansá y seguí con ${after.name}.` : `Superserie lista. Sigue ${after.name}.`);
      } else {
        toast('Hiciste todos los ejercicios. Cuando quieras, terminá la sesión.');
      }
      draw();
      return;
    }

    await rest.start(restSec * 1000);
    if (sets.length >= ex.sets) {
      const next = pendingOf(session)[0];
      if (next) {
        session = await setCurrent(next.name);
        defaultsFor(next);
        toast(`${ex.name} listo. Sigue ${next.name}.`);
      } else {
        toast('Hiciste todos los ejercicios. Cuando quieras, terminá la sesión.');
      }
    }
    draw();
  }

  function editSet(ex, i) {
    const s = setsOf(ex.name)[i];
    const timed = ex.type === 'tiempo';
    const sheet = openSheet(`
      <h2 id="edit-title">Serie ${i + 1} de ${esc(ex.name)}</h2>
      ${timed
        ? `<div class="two"><label class="field">Segundos<input class="input" id="e-secs" type="number" inputmode="numeric" min="0" value="${s.seconds}"></label>
           <label class="field">Kilos<input class="input" id="e-kg" type="text" inputmode="decimal" value="${fmtKg(s.weight || 0)}"></label></div>`
        : `<div class="two"><label class="field">Kilos<input class="input" id="e-kg" type="text" inputmode="decimal" value="${fmtKg(s.weight)}"></label>
           <label class="field">Repeticiones<input class="input" id="e-reps" type="number" inputmode="numeric" min="0" value="${s.reps}"></label></div>`}
      <button type="button" class="btn btn-primary btn-block" data-act="save">Guardar cambios</button>
      <button type="button" class="btn btn-ghost danger-text" data-act="delete">Borrar esta serie</button>`, { labelledBy: 'edit-title' });
    sheet.el.addEventListener('click', async (e) => {
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (!act) return;
      let sets = [...setsOf(ex.name)];
      if (act === 'delete') sets.splice(i, 1);
      else if (timed) {
        const w = parseFloat(String(sheet.el.querySelector('#e-kg').value).replace(',', '.'));
        sets[i] = { ...s, seconds: Math.max(0, parseInt(sheet.el.querySelector('#e-secs').value, 10) || 0), weight: Number.isFinite(w) && w >= 0 ? w : (s.weight || 0) };
      }
      else {
        const w = parseFloat(String(sheet.el.querySelector('#e-kg').value).replace(',', '.'));
        sets[i] = { ...s, weight: Number.isFinite(w) ? w : s.weight, reps: Math.max(0, parseInt(sheet.el.querySelector('#e-reps').value, 10) || 0) };
      }
      sets = sets.map((x, k) => ({ ...x, n: k + 1 }));
      session = await saveExercise(ex.name, { type: ex.type, sets });
      sheet.close();
      toast(act === 'delete' ? 'Serie borrada.' : 'Serie actualizada.');
      draw();
    });
  }

  // ---------- Reloj de la sesión y panel de descanso ----------
  function tickElapsed() {
    const el = root.querySelector('#elapsed');
    if (el) el.textContent = formatClock(Date.now() - session.startedAt, 'floor');
  }
  restUi = (v) => {
    const t = root.querySelector('#rest-time');
    const fill = root.querySelector('#rest-fill');
    if (!t || !fill) return;
    const showing = v.phase === 'idle' ? restSec * 1000 : v.remainingMs;
    t.textContent = v.phase === 'done' ? '¡Listo!' : formatClock(showing);
    fill.style.width = `${v.phase === 'running' || v.phase === 'paused' ? Math.round(100 * v.remainingMs / v.durationMs) : 0}%`;
    root.querySelector('.rest-panel')?.classList.toggle('is-running', v.phase === 'running');
  };
  const clock = setInterval(tickElapsed, 1000);

  const onChanged = async () => { session = await getActiveSession(); if (session) { defaultsFor(current()); draw(); } };
  window.addEventListener('hat:session-changed', onChanged);
  draw();
  document.body.classList.add('focus-mode');
  return () => {
    clearInterval(clock);
    window.removeEventListener('hat:session-changed', onChanged);
    restUi = null;
    workUi = null;
    document.body.classList.remove('focus-mode');
  };
}
