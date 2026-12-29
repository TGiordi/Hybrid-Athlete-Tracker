// Lista de compras: elegís hasta qué día comprás y se arma sola con lo que toca en esos días.
import { esc, toast } from '../ui.js';
import { DAY_NAMES, MONTHS, dayIndex } from '../data.js';
import { loadMealPlan, addDays, parseDate } from '../meals.js';
import { buildShopping, loadShopping, saveShopping, shoppingText, CATS } from '../shopping.js';
import { localDate } from '../session.js';
import { isNative, nativePlugin, tap } from '../native.js';

const ICO = {
  back: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"></path></svg>',
  check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"></path></svg>',
  share: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="18" cy="5" r="2.5"></circle><circle cx="6" cy="12" r="2.5"></circle><circle cx="18" cy="19" r="2.5"></circle><path d="M8.2 10.8l7.6-4.4M8.2 13.2l7.6 4.4"></path></svg>',
};

const today0 = () => { const t = new Date(); return new Date(t.getFullYear(), t.getMonth(), t.getDate()); };
const dayLabel = (d) => `${DAY_NAMES[dayIndex(d)].toLowerCase()} ${d.getDate()}${d.getMonth() !== today0().getMonth() ? ` de ${MONTHS[d.getMonth()]}` : ''}`;
const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
const rangeLabel = (from, to) => `del ${dayLabel(from)} al ${dayLabel(to)}`;

