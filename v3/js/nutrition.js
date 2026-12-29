// Calorías y proteínas aproximadas de cada ingrediente, a partir de valores de referencia por 100 g.
// Cada persona puede corregir las calorías de una comida en Editar plan, si las sabe con más precisión.
// Campos: k = palabras que la identifican; kcal y p (proteína, g) cada 100 g;
// raw = valores en crudo o seco, si el nombre dice "crudo", "seco" o "secas"; u = gramos por unidad; lata = gramos escurridos por lata.
const FOODS = [
  { k: ['avena'], kcal: 380, p: 13 },
  { k: ['leche descremada'], kcal: 35, p: 3.4 },
  { k: ['leche'], kcal: 61, p: 3.2 },
  { k: ['yogur proteico'], kcal: 62, p: 10 },
  { k: ['yogur'], kcal: 60, p: 3.5 },
  { k: ['banana'], kcal: 89, p: 1.1, u: 120 },
  { k: ['pasta de mani', 'mantequilla de mani'], kcal: 590, p: 25 },
  { k: ['pan de hamburguesa', 'panes de hamburguesa'], kcal: 250, p: 9, u: 90 },
  { k: ['pan', 'tostadas', 'pan lactal'], kcal: 250, p: 9, u: 27 },
  { k: ['huevo'], kcal: 143, p: 12.6, u: 50 },
  { k: ['clara'], kcal: 52, p: 11, u: 33 },
  { k: ['queso rallado'], kcal: 390, p: 32 },
  { k: ['queso untable'], kcal: 160, p: 10 },
  { k: ['queso'], kcal: 230, p: 19 },
  { k: ['ricota'], kcal: 120, p: 12 },
  { k: ['palta'], kcal: 160, p: 2, u: 150 },
  { k: ['almendra'], kcal: 580, p: 21 },
  { k: ['nuez', 'nueces'], kcal: 650, p: 15 },
  { k: ['pollo cocido'], kcal: 165, p: 31 },
  { k: ['pechuga', 'pollo'], kcal: 120, p: 22.5 },
  { k: ['carne picada'], kcal: 140, p: 21 },
  { k: ['solomillo', 'cerdo', 'bondiola'], kcal: 125, p: 21 },
  { k: ['carne', 'nalga', 'cuadril', 'peceto', 'lomo', 'bife'], kcal: 130, p: 22 },
  { k: ['merluza'], kcal: 75, p: 17 },
  { k: ['salmon'], kcal: 208, p: 20 },
  { k: ['trucha'], kcal: 140, p: 20 },
  { k: ['atun'], kcal: 110, p: 25, lata: 120 },
  { k: ['pescado'], kcal: 100, p: 19 },
  { k: ['tomate triturado', 'salsa de tomate', 'pure de tomate'], kcal: 35, p: 1.5 },
  { k: ['tomate'], kcal: 18, p: 0.9, u: 120 },
  { k: ['naranja'], kcal: 47, p: 0.9, u: 150 },
  { k: ['manzana'], kcal: 52, p: 0.3, u: 150 },
  { k: ['frutilla'], kcal: 32, p: 0.7 },
  { k: ['fruta', 'durazno', 'ciruela', 'pera', 'kiwi', 'mandarina'], kcal: 55, p: 0.7, u: 150 },
  { k: ['miel'], kcal: 304, p: 0.3 },
  { k: ['mermelada'], kcal: 250, p: 0.4 },
  { k: ['dulce de membrillo', 'membrillo', 'dulce de batata'], kcal: 260, p: 0.3 },
  { k: ['dulce de leche'], kcal: 315, p: 7 },
  { k: ['azucar'], kcal: 400, p: 0 },
  { k: ['arroz'], kcal: 130, p: 2.7, raw: { kcal: 360, p: 7 } },
  { k: ['fideos', 'pasta', 'tallarines', 'spaghetti', 'mostachol'], kcal: 150, p: 5.5, raw: { kcal: 350, p: 13 } },
  { k: ['lenteja'], kcal: 116, p: 9, raw: { kcal: 352, p: 25 }, lata: 240 },
  { k: ['garbanzo'], kcal: 120, p: 7, raw: { kcal: 364, p: 19 }, lata: 240 },
  { k: ['poroto'], kcal: 125, p: 8, raw: { kcal: 340, p: 22 }, lata: 240 },
  { k: ['quinoa'], kcal: 120, p: 4.4, raw: { kcal: 368, p: 14 } },
  { k: ['papa'], kcal: 77, p: 2, u: 150 },
  { k: ['batata'], kcal: 86, p: 1.6, u: 200 },
  { k: ['choclo'], kcal: 96, p: 3.4 },
  { k: ['zanahoria'], kcal: 41, p: 0.9, u: 80 },
  { k: ['cebolla'], kcal: 40, p: 1.1, u: 120 },
  { k: ['verdura', 'vegetal', 'zapallito', 'zapallo', 'morron', 'brocoli', 'espinaca', 'acelga'], kcal: 30, p: 1.5 },
  { k: ['ensalada', 'lechuga', 'rucula', 'hojas verdes'], kcal: 15, p: 1.2 },
  { k: ['tortilla'], kcal: 300, p: 9, u: 40 },
  { k: ['tapa de tarta', 'tapas de tarta', 'masa'], kcal: 320, p: 7, u: 200 },
  { k: ['aceite'], kcal: 884, p: 0 },
  { k: ['manteca'], kcal: 717, p: 0.9 },
  { k: ['chocolate'], kcal: 540, p: 6 },
  { k: ['proteina en polvo', 'whey'], kcal: 390, p: 78 },
  { k: ['sal', 'pimienta', 'pimenton', 'oregano', 'ajo', 'perejil', 'especias', 'limon', 'infusion', 'cafe', 'mate', 'agua', 'edulcorante'], kcal: 0, p: 0 },
];

