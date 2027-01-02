// Avisos: elegir qué notificaciones manda HAT (comidas, preparación, recordatorios propios) y a qué hora.
import { esc, toast } from '../ui.js';
import { DAY_SHORT, DAY_NAMES } from '../data.js';
import { loadMealPlan } from '../meals.js';
import { loadReminderSettings, saveReminderSettings, newReminderId, syncReminders } from '../reminders.js';
import { isNative, ensureNotifyPermission, setNativeReminders } from '../native.js';
import { freqText } from '../weight.js';
import { openSheet } from './status.js';

const ICO = {
  back: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"></path></svg>',
  check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"></path></svg>',
  x: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"></path></svg>',
};
const keep = (id, on, text) => `<button type="button" class="keep" id="${id}" aria-pressed="${on}"><span class="box">${ICO.check}</span><span>${text}</span></button>`;
const daysText = (days) => (days.length === 7 ? 'Todos los días' : days.length === 5 && [0, 1, 2, 3, 4].every((d) => days.includes(d)) ? 'De lunes a viernes' : days.sort().map((d) => DAY_SHORT[d]).join(', '));

// Qué platos entran en cada aviso, para que se entienda qué llega en cada uno.
const namesOf = (plan, test) => plan.dishes.filter((d) => d.prep && test(d.prep.when)).map((d) => d.name);
const listText = (names, none) => (names.length ? `En tu plan: ${names.slice(0, 4).join(', ')}${names.length > 4 ? ` y ${names.length - 4} más` : ''}.` : none);
const PREP_KINDS = [
  { key: 'prep', label: 'Lo que se prepara la noche anterior', covers: (plan) => listText(namesOf(plan, (w) => w !== 'dia'), 'Ningún plato de tu plan se prepara la noche anterior.') },
  { key: 'buy', label: 'Lo que hay que comprar para el día siguiente', covers: (plan) => listText(namesOf(plan, (w) => w === 'dia'), 'Ningún plato de tu plan necesita comprar algo el día anterior.') },
  { key: 'tasks', label: 'Tareas del plan (por ejemplo, cocinar para la semana)', covers: (plan) => (plan.tasks.length ? `${plan.tasks.length} ${plan.tasks.length === 1 ? 'tarea' : 'tareas'} en tu plan. Te avisa el día que toca.` : 'Tu plan no tiene tareas. Las agregás en Editar plan.') },
];

