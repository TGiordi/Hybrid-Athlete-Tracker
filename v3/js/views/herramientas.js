// Pestaña Herramientas.
import { supabase, LEGACY_URL } from '../config.js';
import { esc, CHEV, toast } from '../ui.js';
import { getThemeSetting, setThemeSetting } from '../theme.js';
import { canInstall, promptInstall } from '../install.js';
import { scheduleAlarm } from '../native.js';
import { askProfile } from './coach.js';
import { soundSettings, setSoundSettings, playSound, unlockAudio } from '../sound.js';
import { enqueue } from '../sync.js';
import { loadRoutine, saveRoutineDay, DAY_KEYS, newId, normDay, parseTarget, loadAthleteProfile } from '../data.js';
import { openSheet } from './status.js';
import { loadMealPlan, setMealsDisabled } from '../meals.js';

const ICO_TIMER = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="13.5" r="7.5"></circle><path d="M12 13.5V9.5M9.5 2.5h5M12 2.5V6M18.5 6.5l1.5-1.5"></path></svg>';
const ICO_DOWNLOAD = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11m0 0l-4-4m4 4l4-4M5 20h14"></path></svg>';

const row = ({ title, hint = '', href = '', action = '', danger = false }) => {
  const inner = `<span><span class="title">${esc(title)}</span>${hint ? `<span class="hint">${esc(hint)}</span>` : ''}</span>${CHEV}`;
  const cls = `row-link${danger ? ' danger' : ''}`;
  return `<li>${href ? `<a class="${cls}" href="${esc(href)}">${inner}</a>` : `<button class="${cls}" type="button" data-action="${esc(action)}">${inner}</button>`}</li>`;
};

const SOUND_STYLES = [['suave', 'Suave'], ['claro', 'Claro'], ['vibrar', 'Solo vibrar'], ['silencio', 'Silencio']];

