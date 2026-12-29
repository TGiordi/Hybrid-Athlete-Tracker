// Lista de compras: junta lo que lleva cada comida entre dos fechas, agrupado por sección del super.
// No hay día fijo de compra: la persona elige hasta qué día compra, y la próxima lista arranca donde terminó esta.
import { supabase } from './config.js';
import { kvGet, kvSet } from './store.js';
import { enqueue, hasPendingFor } from './sync.js';
import { dayMeals, localMealLogs, addDays } from './meals.js';
import { localDate } from './session.js';
import { norm } from './nutrition.js';

export const CATS = [
  ['verduleria', 'Verdulería'],
  ['carniceria', 'Carnicería y pescadería'],
  ['lacteos', 'Lácteos y huevos'],
  ['panaderia', 'Panadería'],
  ['almacen', 'Almacén'],
  ['cocido', 'Cocido (calculá cuánto comprar en crudo)'],
];
const CAT_WORDS = [
  ['carniceria', /\b(pollo|pechuga|carne|solomillo|cerdo|nalga|cuadril|peceto|lomo|bife|merluza|salmon|trucha|pescado|bondiola)/],
  ['lacteos', /\b(leche|yogur|queso|ricota|huevo|manteca|crema)/],
  ['panaderia', /\b(pan|panes|tostadas|tortillas?|tapas? de tarta|masa)\b/],
  ['almacen', /\b(tomate triturado|salsa de tomate|pure de tomate)/],
  ['verduleria', /\b(fruta|banana|naranja|manzana|frutilla|durazno|ciruela|pera|kiwi|mandarina|palta|tomate|lechuga|zanahoria|cebolla|papa|batata|verdura|vegetal|ensalada|limon|morron|zapallito|zapallo|brocoli|espinaca|acelga|rucula|choclo|perejil|hojas)/],
];
function categoryOf(name) {
  const n = norm(name);
  if (/\bcocid[oa]s?\b/.test(n)) return 'cocido';
  for (const [cat, re] of CAT_WORDS) if (re.test(n)) return cat;
  return 'almacen';
}

// Nombre para juntar el mismo producto: sin paréntesis ni cómo se prepara, y en singular.
const PREP_WORDS = /\b(revueltos?|duros?|batidos?|desmenuzad[oa]s?|a la plancha|en filet|escurrid[oa]s?|a eleccion|chic[oa]s?|crud[oa]s?|sec[oa]s?)\b/g;
const cleanName = (item) => String(item).replace(/\([^)]*\)/g, '').replace(/\s+/g, ' ').trim();
const keyOf = (item) => norm(cleanName(item)).replace(PREP_WORDS, '').split(' ').filter(Boolean).map((w) => (/[nlrd]es$/.test(w) ? w.slice(0, -2) : w.replace(/s$/, ''))).join(' ');

const MASS = { g: 1, gr: 1, grs: 1, kg: 1000, cda: 15, cdas: 15, cucharada: 15, cucharadas: 15, cdita: 5, cditas: 5, cucharadita: 5, cucharaditas: 5 };
const VOL = { ml: 1, cc: 1, l: 1000, lt: 1000, litro: 1000, litros: 1000 };
function baseOf(ing) {
  if (ing.qty == null || Number.isNaN(ing.qty)) return { base: 'none', qty: 0 };
  const u = norm(ing.unit);
  if (MASS[u]) return { base: 'g', qty: ing.qty * MASS[u] };
  if (VOL[u]) return { base: 'ml', qty: ing.qty * VOL[u] };
  if (/^latas?$/.test(u)) return { base: 'lata', qty: ing.qty };
  if (!u || /^(u|unidad|unidades)$/.test(u)) return { base: 'u', qty: ing.qty };
  return { base: u, qty: ing.qty };
}
const num = (n) => (Math.round(n * 10) / 10).toLocaleString('es-AR');
function qtyText(parts) {
  const out = [];
  if (parts.g) out.push(parts.g >= 1000 ? `${num(parts.g / 1000)} kg` : `${Math.round(parts.g >= 100 ? Math.ceil(parts.g / 10) * 10 : parts.g)} g`);
  if (parts.ml) out.push(parts.ml >= 1000 ? `${num(parts.ml / 1000)} L` : `${Math.round(parts.ml)} ml`);
  if (parts.lata) out.push(`${num(parts.lata)} ${parts.lata === 1 ? 'lata' : 'latas'}`);
  if (parts.u) out.push(`${num(parts.u)} u.`);
  for (const [k, v] of Object.entries(parts)) if (!['g', 'ml', 'lata', 'u', 'none'].includes(k)) out.push(`${num(v)} ${k}`);
  return out.join(' + ');
}

