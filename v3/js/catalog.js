// Catálogo ilustrado de ejercicios (Everkinetic, CC BY-SA 4.0, colores adaptados).
// Las imágenes usan currentColor: toman el color del texto y se ven bien en claro y oscuro.

const BASE = new URL('../catalog/', import.meta.url).href;
let catalogPromise = null;
const svgCache = new Map();

export function loadCatalog() {
  if (!catalogPromise) {
    catalogPromise = fetch(`${BASE}catalog.json`).then((r) => {
      if (!r.ok) throw new Error('No se pudo cargar el catálogo');
      return r.json();
    }).then((list) => list.map(prepare))
      .catch((err) => { catalogPromise = null; throw err; });
  }
  return catalogPromise;
}

const STOP = new Set(['de', 'con', 'en', 'la', 'el', 'al', 'a', 'y', 'del', 'las', 'los', 'por', 'para', 'reps', 'rep', 'o', 'un', 'una', 'refuerzo', 'rodilla']);
const PREFIX = /^(superserie|super serie|biserie|triserie|circuito( core)?|core)\s*:\s*/i;

export function normalizeName(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(PREFIX, '').replace(/[^a-z0-9ñ ]+/g, ' ').trim();
}

function stem(t) {
  return t.length > 4 && t.endsWith('es') ? t.slice(0, -2) : t.length > 3 && t.endsWith('s') ? t.slice(0, -1) : t;
}

export function tokensOf(s) {
  return [...new Set(normalizeName(s).split(/\s+/).filter((t) => t && !STOP.has(t)).map(stem))];
}

export function prepare(e) {
  return { ...e, tokens: tokensOf(`${e.name} ${e.alias}`), nameTokens: tokensOf(e.name), aliasTokens: tokensOf(e.alias) };
}

// Variantes que cambian el ejercicio: si el catálogo las nombra y el usuario no, baja la coincidencia.
const MODS = new Set(['lateral', 'inclinado', 'inclinada', 'declinado', 'sentado', 'parado', 'acostado', 'frontal', 'invertido', 'inverso', 'supino', 'toalla', 'pelota', 'bosu', 'banda', 'smith', 'brazo', 'pierna', 'rodilla', 'variante']);
const CONFLICTS = [['abierto', 'cerrado'], ['abierto', 'supino'], ['inclinado', 'declinado'], ['inclinada', 'declinado'], ['sentado', 'parado'], ['sentado', 'acostado'], ['parado', 'acostado'], ['barra', 'mancuerna'], ['mancuerna', 'polea'], ['barra', 'polea'], ['hombro', 'tricep'], ['hombro', 'bicep'], ['hombro', 'pecho']];

// Busca la mejor coincidencia para un nombre escrito por el usuario. Devuelve null si no hay una confiable.
export function bestMatch(catalog, name) {
  const q = tokensOf(name);
  if (!q.length) return null;
  let best = null;
  let bestScore = 0;
  for (const raw of catalog) {
    const e = raw.tokens ? raw : prepare(raw);
    const hit = q.filter((t) => e.tokens.includes(t)).length;
    if (!hit) continue;
    const aliasHit = q.filter((t) => e.aliasTokens.includes(t)).length;
    const extraMods = e.nameTokens.filter((t) => MODS.has(t) && !q.includes(t) && !e.aliasTokens.includes(t)).length;
    const conflicts = CONFLICTS.filter(([a, b]) => (q.includes(a) && e.tokens.includes(b) && !q.includes(b)) || (q.includes(b) && e.tokens.includes(a) && !q.includes(a))).length;
    const score = hit / q.length + 0.15 * (hit / e.tokens.length) + (aliasHit >= Math.min(2, q.length) ? 0.2 : 0) - 0.45 * extraMods - 0.5 * conflicts;
    if (score > bestScore) { bestScore = score; best = e; }
  }
  return bestScore >= 0.66 ? best : null;
}

// Búsqueda para el selector: ordena por coincidencia con lo escrito.
export function search(catalog, text, limit = 30) {
  const q = tokensOf(text);
  if (!q.length) return catalog.slice(0, limit);
  return catalog
    .map((e) => {
      const hay = `${normalizeName(e.name)} ${normalizeName(e.alias)} ${normalizeName(e.equipment.join(' '))} ${normalizeName(e.muscles.join(' '))}`;
      const hit = q.filter((t) => hay.includes(t)).length;
      return { e, s: hit / q.length + (normalizeName(e.name).startsWith(q[0]) ? 0.2 : 0) };
    })
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s)
    .slice(0, limit)
    .map((x) => x.e);
}

export const byId = (catalog, id) => catalog.find((e) => e.id === id) || null;

// Para un ejercicio de la rutina: primero el que eligió el usuario, si no, el que mejor coincide.
export async function findFor(ex) {
  const catalog = await loadCatalog();
  if (ex.catalogId === 'ninguno') return null;
  return (ex.catalogId && byId(catalog, ex.catalogId)) || bestMatch(catalog, ex.name);
}

// SVG en línea para poder pintarlo con el color del tema.
export async function svgMarkup(file) {
  if (!svgCache.has(file)) {
    svgCache.set(file, fetch(`${BASE}img/${file}`).then((r) => (r.ok ? r.text() : '')).catch(() => ''));
  }
  const text = await svgCache.get(file);
  return text.startsWith('<svg') ? text.replace('<svg', '<svg aria-hidden="true" focusable="false"') : '';
}