export async function renderHerramientas(root, { user }) {
  const theme = getThemeSetting();
  const themes = [['claro', 'Claro'], ['oscuro', 'Oscuro'], ['auto', 'Automático']];
  const snd = soundSettings();
  const native = Boolean(window.Capacitor?.isNativePlatform?.());

  root.innerHTML = `
    <header class="view-header"><button type="button" class="icon-btn" id="tools-back" aria-label="Volver"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"></path></svg></button><h1 class="h1 grow">Herramientas</h1></header>

    <section class="ai-credits section" aria-labelledby="ai-title">
      <div class="bubble"><strong id="ai-count">…</strong><span>créditos</span></div>
      <div class="ai-text">
        <h2 id="ai-title">Créditos de IA</h2>
        <span class="small">Cada mensaje al coach o rutina generada usa 1 crédito. Se recarga 1 por hora, hasta 10.</span>
        <span class="small muted">${esc(user?.email || '')}</span>
      </div>
    </section>

    <section class="quick section" aria-label="Accesos rápidos">
      <a class="q-primary" href="#/cronometro">${ICO_TIMER}<strong>Cronómetro</strong><span>Cuenta regresiva o libre</span></a>
      <a class="q-card" href="#/progreso?reporte=1">${ICO_DOWNLOAD}<strong>Reporte PDF</strong><span class="muted">Del período que elijas</span></a>
    </section>

    <section class="section">
      <h2 class="h2">Tu rutina</h2>
      <ul class="list card">
        ${row({ title: 'Editar la rutina', hint: 'Días, entrada en calor, ejercicios y superseries', href: '#/rutina' })}
        ${row({ title: 'Rutinas guardadas', hint: 'Guardá la rutina actual o cargá una anterior', action: 'saved' })}
        ${row({ title: 'Armar una rutina con el coach', hint: 'Contale tu objetivo', href: '#/coach' })}
        ${row({ title: 'Tus datos para el coach', hint: 'Altura, peso, edad y experiencia, para sugerirte pesos', action: 'profile' })}
      </ul>
    </section>

    <section class="section">
      <h2 class="h2">Comidas y avisos</h2>
      <ul class="list card">
        ${row({ title: 'Avisos', hint: 'Hora de cada comida, lo que hay que dejar listo y tus recordatorios', href: '#/avisos' })}
        ${row({ title: 'Peso', hint: 'Anotá tu peso, mirá el gráfico y elegí cada cuánto te pesás', href: '#/peso' })}
        ${row({ title: 'Plan de comidas', hint: 'Momentos del día, opciones, semanas y consejos', href: '#/plan-comidas' })}
        ${row({ title: 'Ocultar la sección Comidas', hint: 'Si no la usás, sale de la barra', action: 'meals-toggle' })}
      </ul>
    </section>

    <section class="section">
      <h2 class="h2">Registro</h2>
      <ul class="list card">
        ${row({ title: 'Historial de sesiones', hint: 'Ver, corregir o borrar sesiones', href: '#/progreso?sesiones=1' })}
        ${row({ title: 'Recorridos y otros entrenamientos', hint: 'Bici, trote, partidos y más', href: '#/historial' })}
      </ul>
    </section>

    <section class="section">
      <h2 class="h2" id="sound-title">Sonidos</h2>
      <div class="segmented" role="radiogroup" aria-labelledby="sound-title">
        ${SOUND_STYLES.map(([v, l]) => `<button type="button" role="radio" data-sound="${v}" aria-checked="${v === snd.style}">${l}</button>`).join('')}
      </div>
      <label class="field">Volumen<input type="range" id="vol" min="0.1" max="1" step="0.1" value="${snd.level}"></label>
      <div class="sound-tests">
        <button type="button" class="btn btn-pill" data-test="tick">3-2-1</button>
        <button type="button" class="btn btn-pill" data-test="go">Arranque</button>
        <button type="button" class="btn btn-pill" data-test="restEnd">Fin del descanso</button>
        <button type="button" class="btn btn-pill" data-test="record">Récord</button>
      </div>
      ${native ? `<p class="muted small">El fin del descanso suena también con el celular bloqueado y vibra. Con auriculares suena solo en los auriculares; sin auriculares, por el parlante (en silencio o en "solo vibrar", solo vibra). Usa el volumen de la música.</p>
      <div class="field"><span id="mix-title">Si estás escuchando música</span>
        <div class="segmented" role="radiogroup" aria-labelledby="mix-title">
          <button type="button" role="radio" data-mix="bajar" aria-checked="${snd.mix !== 'encima'}">Bajar la música</button>
          <button type="button" role="radio" data-mix="encima" aria-checked="${snd.mix === 'encima'}">Sonar encima</button>
        </div></div>
      <p class="muted small">Con "Bajar la música", la música baja un momento y vuelve sola. Algunas apps (Instagram, por ejemplo) en vez de bajar el volumen se pausan: si te pasa, elegí "Sonar encima".</p>
      <button type="button" class="btn btn-outline btn-block" id="test-alarm">Probar el aviso en 5 segundos</button>
      <p class="muted small">Tocalo y bloqueá el celular para ver cómo te va a avisar en el gimnasio.</p>`
        : '<p class="muted small">En el navegador, con el celular bloqueado puede no sonar. En la app de Android avisa con una notificación.</p>'}
    </section>

    <section class="section">
      <h2 class="h2" id="tema-title">Apariencia</h2>
      <div class="segmented" role="radiogroup" aria-labelledby="tema-title">
        ${themes.map(([value, label]) => `<button type="button" role="radio" data-theme-value="${value}" aria-checked="${value === theme}">${label}</button>`).join('')}
      </div>
    </section>

    <section class="section">
      <h2 class="h2">App</h2>
      <ul class="list card">
        ${canInstall() && !native ? row({ title: 'Instalar en el celular', hint: 'Abrila como una app, sin navegador', action: 'install' }) : ''}
        ${native ? '' : row({ title: 'Descargar la app para Android', hint: 'Archivo .apk con avisos de descanso', href: 'https://github.com/TGiordi/Hybrid-Athlete-Tracker/releases/latest/download/HAT.apk' })}
        ${row({ title: 'Escribir al soporte', hint: 'Contanos un problema o una idea', action: 'support' })}
        ${native ? '' : row({ title: 'Ir a la versión anterior', hint: 'La de siempre, por si la necesitás', href: LEGACY_URL })}
        ${row({ title: 'Cerrar sesión', hint: 'Salir de esta cuenta en este celular', action: 'logout' })}
      </ul>
    </section>

    <section class="section" aria-labelledby="creditos-title">
      <h2 class="h2" id="creditos-title">Créditos y agradecimientos</h2>
      <div class="card credits">
        <p><strong>Ilustraciones de ejercicios:</strong> Everkinetic, con licencia <a href="https://creativecommons.org/licenses/by-sa/4.0/deed.es" target="_blank" rel="noopener">CC BY-SA 4.0</a>. Les adaptamos los colores para que combinen con la app y escribimos las explicaciones en castellano.</p>
        <p><strong>Tipografía:</strong> Montserrat, con licencia SIL Open Font.</p>
        <p><strong>Hecha con:</strong> Supabase, Capacitor y html2pdf.js.</p>
        <p class="thanks">Gracias a Everkinetic y a todas las personas que comparten su trabajo de forma libre. Por ellas cada ejercicio de HAT tiene su guía ilustrada.</p>
      </div>
    </section>`;
  root.querySelector('#tools-back').addEventListener('click', () => { let tab = 'hoy'; try { tab = sessionStorage.getItem('hat_tab') || 'hoy'; } catch { /* sin almacenamiento */ } location.hash = `#/${tab}`; });

  root.querySelectorAll('[data-theme-value]').forEach((btn) => btn.addEventListener('click', () => {
    setThemeSetting(btn.dataset.themeValue);
    root.querySelectorAll('[data-theme-value]').forEach((b) => b.setAttribute('aria-checked', String(b === btn)));
  }));
  root.querySelectorAll('[data-sound]').forEach((btn) => btn.addEventListener('click', () => {
    setSoundSettings({ style: btn.dataset.sound });
    root.querySelectorAll('[data-sound]').forEach((b) => b.setAttribute('aria-checked', String(b === btn)));
    unlockAudio();
    playSound('restEnd');
  }));
  root.querySelector('#test-alarm')?.addEventListener('click', async () => {
    const ok = await scheduleAlarm(199, Date.now() + 5000, 'Terminó el descanso', 'Así te avisa HAT en el gimnasio.');
    toast(ok ? 'Listo: bloqueá el celular y esperá 5 segundos.' : 'HAT no tiene permiso para mostrar avisos. Activalo en Ajustes › Apps › HAT › Notificaciones.');
  });
  root.querySelectorAll('[data-mix]').forEach((b) => b.addEventListener('click', () => {
    setSoundSettings({ mix: b.dataset.mix });
    root.querySelectorAll('[data-mix]').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
  }));
  root.querySelector('#vol').addEventListener('change', (e) => { setSoundSettings({ level: Number(e.target.value) }); unlockAudio(); playSound('tick'); });
  root.querySelectorAll('[data-test]').forEach((b) => b.addEventListener('click', () => { unlockAudio(); playSound(b.dataset.test); }));

  root.querySelector('[data-action="logout"]')?.addEventListener('click', async () => {
    const { error } = await supabase.auth.signOut();
    if (error) toast('No se pudo cerrar la sesión. Probá de nuevo.');
  });
  root.querySelector('[data-action="install"]')?.addEventListener('click', promptInstall);
  root.querySelector('[data-action="support"]')?.addEventListener('click', () => openSupport(user));
  root.querySelector('[data-action="saved"]')?.addEventListener('click', () => openSaved(user));
  // Comidas: mostrar u ocultar la sección.
  const mealsRow = root.querySelector('[data-action="meals-toggle"]');
  loadMealPlan(user.id).then((p) => {
    if (!mealsRow) return;
    const off = Boolean(p?.disabled);
    mealsRow.querySelector('.title').textContent = off ? 'Mostrar la sección Comidas' : 'Ocultar la sección Comidas';
    mealsRow.dataset.off = String(off);
  }).catch(() => {});
  mealsRow?.addEventListener('click', async () => {
    const off = mealsRow.dataset.off === 'true';
    await setMealsDisabled(user.id, !off);
    toast(off ? 'Comidas vuelve a estar en la barra.' : 'Ocultamos Comidas. La podés volver a mostrar desde acá.');
    renderHerramientas(root, { user });
  });
  root.querySelector('[data-action="profile"]')?.addEventListener('click', async () => askProfile(user, await loadAthleteProfile(user.id)));

  const countEl = root.querySelector('#ai-count');
  try {
    const { data, error } = await supabase.from('profiles').select('ai_credits, has_infinite_credits').eq('id', user.id).maybeSingle();
    if (error || !data) throw error;
    countEl.textContent = data.has_infinite_credits ? '∞' : String(data.ai_credits ?? 0);
  } catch { countEl.textContent = '–'; }
}