export const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();

// El alimento que mejor coincide con el nombre del ingrediente (la palabra más larga que aparece gana).
export function findFood(item) {
  const name = ` ${norm(item).replace(/[(),.]/g, ' ')} `;
  let best = null;
  let bestLen = 0;
  for (const f of FOODS) {
    for (const key of f.k) {
      const re = new RegExp(`\\b${key}(s|es)?\\b`);
      if (re.test(name) && key.length > bestLen) { best = f; bestLen = key.length; }
    }
  }
  return best;
}

// Gramos de un ingrediente, o null si no se puede saber (sin cantidad, o una unidad sin peso conocido).
const UNIT_G = { g: 1, gr: 1, grs: 1, kg: 1000, ml: 1, cc: 1, l: 1000, lt: 1000, litro: 1000, litros: 1000, cda: 15, cdas: 15, cucharada: 15, cucharadas: 15, cdita: 5, cditas: 5, cucharadita: 5, cucharaditas: 5, taza: 200, tazas: 200, rebanada: 27, rebanadas: 27, feta: 20, fetas: 20 };
export function gramsOf(ing, food = findFood(ing.item)) {
  if (ing.qty == null || Number.isNaN(ing.qty)) return null;
  const unit = norm(ing.unit);
  if (UNIT_G[unit]) return ing.qty * UNIT_G[unit];
  if (/^latas?$/.test(unit)) return ing.qty * (food?.lata || 200);
  if (!unit || /^(u|unidad|unidades)$/.test(unit)) return food?.u ? ing.qty * food.u : null;
  return null;
}

// Calorías y proteína de un ingrediente. Devuelve null si no se puede calcular.
export function ingredientNutrition(ing) {
  const food = findFood(ing.item);
  if (!food) return null;
  const g = gramsOf(ing, food);
  if (g == null) return food.kcal === 0 ? { kcal: 0, p: 0 } : null;
  const v = food.raw && /\b(crud|seco|seca)/.test(norm(ing.item)) ? food.raw : food;
  return { kcal: (v.kcal * g) / 100, p: (v.p * g) / 100 };
}

// Por porción de una comida. Si la persona cargó sus calorías, se usan esas.
// missing: ingredientes que no suman (sin cantidad o sin dato).
export function dishNutrition(dish) {
  if (!dish) return null;
  const portions = Math.max(1, dish.portions || 1);
  let kcal = 0; let p = 0; const missing = [];
  for (const ing of dish.ingredients || []) {
    const n = ingredientNutrition(ing);
    if (!n) { missing.push(ing.item); continue; }
    kcal += n.kcal; p += n.p;
  }
  const est = { kcal: Math.round(kcal / portions), protein: Math.round(p / portions), missing };
  if (dish.kcal != null && dish.kcal !== '') return { ...est, kcal: Math.round(Number(dish.kcal)), protein: dish.protein != null && dish.protein !== '' ? Math.round(Number(dish.protein)) : est.protein, manual: true, estimate: est.kcal };
  return est;
}

export const fmtKcal = (n) => `${Math.round(n).toLocaleString('es-AR')} kcal`;