// Arma la lista entre from y to (fechas, inclusive).
export async function buildShopping(userId, plan, from, to) {
  const map = new Map();
  let meals = 0;
  const undefinedMeals = [];
  for (let d = new Date(from); d <= to; d = addDays(d, 1)) {
    const logs = await localMealLogs(userId, d);
    for (const m of dayMeals(plan, d, logs)) {
      if (!m.dish) { if (!m.text) undefinedMeals.push({ date: localDate(d.getTime()), slot: m.slot.name }); continue; }
      if (m.leftover) continue; // ya entra con la comida en que se cocina
      meals += 1;
      for (const ing of m.dish.ingredients) {
        const key = keyOf(ing.item);
        if (!key) continue;
        const it = map.get(key) || { key, name: cleanName(ing.item), parts: {}, uses: 0 };
        if (cleanName(ing.item).length < it.name.length) it.name = cleanName(ing.item); // "Huevos" antes que "Huevos revueltos"
        const b = baseOf(ing);
        it.parts[b.base] = (it.parts[b.base] || 0) + b.qty;
        it.uses += 1;
        map.set(key, it);
      }
    }
  }
  const items = [...map.values()].map((it) => {
    const qty = qtyText(it.parts);
    const name = it.name.charAt(0).toUpperCase() + it.name.slice(1);
    return { key: it.key, name, qty, note: qty ? '' : `Para ${it.uses} ${it.uses === 1 ? 'comida' : 'comidas'}`, cat: categoryOf(it.name), checked: false };
  });
  const order = Object.fromEntries(CATS.map(([k], i) => [k, i]));
  items.sort((a, b) => order[a.cat] - order[b.cat] || a.name.localeCompare(b.name, 'es'));
  return { from: localDate(from.getTime()), to: localDate(to.getTime()), meals, undefinedMeals, items, createdAt: Date.now() };
}

export async function loadShopping(userId) {
  const key = `compras_${userId}`;
  if (await hasPendingFor(['shopping_lists'])) { const c = await kvGet(key); if (c !== undefined) return c; }
  try {
    const { data, error } = await supabase.from('shopping_lists').select('list').eq('user_id', userId).maybeSingle();
    if (error) throw error;
    const list = data?.list?.items ? data.list : null;
    await kvSet(key, list);
    return list;
  } catch {
    return (await kvGet(key)) ?? null;
  }
}

export async function saveShopping(userId, list) {
  await kvSet(`compras_${userId}`, list);
  await enqueue({ kind: 'upsert', table: 'shopping_lists', rows: [{ user_id: userId, list, updated_at: new Date().toISOString() }], onConflict: 'user_id', label: 'Lista de compras' });
}

// Texto para mandar por WhatsApp o donde sea.
export function shoppingText(list, rangeLabel) {
  const lines = [`Lista de compras (${rangeLabel})`];
  for (const [cat, label] of CATS) {
    const items = list.items.filter((i) => i.cat === cat && !i.checked);
    if (!items.length) continue;
    lines.push('', label.replace(/ \(.*\)$/, ''));
    for (const i of items) lines.push(`☐ ${i.name}${i.qty ? `: ${i.qty}` : ''}`);
  }
  return lines.join('\n');
}
