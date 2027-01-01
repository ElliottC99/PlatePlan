/**
 * src/services/UnitConversionService.js
 * The one unit converter. Recipe import, the shopping list, nutrition, the recipe
 * detail view and the recipe editor all turn measurements into 'g', 'ml' or 'qty' here.
 * scripts/test_unit_conversion.js pins every rule; change the fixture with the rule.
 */

// Whole words (or their plurals) that make an ingredient a liquid, kept in ml.
const LIQUID_WORDS = [
  'water', 'milk', 'coconut milk', 'buttermilk', 'oatmilk', 'soymilk', 'oil', 'broth', 'stock',
  'soy', 'tamari', 'vinegar', 'juice', 'cream', 'maple', 'syrup', 'honey', 'wine', 'beer', 'sherry',
  'sauce', 'dressing', 'yoghurt', 'yogurt', 'passata', 'mustard', 'ketchup', 'mayo', 'mayonnaise'
];
const LIQUID_PATTERN = new RegExp(`\\b(?:${LIQUID_WORDS.join('|')})(?:s|es)?\\b`);
const NOT_LIQUID_PATTERN = /\b(?:paste|pastes|puree|purees|purée|purées)\b/;

const DENSITY_TABLE = {
  // g/ml density ratios
  flour: 0.5,        // 1 cup ~ 120g
  sugar: 0.85,       // 1 cup ~ 200g
  rice: 0.8,         // 1 cup ~ 190g
  oats: 0.4,         // 1 cup ~ 90g
  nuts: 0.6,         // 1 cup ~ 140g
  seeds: 0.6,        // 1 cup ~ 140g
  lentils: 0.85,     // 1 cup ~ 200g
  beans: 0.8,        // 1 cup ~ 180g
  butter: 0.9,       // 1 tbsp ~ 14g
  powder: 0.5,       // generic powder/spice
  lime: 1.0,         // juice / produce volume
  lemon: 1.0,        // juice / produce volume
  coconut: 0.95      // creamed coconut / milk
};
const DEFAULT_DENSITY = 0.7;

const GRAMS_PER_UNIT = {
  g: 1, gram: 1, grams: 1,
  kg: 1000, kilogram: 1000, kilograms: 1000, kilo: 1000, kilos: 1000,
  oz: 28.35, ounce: 28.35, ounces: 28.35,
  lb: 453.6, lbs: 453.6, pound: 453.6, pounds: 453.6
};

const ML_PER_UNIT = {
  ml: 1, millilitre: 1, millilitres: 1, milliliter: 1, milliliters: 1,
  l: 1000, litre: 1000, litres: 1000, liter: 1000, liters: 1000,
  tsp: 5, teaspoon: 5, teaspoons: 5,
  tbsp: 15, tablespoon: 15, tablespoons: 15,
  glug: 15, glugs: 15, slug: 15, slugs: 15,
  squeeze: 5, squeezes: 5,
  cup: 240, cups: 240,
  'fl oz': 29.57, 'fl. oz': 29.57, 'fl. oz.': 29.57, 'fluid oz': 29.57, floz: 29.57
};

const METRIC_VOLUME_UNITS = new Set([
  'ml', 'millilitre', 'millilitres', 'milliliter', 'milliliters',
  'l', 'litre', 'litres', 'liter', 'liters'
]);

// Estimated weights for loose measures, per unit.
const ESTIMATED_GRAMS_PER_UNIT = {
  pinch: 0.5, pinches: 0.5, dash: 0.5, dashes: 0.5,
  drizzle: 5, drizzles: 5, splash: 5, splashes: 5,
  dollop: 30, dollops: 30,
  knob: 15, knobs: 15,
  sprig: 2, sprigs: 2,
  leaf: 1, leaves: 1,
  'small handful': 10, 'small handfuls': 10,
  handful: 20, handfuls: 20,
  'large handful': 30, 'large handfuls': 30,
  'generous handful': 30, 'generous handfuls': 30,
  'big handful': 30, 'big handfuls': 30,
  bunch: 20, bunches: 20,
  'small bunch': 15, 'small bunches': 15,
  'large bunch': 30, 'large bunches': 30,
  'generous bunch': 30, 'generous bunches': 30,
  'big bunch': 30, 'big bunches': 30
};