export async function renderCompras(root, { user }) {
  root.innerHTML = '<p class="muted" aria-busy="true">Cargando…</p>';
  let plan = null;
  let list = null;
  try { [plan, list] = await Promise.all([loadMealPlan(user.id), loadShopping(user.id)]); } catch { /* sin conexión: lo que haya en el celular */ }
  if (!plan || plan.disabled) {
    root.innerHTML = `<header class="view-header"><a class="icon-btn" href="#/comidas" aria-label="Volver a Comidas">${ICO.back}</a><h1 class="h1 grow">Lista de compras</h1></header>
      <section class="section card pad"><p>Para armar la lista de compras primero cargá tu plan de comidas.</p><a class="btn btn-primary btn-block" href="#/comidas">Ir a Comidas</a></section>`;
    return;
  }

  let building = !list;
  // La próxima compra arranca el día después de lo que cubría la anterior (si todavía no pasó).
  const startDefault = () => {
    const t = today0();
    if (list?.to) { const next = addDays(parseDate(list.to), 1); if (next > t) return next; }
    return t;
  };
  let from = startDefault();
  let choice = 'domingo';
  let customTo = null;
  const toFor = () => {
    if (choice === 'domingo') { const d = addDays(from, 6 - dayIndex(from)); return d; }
    if (choice === 'semana') return addDays(from, 6);
    if (choice === 'dos') return addDays(from, 13);
    return customTo && customTo >= from ? customTo : addDays(from, 6);
  };

  async function drawBuilder() {
    const to = toFor();
    const preview = await buildShopping(user.id, plan, from, to);
    const prevNote = list?.to && parseDate(list.to) >= today0()
      ? `<p class="muted small">Tu compra anterior cubría hasta el ${esc(dayLabel(parseDate(list.to)))}, por eso esta arranca el ${esc(dayLabel(from))}.</p>` : '';
    root.innerHTML = `
      <header class="view-header">
        <a class="icon-btn" href="${list ? '#/compras' : '#/comidas'}" data-back aria-label="Volver">${ICO.back}</a>
        <h1 class="h1 grow">Hacer la compra</h1>
      </header>
      <section class="section card pad">
        <label class="field">Desde<input class="input" type="date" id="from" value="${localDate(from.getTime())}"></label>
        ${prevNote}
        <span class="field-label" id="to-title">¿Hasta qué día comprás?</span>
        <div class="chips" role="radiogroup" aria-labelledby="to-title">
          ${[['domingo', 'Hasta el domingo'], ['semana', 'Una semana'], ['dos', 'Dos semanas'], ['otra', 'Otro día']].map(([k, l]) => `<button type="button" class="chip" role="radio" data-to="${k}" aria-checked="${choice === k}">${l}</button>`).join('')}
        </div>
        ${choice === 'otra' ? `<label class="field">Hasta<input class="input" type="date" id="to" min="${localDate(from.getTime())}" value="${localDate(to.getTime())}"></label>` : ''}
        <p class="strong">${esc(cap(rangeLabel(from, to)))}: ${preview.meals} ${preview.meals === 1 ? 'comida' : 'comidas'}, ${preview.items.length} productos.</p>
        ${preview.undefinedMeals.length ? `<p class="muted small">${preview.undefinedMeals.length} ${preview.undefinedMeals.length === 1 ? 'comida no tiene' : 'comidas no tienen'} nada elegido y no entran en la lista.</p>` : ''}
        <button type="button" class="btn btn-primary btn-block" id="build" ${preview.items.length ? '' : 'disabled'}>Armar la lista</button>
      </section>`;
    root.querySelector('#from').addEventListener('change', (e) => { if (e.target.value) { from = parseDate(e.target.value); drawBuilder(); } });
    root.querySelector('#to')?.addEventListener('change', (e) => { if (e.target.value) { customTo = parseDate(e.target.value); drawBuilder(); } });
    root.querySelectorAll('[data-to]').forEach((b) => b.addEventListener('click', () => { choice = b.dataset.to; if (choice === 'otra' && !customTo) customTo = addDays(from, 3); drawBuilder(); }));
    root.querySelector('[data-back]').addEventListener('click', (e) => { if (list) { e.preventDefault(); building = false; draw(); } });
    root.querySelector('#build').addEventListener('click', async () => {
      list = await buildShopping(user.id, plan, from, toFor());
      await saveShopping(user.id, list);
      building = false;
      toast('Lista armada.');
      draw();
    });
  }

  function drawList() {
    const f = parseDate(list.from); const t = parseDate(list.to);
    const done = list.items.filter((i) => i.checked).length;
    const groups = CATS.map(([cat, label]) => {
      const items = list.items.filter((i) => i.cat === cat);
      if (!items.length) return '';
      return `<section class="section card pad shop-group">
        <h2 class="h3">${esc(label)}</h2>
        ${items.map((i) => `<button type="button" class="warm-item shop-item" data-item="${esc(i.key)}" aria-pressed="${i.checked}">
          <span class="tick">${ICO.check}</span><span class="shop-name">${esc(i.name)}${i.note ? `<span class="muted small">${esc(i.note)}</span>` : ''}</span><span class="shop-qty">${esc(i.qty)}</span></button>`).join('')}
      </section>`;
    }).join('');
    root.innerHTML = `
      <header class="view-header">
        <a class="icon-btn" href="#/comidas" aria-label="Volver a Comidas">${ICO.back}</a>
        <h1 class="h1 grow">Lista de compras</h1>
      </header>
      <section class="section">
        <div class="row-between"><p class="strong">${esc(cap(rangeLabel(f, t)))}</p><span class="muted small">${done} de ${list.items.length}</span></div>
        <p class="muted small">Tocá lo que ya compraste o ya tenés en casa.${list.undefinedMeals?.length ? ` ${list.undefinedMeals.length} ${list.undefinedMeals.length === 1 ? 'comida sin elegir no entra' : 'comidas sin elegir no entran'}.` : ''}</p>
        <div class="two">
          <button type="button" class="btn btn-outline" id="share">${ICO.share}Compartir</button>
          <button type="button" class="btn btn-outline" id="new">Armar otra lista</button>
        </div>
      </section>
      ${groups}
      <p class="muted small section">Las comidas que son lo que sobró de otro día no suman: ya entran con la comida en que se cocinan.</p>`;
    root.querySelectorAll('[data-item]').forEach((b) => b.addEventListener('click', async () => {
      const it = list.items.find((i) => i.key === b.dataset.item);
      it.checked = !it.checked;
      b.setAttribute('aria-pressed', String(it.checked));
      tap('LIGHT');
      await saveShopping(user.id, list);
      root.querySelector('.row-between .muted').textContent = `${list.items.filter((i) => i.checked).length} de ${list.items.length}`;
    }));
    root.querySelector('#new').addEventListener('click', () => { building = true; from = startDefault(); choice = 'domingo'; customTo = null; draw(); });
    root.querySelector('#share').addEventListener('click', () => share(shoppingText(list, rangeLabel(f, t))));
  }

  async function share(text) {
    try {
      const sh = isNative() ? nativePlugin('Share') : null;
      if (sh) { await sh.share({ title: 'Lista de compras', text, dialogTitle: 'Mandar la lista' }); return; }
      if (navigator.share) { await navigator.share({ title: 'Lista de compras', text }); return; }
      await navigator.clipboard.writeText(text);
      toast('Copiamos la lista. Pegala donde quieras.');
    } catch (err) {
      if (err?.name !== 'AbortError') toast('No se pudo compartir la lista.');
    }
  }

  function draw() { if (building) drawBuilder(); else drawList(); }
  draw();
}