function openSupport(user) {
  const sheet = openSheet(`
    <h2 id="sup-title">Escribir al soporte</h2>
    <label class="field">Mensaje<textarea class="input textarea" id="sup-msg" rows="5" placeholder="Contá qué pasó o qué te gustaría que tenga la app"></textarea></label>
    <button type="button" class="btn btn-primary btn-block" data-send>Enviar</button>
    <button type="button" class="btn btn-ghost" data-close>Cancelar</button>`, { labelledBy: 'sup-title' });
  sheet.el.querySelector('[data-close]').addEventListener('click', sheet.close);
  sheet.el.querySelector('[data-send]').addEventListener('click', async () => {
    const msg = sheet.el.querySelector('#sup-msg').value.trim();
    if (!msg) { toast('Escribí tu mensaje.'); return; }
    await enqueue({ kind: 'upsert', table: 'support_tickets', rows: [{ id: newId(), user_id: user.id, message: `${msg}\n\n[HAT v3 · ${navigator.userAgent}]` }], onConflict: 'id', label: 'Soporte' });
    sheet.close();
    toast('Mensaje enviado. ¡Gracias!');
  });
}

// Rutinas guardadas: copia de toda la semana para volver a cargarla después.
async function openSaved(user) {
  const sheet = openSheet(`<h2 id="sv-title">Rutinas guardadas</h2><div class="sv-body"><p class="muted">Cargando…</p></div>`, { labelledBy: 'sv-title' });
  const body = sheet.el.querySelector('.sv-body');
  async function draw() {
    let saved = [];
    try {
      const { data, error } = await supabase.from('saved_routines').select('id, routine_name, created_at').eq('user_id', user.id).order('created_at', { ascending: false });
      if (error) throw error;
      saved = data || [];
    } catch {
      body.innerHTML = '<p>Para ver tus rutinas guardadas hace falta conexión.</p><button type="button" class="btn btn-ghost" data-close>Cerrar</button>';
      body.querySelector('[data-close]').addEventListener('click', sheet.close);
      return;
    }
    body.innerHTML = `
      <label class="field">Guardar la rutina actual como<input class="input" id="sv-name" placeholder="Ej.: Pretemporada 2027"></label>
      <button type="button" class="btn btn-primary btn-block" data-save>Guardar</button>
      <ul class="list">${saved.map((r) => `<li class="row-between sv-row"><span>${esc(r.routine_name)}<span class="muted small"> · ${new Date(r.created_at).toLocaleDateString('es-AR')}</span></span>
        <span><button type="button" class="btn btn-pill" data-load="${r.id}">Cargar</button> <button type="button" class="btn btn-ghost danger-text" data-del="${r.id}">Borrar</button></span></li>`).join('') || '<li class="muted small">Todavía no guardaste ninguna.</li>'}</ul>
      <button type="button" class="btn btn-ghost" data-close>Cerrar</button>`;
    body.querySelector('[data-close]').addEventListener('click', sheet.close);
    body.querySelector('[data-save]').addEventListener('click', async () => {
      const name = body.querySelector('#sv-name').value.trim();
      if (!name) { toast('Poné un nombre.'); return; }
      const routine = await loadRoutine(user.id);
      const exercises = DAY_KEYS.flatMap((d) => (routine.byDay[d] || []).map((e, i) => ({
        day_of_week: d, exercise_name: e.name, sets: e.sets, target_reps: `${e.type === 'tiempo' ? `${e.targetSec}s` : e.scheme} - ${e.restSec}s rest`,
        exercise_type: e.type, order_index: i, rest_seconds: e.restSec, target_seconds: e.type === 'tiempo' ? e.targetSec : null,
        catalog_id: e.catalogId || null, superset_group: e.group || null, notes: e.notes || null,
      })));
      if (!exercises.length) { toast('Tu rutina está vacía.'); return; }
      const { error } = await supabase.from('saved_routines').insert([{ user_id: user.id, routine_name: name, routine_data: { version: 3, exercises, days: routine.days } }]);
      if (error) { toast('No se pudo guardar. Revisá la conexión.'); return; }
      toast('Rutina guardada.');
      draw();
    });
    body.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
      await supabase.from('saved_routines').delete().eq('id', b.dataset.del).eq('user_id', user.id);
      draw();
    }));
    body.querySelectorAll('[data-load]').forEach((b) => b.addEventListener('click', async () => {
      if (!b.dataset.confirmed) { b.dataset.confirmed = '1'; b.textContent = '¿Reemplazar la actual?'; return; }
      const { data, error } = await supabase.from('saved_routines').select('routine_data').eq('id', b.dataset.load).single();
      if (error) { toast('No se pudo cargar.'); return; }
      const raw = data.routine_data;
      const rows = Array.isArray(raw) ? raw : raw.exercises || [];
      const days = Array.isArray(raw) ? {} : raw.days || {};
      const current = await loadRoutine(user.id);
      for (const d of DAY_KEYS) {
        const list = rows.filter((r) => normDay(r.day_of_week) === d).sort((a, c) => (a.order_index ?? 0) - (c.order_index ?? 0)).map((r) => {
          const type = r.exercise_type === 'tiempo' ? 'tiempo' : 'carga';
          const p = parseTarget(r.target_reps, type);
          return { routineId: newId(), name: r.exercise_name, sets: r.sets || 3, type, scheme: p.scheme, repsHint: p.repsHint, restSec: r.rest_seconds ?? p.restSec ?? 90, targetSec: r.target_seconds ?? p.targetSec ?? 45, catalogId: r.catalog_id || '', group: r.superset_group || '', notes: r.notes || '' };
        });
        await saveRoutineDay(user.id, d, { title: days[d]?.title || '', warmup: days[d]?.warmup || [], exercises: list, removedIds: (current.byDay[d] || []).map((e) => e.routineId) });
      }
      sheet.close();
      toast('Rutina cargada.');
      location.hash = '#/hoy';
    }));
  }
  draw();
}