// Count units with a fixed weight each, used by toGrams even when the item has its own weight.
const COUNT_UNIT_GRAMS = {
  clove: 6, cloves: 6,
  head: 65, heads: 65, bulb: 65, bulbs: 65,
  tin: 400, tins: 400, can: 400, cans: 400,
  slice: 30, slices: 30,
  piece: 100, pieces: 100,
  stalk: 50, stalks: 50,
  cube: 10, cubes: 10,
  pod: 5, pods: 5
};

const COUNT_UNITS = new Set([
  ...Object.keys(COUNT_UNIT_GRAMS),
  'block', 'blocks', 'pack', 'packs', 'packet', 'packets', 'package', 'packages',
  'pot', 'pots', 'jar', 'jars', 'bottle', 'bottles', 'item', 'items', 'count', 'qty', ''
]);

// Typical weight of one whole item, matched by name, when nothing better is known.
const COMMON_DISCRETE_WEIGHTS = {
  lime: 60, lemon: 90, cucumber: 350, onion: 150, shallot: 35,
  garlic: 6, clove: 6, bulb: 65, head: 65, carrot: 100, potato: 180,
  avocado: 170, egg: 60, tomato: 100, pepper: 160, chilli: 15,
  apple: 150, banana: 120, mushroom: 30, stock: 10, cube: 10
};
const DEFAULT_ITEM_GRAMS = 100;

const round1 = n => Math.round(n * 10) / 10;

const DISCRETE_COUNTABLE_OVERRIDE = /\b(?:stock\s*cubes?|cubes?|sheets?|nests?|wraps?|tortillas?|buns?|rolls?|bagels?|pittas?|naans?|biscuits?|crackers?|eggs?|bay\s+leaves?|bay\s+leaf|curry\s+leaves?|curry\s+leaf|lime\s+leaves?|lime\s+leaf|vine\s+leaves?|vine\s+leaf|cloves?|bulbs?|heads?|sprigs?|stalks?|sticks?|slices?|fillets?|breasts?|thighs?|drumsticks?|wings?|sausages?|bangers?|burgers?|patties|patty|meatballs?|falafels?|dumplings?|gyozas?|bao)\b/i;

const BULK_AMORPHOUS_PATTERN = /\b(?:yoghurt|yogurt|cream|creme\s+fraiche|crème\s+fraîche|mascarpone|ricotta|cottage\s+cheese|quark|butter|margarine|ghee|lard|flour|sugar|rice|pasta|spaghetti|penne|fusilli|macaroni|rigatoni|tagliatelle|linguine|orzo|noodles?|couscous|quinoa|bulgur|polenta|oats|porridge|granola|muesli|lentils?|beans?|chickpeas?|peas|sweetcorn|spinach|watercress|rocket|arugula|kale|salad\s+leaves|paste|pastes|puree|purees|purée|purées|pesto|chutney|jam|marmalade|peanut\s+butter|almond\s+butter|tahini|hummus|houmous|miso|harissa|gochujang|sambal|sriracha|hoisin|teriyaki|curry\s+powder|spices?|seasoning|paprika|cumin|turmeric|cinnamon|nutmeg|oregano|chopped\s+tomatoes|tinned\s+tomatoes|canned\s+tomatoes|plum\s+tomatoes|crushed\s+tomatoes|mince|grated|breadcrumbs|panko|cornflour|cornstarch|baking\s+powder|bicarbonate|yeast|cocoa|desiccated\s+coconut|chia\s+seeds|flaxseeds|linseeds|sesame\s+seeds|sunflower\s+seeds|pumpkin\s+seeds|pine\s+nuts)\b/i;

export function isLiquidIngredient(name) {
  const lower = String(name || '').toLowerCase();
  if (NOT_LIQUID_PATTERN.test(lower)) return false;
  return LIQUID_PATTERN.test(lower);
}

/**
 * Returns true if the ingredient is an amorphous, liquid, or bulk good that
 * does not make sense as a bare discrete count ('qty') without a weight/volume.
 */
export function isNonDiscreteBulkIngredient(name, category = '') {
  const lower = String(name || '').toLowerCase().trim();
  if (!lower) return false;
  if (DISCRETE_COUNTABLE_OVERRIDE.test(lower)) return false;
  if (isLiquidIngredient(lower)) return true;
  if (BULK_AMORPHOUS_PATTERN.test(lower)) return true;
  const catLower = String(category || '').toLowerCase();
  if (catLower.includes('oil') || catLower.includes('sauce') || catLower.includes('condiment')) {
    return true;
  }
  return false;
}

