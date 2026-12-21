// Selector con el estilo de HAT (claro u oscuro), en lugar de la lista nativa de Android.
import { esc, CHEV } from '../ui.js';
import { openSheet } from './status.js';

const CHECK = '<svg class="ico check-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"></path></svg>';

// Botón que muestra la opción elegida. id: para encontrarlo; label: texto visible.
export function selectButton(id, label, aria = '') {
  return `<button type="button" class="select-btn" id="${id}" aria-haspopup="dialog"${aria ? ` aria-label="${esc(aria)}"` : ''}><span>${esc(label)}</span>${CHEV}</button>`;
}

// options: [{ value, label, meta? }]. Devuelve el valor elegido, o null si se cerró sin elegir.
export function pickOption({ title, options, value, search = options.length > 12 }) {
  return new Promise((resolve) => {
    let chosen = null;
    const items = (list) => list.map((o) => `
      <li><button type="button" class="option" role="option" data-v="${esc(String(o.value))}" aria-selected="${String(o.value) === String(value)}">
        <span class="opt-text"><span>${esc(o.label)}</span>${o.meta ? `<span class="opt-meta">${esc(o.meta)}</span>` : ''}</span>${CHECK}</button></li>`).join('');
    const sheet = openSheet(`
      <h2 id="pick-title">${esc(title)}</h2>
      ${search ? '<input class="input option-search" id="opt-q" type="search" placeholder="Buscar" aria-label="Buscar">' : ''}
      <ul class="option-list" role="listbox" aria-labelledby="pick-title">${items(options)}</ul>`, { labelledBy: 'pick-title', onClose: () => resolve(chosen) });
    const list = sheet.el.querySelector('.option-list');
    list.addEventListener('click', (e) => {
      const b = e.target.closest('[data-v]');
      if (!b) return;
      chosen = options.find((o) => String(o.value) === b.dataset.v)?.value ?? null;
      sheet.close();
    });
    sheet.el.querySelector('#opt-q')?.addEventListener('input', (e) => {
      const q = e.target.value.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      list.innerHTML = items(options.filter((o) => o.label.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').includes(q)));
    });
    // La opción elegida queda a la vista al abrir.
    setTimeout(() => sheet.el.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'center' }), 30);
  });
}