export async function renderAvisos(root, { user }) {
  root.innerHTML = '<p class="muted" aria-busy="true">Cargando…</p>';
  const native = isNative();
  let settings = await loadReminderSettings(user.id);
  let plan = null;
  try { plan = await loadMealPlan(user.id); } catch { /* sin plan */ }
  const hasPlan = plan && !plan.disabled;

  async function save(next) {
    settings = await saveReminderSettings(user.id, next);
    draw();
  }

  function editCustom(c) {
    const isNew = !c;
    const r = c ? { ...c, days: [...c.days] } : { id: newReminderId(), title: '', note: '', time: '09:00', days: [0, 1, 2, 3, 4, 5, 6], on: true };
    const sheet = openSheet(`
      <h2 id="rem-title">${isNew ? 'Nuevo recordatorio' : 'Editar recordatorio'}</h2>
      <label class="field">Qué te recuerdo<input class="input" id="r-title" value="${esc(r.title)}" placeholder="Ej.: Tomar la creatina"></label>
      <label class="field">Detalle (opcional)<input class="input" id="r-note" value="${esc(r.note)}" placeholder="Ej.: 5 g con la merienda"></label>
      <label class="field">Hora<input class="input" id="r-time" type="time" value="${esc(r.time)}"></label>
      <span class="field-label" id="r-days-title">Qué días</span>
      <div class="chips" role="group" aria-labelledby="r-days-title">${DAY_SHORT.map((d, i) => `<button type="button" class="chip" data-day="${i}" aria-pressed="${r.days.includes(i)}" aria-label="${DAY_NAMES[i]}">${d}</button>`).join('')}</div>
      <div class="guide-actions">
        <button type="button" class="btn btn-primary btn-block" data-a="ok">${isNew ? 'Agregar' : 'Guardar'}</button>
        ${isNew ? '' : '<button type="button" class="btn btn-outline btn-block danger" data-a="del">Borrar recordatorio</button>'}
        <button type="button" class="btn btn-ghost btn-block" data-a="no">Cancelar</button>
      </div>`, { labelledBy: 'rem-title' });
    const $ = (s) => sheet.el.querySelector(s);
    sheet.el.querySelectorAll('[data-day]').forEach((b) => b.addEventListener('click', () => b.setAttribute('aria-pressed', String(b.getAttribute('aria-pressed') !== 'true'))));
    sheet.el.addEventListener('click', async (e) => {
      const a = e.target.closest('[data-a]')?.dataset.a;
      if (!a) return;
      if (a === 'no') { sheet.close(); return; }
      if (a === 'del') { sheet.close(); await save({ ...settings, custom: settings.custom.filter((x) => x.id !== r.id) }); toast('Recordatorio borrado.'); return; }
      const title = $('#r-title').value.trim();
      if (!title) { toast('Escribí qué querés que te recuerde.'); $('#r-title').focus(); return; }
      const days = [...sheet.el.querySelectorAll('[data-day][aria-pressed="true"]')].map((b) => Number(b.dataset.day));
      if (!days.length) { toast('Elegí al menos un día.'); return; }
      const next = { ...r, title, note: $('#r-note').value.trim(), time: $('#r-time').value || '09:00', days };
      sheet.close();
      await save({ ...settings, custom: isNew ? [...settings.custom, next] : settings.custom.map((x) => (x.id === r.id ? next : x)) });
      toast(isNew ? 'Recordatorio agregado.' : 'Recordatorio guardado.');
    });
  }

  function draw() {
    const times = hasPlan ? plan.slots.filter((s) => s.time).map((s) => `${s.name} ${s.time}`).join(', ') : '';
    root.innerHTML = `
      <header class="view-header">
        <a class="icon-btn" href="#/herramientas" aria-label="Volver">${ICO.back}</a>
        <h1 class="h1 grow">Avisos</h1>
      </header>
      ${native ? '' : `<section class="section card pad"><p><strong>Los avisos llegan en la app de Android.</strong> En el navegador podés configurarlos, pero las notificaciones solo llegan con la app instalada.</p>
        <a class="btn btn-outline btn-block" href="#/herramientas">Cómo bajar la app</a></section>`}
      <section class="section card pad">
        <h2 class="h2">Comidas</h2>
        ${hasPlan ? `
          ${keep('meals-on', settings.meals.on, 'Avisarme a la hora de cada comida')}
          <p class="muted small">${esc(times || 'Tus momentos del día no tienen horario. Ponéselos en Editar plan.')}</p>
          <span class="field-label" id="before-title">¿Cuándo?</span>
          <div class="chips" role="radiogroup" aria-labelledby="before-title">${[[0, 'A la hora'], [15, '15 min antes'], [30, '30 min antes'], [60, '1 hora antes']].map(([v, l]) => `<button type="button" class="chip" role="radio" data-before="${v}" aria-checked="${settings.meals.before === v}">${l}</button>`).join('')}</div>
          <p class="muted small">Desde la notificación marcás la comida como comida, sin abrir la app.</p>`
          : '<p class="muted">Cuando cargues tu plan en Comidas, acá podés activar los avisos de cada comida.</p>'}
      </section>
      ${hasPlan ? `<section class="section card pad">
        <h2 class="h2">Preparar y comprar</h2>
        <p class="muted small">En cada plato del plan elegís si se prepara la noche anterior o si hay que comprar algo el día anterior (Editar plan, tocando el plato).</p>
        ${PREP_KINDS.map((k) => `
          <div class="prep-kind">
            ${keep(`${k.key}-on`, settings[k.key].on, k.label)}
            <div class="prep-kind-row"><label class="field">Hora<input class="input" id="${k.key}-time" type="time" value="${esc(settings[k.key].time)}" ${settings[k.key].on ? '' : 'disabled'}></label>
            <p class="muted small">${esc(k.covers(plan))}</p></div>
          </div>`).join('<hr class="sep">')}
        <p class="muted small">Desde la notificación lo marcás como listo sin abrir la app. Si un día cambiás la comida, el aviso es el de la comida nueva.</p>
      </section>` : ''}
      <section class="section card pad">
        <div class="row-between"><h2 class="h2">Peso</h2><a class="link-btn" href="#/peso">${settings.weight.on ? 'Cambiar' : 'Activar'}</a></div>
        <p class="muted small">${settings.weight.on ? `${esc(freqText(settings.weight))}. Tocá el aviso para anotarlo.` : 'No estás registrando tu peso.'}</p>
      </section>
      <section class="section card pad">
        <h2 class="h2">Recordatorios</h2>
        <p class="muted small">Lo que quieras que te recuerde todos los días o algunos días, como tomar la creatina o un suplemento. También los tildás en Comidas.</p>
        <ul class="rem-list">${settings.custom.map((c) => `
          <li class="rem-row">
            <button type="button" class="rem-main" data-edit="${esc(c.id)}"><span class="ex-name">${esc(c.title)}</span><span class="ex-meta">${esc(c.time)}, ${esc(daysText(c.days).replace(/^(Todos|De)/, (w) => w.toLowerCase()))}${c.note ? `. ${esc(c.note)}` : ''}</span></button>
            <button type="button" class="switch" data-toggle="${esc(c.id)}" role="switch" aria-checked="${c.on}" aria-label="${c.on ? 'Apagar' : 'Prender'} ${esc(c.title)}"><span></span></button>
          </li>`).join('') || '<li class="muted small">Sin recordatorios.</li>'}</ul>
        <button type="button" class="btn btn-outline" id="rem-add">Agregar recordatorio</button>
      </section>
      ${native ? '<section class="section"><button type="button" class="btn btn-ghost btn-block" id="test">Probar un aviso en 5 segundos</button></section>' : ''}`;
    const $ = (s) => root.querySelector(s);
    $('#meals-on')?.addEventListener('click', () => save({ ...settings, meals: { ...settings.meals, on: !settings.meals.on } }));
    root.querySelectorAll('[data-before]').forEach((b) => b.addEventListener('click', () => save({ ...settings, meals: { ...settings.meals, before: Number(b.dataset.before) } })));
    for (const { key } of PREP_KINDS) {
      $(`#${key}-on`)?.addEventListener('click', () => save({ ...settings, [key]: { ...settings[key], on: !settings[key].on } }));
      $(`#${key}-time`)?.addEventListener('change', (e) => { if (e.target.value) save({ ...settings, [key]: { ...settings[key], time: e.target.value } }); });
    }
    root.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => editCustom(settings.custom.find((c) => c.id === b.dataset.edit))));
    root.querySelectorAll('[data-toggle]').forEach((b) => b.addEventListener('click', () => save({ ...settings, custom: settings.custom.map((c) => (c.id === b.dataset.toggle ? { ...c, on: !c.on } : c)) })));
    $('#rem-add').addEventListener('click', () => editCustom(null));
    $('#test')?.addEventListener('click', async () => {
      if (!(await ensureNotifyPermission())) { toast('HAT no tiene permiso para mandar notificaciones. Activalo en los ajustes del celular.'); return; }
      // Aviso de prueba, y después se vuelven a programar los de siempre.
      await setNativeReminders([{ id: 9999, at: Date.now() + 5000, ref: 'prueba|0|0', title: 'Así se ven los avisos de HAT', body: 'Desde acá vas a poder marcar las cosas como hechas.', ruta: '#/avisos', hecho: 'Hecho' }]);
      toast('Bloqueá el celular si querés: el aviso llega en 5 segundos.');
      setTimeout(() => syncReminders(user.id).catch(() => {}), 8000);
    });
  }

  draw();
}