export function findDensity(name) {
  const lower = String(name || '').toLowerCase();
  for (const [key, density] of Object.entries(DENSITY_TABLE)) {
    if (lower.includes(key)) return density;
  }
  return null;
}

export function getIngredientDensity(name) {
  return findDensity(name) ?? DEFAULT_DENSITY;
}

function normaliseUnitName(unit) {
  return String(unit || '').toLowerCase().trim().replace(/\s+/g, ' ');
}

/**
 * Converts any raw parsed quantity and unit strictly into 'g', 'ml', or 'qty'.
 * isEstimated marks weights guessed from a volume or a loose measure;
 * isFallbackWeight marks volume weights that used the default density.
 */
export function convertToStrictUnit(qty, unit, ingredientName) {
  const q = Number(qty) || 1;
  const u = normaliseUnitName(unit);
  const result = (value, outUnit, isEstimated = false, isFallbackWeight = false) =>
    ({ qty: value, unit: outUnit, isEstimated, isFallbackWeight });

  if (COUNT_UNITS.has(u)) return result(q, 'qty');
  if (GRAMS_PER_UNIT[u]) return result(round1(q * GRAMS_PER_UNIT[u]), 'g');
  if (ESTIMATED_GRAMS_PER_UNIT[u]) return result(round1(q * ESTIMATED_GRAMS_PER_UNIT[u]), 'g', true);

  if (ML_PER_UNIT[u]) {
    const ml = q * ML_PER_UNIT[u];
    // An exact ml or litre amount stays in ml; only spoons, cups and fl oz of dry goods are weighed.
    if (METRIC_VOLUME_UNITS.has(u) || isLiquidIngredient(ingredientName)) return result(round1(ml), 'ml');
    const density = findDensity(ingredientName);
    return result(round1(ml * (density ?? DEFAULT_DENSITY)), 'g', true, density === null);
  }

  return result(q, 'qty');
}

/**
 * Converts a quantity to grams for nutrition and display.
 * Fixed-weight count units (clove, tin, head...) use their own weight; ml and litres count 1:1
 * as grams; spoons and cups go through convertToStrictUnit; any other count uses itemWeight,
 * then a weight matched by name, then 100 g.
 */
export function toGrams(qty, unit, ingredientName = '', itemWeight = 0) {
  const u = normaliseUnitName(unit);
  if (COUNT_UNIT_GRAMS[u]) return round1((Number(qty) || 1) * COUNT_UNIT_GRAMS[u]);
  if (METRIC_VOLUME_UNITS.has(u)) return round1((Number(qty) || 1) * ML_PER_UNIT[u]);

  const strict = convertToStrictUnit(qty, unit, ingredientName);
  if (strict.unit !== 'qty') return strict.qty;

  const weight = Number(itemWeight) > 0 ? Number(itemWeight) : inferIngredientWeightByName(ingredientName);
  return round1(strict.qty * weight);
}

function inferIngredientWeightByName(name) {
  const text = String(name || '').toLowerCase().trim();
  // Seasonings & spices without explicit unit (pinch / light seasoning)
  if (text.includes('salt') || text.includes('black pepper') || text.includes('white pepper') || text.includes('cayenne') || text.includes('peppercorn')) {
    return 0.5;
  }
  // Unmeasured cooking oils / fats (e.g. "vegetable oil, for frying", "olive oil, for cooking") -> 1 tbsp (15g)
  if (text.includes('oil') && (text.includes('frying') || text.includes('cooking') || text.includes('drizzle') || !text.includes('pack'))) {
    return 15;
  }
  // Discrete herbs, leaves, or sprigs in name
  if (text.includes('sprig')) return 2;
  if (text.includes('leaf') || text.includes('leaves')) return 1;
  if (text.includes('sesame') || text.includes('sprinkle')) return 2;
  // Spring onions / scallions (prioritize before whole onion collision)
  if (text.includes('spring onion') || text.includes('scallion')) return 15;
  // Olives (prioritize before oil or default 100g)
  if (text.includes('olive') && !text.includes('oil')) return 3.5;
  // Wraps / tortillas
  if (text.includes('tortilla') || text.includes('wrap')) return 30;
  // Sausages
  if (text.includes('sausage') || text.includes('banger')) return 55;

  for (const [kw, g] of Object.entries(COMMON_DISCRETE_WEIGHTS)) {
    if (kw === 'onion' && (text.includes('spring onion') || text.includes('scallion'))) continue;
    if (kw === 'pepper' && (text.includes('black pepper') || text.includes('white pepper') || text.includes('cayenne') || text.includes('peppercorn'))) {
      continue;
    }
    if (text.includes(kw)) return g;
  }
  return DEFAULT_ITEM_GRAMS;
}

const ALREADY_WEIGHT_OR_VOLUME_UNITS = new Set([
  'g', 'gram', 'grams', 'kg', 'kilogram', 'kilograms', 'oz', 'lb', 'lbs',
  'ml', 'millilitre', 'millilitres', 'milliliter', 'milliliters', 'l', 'litre', 'litres', 'liter', 'liters', 'fl oz'
]);

/**
 * Resolves the single-item weight (in grams/ml) of a pantry product from
 * explicit itemWeight/item_weight, drainedWeight, or packSize / itemCount.
 */
export function resolveProductItemWeight(product) {
  if (!product || typeof product !== 'object') return 0;
  const direct = Number(product.itemWeight ?? product.item_weight ?? 0);
  if (Number.isFinite(direct) && direct > 0) return direct;
  const drained = Number(product.drainedWeight ?? product.drained_weight ?? 0);
  const count = Number(product.itemCount ?? product.item_count ?? product.packCount ?? product.itemsPerPack ?? 0);
  if (Number.isFinite(drained) && drained > 0) {
    return count > 1 ? Math.round((drained / count) * 10) / 10 : drained;
  }
  const packSize = Number(product.packSize ?? product.pack_size ?? 0);
  const packUnit = String(product.packUnit ?? product.pack_unit ?? '').toLowerCase();
  if (Number.isFinite(packSize) && packSize > 0 && count > 0 && (packUnit === 'g' || packUnit === 'ml' || packUnit === 'kg' || packUnit === 'l')) {
    const totalG = (packUnit === 'kg' || packUnit === 'l') ? packSize * 1000 : packSize;
    return Math.round((totalG / count) * 10) / 10;
  }
  return 0;
}

/**
 * Converts a count/discrete recipe line quantity (e.g. `2 qty tomatoes`) into its
 * weight (`g`) or volume (`ml`) equivalent using the original product's itemWeight
 * (or standard produce weight fallback) when swapping products in a meal plan.
 * Lines already in weight/volume (`g`, `kg`, `ml`, `l`, etc.) are returned unchanged.
 */
export function resolveSwapWeightOrVolume({
  qty,
  unit = '',
  ingredientName = '',
  originalProduct = null,
  sourceItemWeightG = 0,
  targetProduct = null
} = {}) {
  const numQty = Number(qty) || 0;
  const rawUnit = String(unit || '').trim();
  const normUnit = normaliseUnitName(rawUnit);

  if (numQty <= 0) {
    return { qty: numQty, unit: rawUnit || 'g', converted: false };
  }
  if (ALREADY_WEIGHT_OR_VOLUME_UNITS.has(normUnit)) {
    return { qty: numQty, unit: rawUnit, converted: false };
  }

  const origWeight = Number(sourceItemWeightG) > 0
    ? Number(sourceItemWeightG)
    : resolveProductItemWeight(originalProduct);
  const gramsOrMl = toGrams(numQty, rawUnit || 'qty', ingredientName, origWeight);
  if (!(gramsOrMl > 0)) {
    return { qty: numQty, unit: rawUnit || 'qty', converted: false };
  }

  const tgtPackUnit = String(targetProduct?.packUnit || targetProduct?.pack_unit || '').toLowerCase();
  const origPackUnit = String(originalProduct?.packUnit || originalProduct?.pack_unit || '').toLowerCase();
  const isLiquid = tgtPackUnit === 'ml' || tgtPackUnit === 'l'
    || origPackUnit === 'ml' || origPackUnit === 'l'
    || isLiquidIngredient(ingredientName);

  return {
    qty: Math.round(gramsOrMl),
    unit: isLiquid ? 'ml' : 'g',
    converted: true
  };
}

if (typeof window !== 'undefined') {
  window.UnitConversionService = {
    convertToStrictUnit,
    toGrams,
    resolveSwapWeightOrVolume,
    isLiquidIngredient,
    isNonDiscreteBulkIngredient,
    getIngredientDensity
  };
}
