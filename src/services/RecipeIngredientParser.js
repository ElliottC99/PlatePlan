/**
 * src/services/RecipeIngredientParser.js (v3.32.9)
 * Core ingredient string parsing, units, quantities, fractions, and taxonomy matching.
 */

import { getState } from '../store/store.js';
import { convertToStrictUnit, isNonDiscreteBulkIngredient } from './UnitConversionService.js';
import { toTitleCase } from '../utils/stringUtils.js';

export { toTitleCase };

function parseFractionOrNumber(val) {
  const s = String(val || '').trim();
  const m = s.match(/^(\d+)\s+(\d+)\/(\d+)$/);
  if (m) return parseFloat(m[1]) + (parseFloat(m[3]) > 0 ? parseFloat(m[2]) / parseFloat(m[3]) : 0);
  const f = s.match(/^(\d+)\/(\d+)$/);
  if (f) return parseFloat(f[2]) > 0 ? parseFloat(f[1]) / parseFloat(f[2]) : 0;
  return parseFloat(s) || 0;
}

function extractServingQualifier(rawName) {
  const text = String(rawName || '').trim();
  const serveMatch = text.match(/(?:,\s*|\s*\()(?:\b(?:to\s+serve|for\s+serving|to\s+garnish|for\s+garnish|to\s+finish|for\s+finishing)\b)\)?$/i);
  if (serveMatch) {
    const cleaned = text.replace(/(?:,\s*|\s*\()(?:\b(?:to\s+serve|for\s+serving|to\s+garnish|for\s+garnish|to\s+finish|for\s+finishing)\b)\)?$/i, '').trim();
    return { name: cleaned, notes: 'to serve', isToServe: true };
  }
  return { name: text, notes: '', isToServe: false };
}

export const UNICODE_FRACTIONS = {
  '½': '1/2', '⅓': '1/3', '⅔': '2/3', '¼': '1/4', '¾': '3/4', '⅕': '1/5',
  '⅖': '2/5', '⅗': '3/5', '⅘': '4/5', '⅙': '1/6', '⅚': '5/6', '⅛': '1/8',
  '⅜': '3/8', '⅝': '5/8', '⅞': '7/8'
};

export const UNIT_MAP = {
  g: 'g', gram: 'g', grams: 'g', kg: 'kg', kilogram: 'kg', kilograms: 'kg', kilo: 'kg', kilos: 'kg',
  ml: 'ml', milliliter: 'ml', milliliters: 'ml', millilitre: 'ml', millilitres: 'ml', mls: 'ml',
  l: 'l', liter: 'l', liters: 'l', litre: 'l', litres: 'l',
  tbsp: 'tbsp', tablespoon: 'tbsp', tablespoons: 'tbsp', tbl: 'tbsp', tbs: 'tbsp', tb: 'tbsp',
  tsp: 'tsp', teaspoon: 'tsp', teaspoons: 'tsp', t: 'tsp',
  cup: 'cup', cups: 'cup', clove: 'clove', cloves: 'clove', can: 'can', cans: 'can', tin: 'can', tins: 'can',
  pinch: 'pinch', pinches: 'pinch', block: 'block', blocks: 'block', slice: 'slice', slices: 'slice',
  handful: 'handful', handfuls: 'handful',
  'small handful': 'small handful', 'small handfuls': 'small handful',
  'large handful': 'large handful', 'large handfuls': 'large handful',
  'generous handful': 'generous handful', 'generous handfuls': 'generous handful',
  'big handful': 'big handful', 'big handfuls': 'big handful',
  bunch: 'bunch', bunches: 'bunch',
  'small bunch': 'small bunch', 'small bunches': 'small bunch',
  'large bunch': 'large bunch', 'large bunches': 'large bunch',
  pack: 'pack', packet: 'pack', packets: 'pack', package: 'pack', packages: 'pack', pkg: 'pack',
  pot: 'pot', pots: 'pot', tub: 'pot', tubs: 'pot', pouch: 'pack', pouches: 'pack', sachet: 'pack', sachets: 'pack',
  carton: 'pack', cartons: 'pack', jar: 'jar', jars: 'jar', bottle: 'bottle', bottles: 'bottle', bag: 'pack', bags: 'pack', box: 'pack', boxes: 'pack',
  head: 'head', heads: 'head', stalk: 'stalk', stalks: 'stalk', stick: 'stalk', sticks: 'stalk',
  sprig: 'sprig', sprigs: 'sprig', leaf: 'leaf', leaves: 'leaf', dash: 'dash', dashes: 'dash',
  drizzle: 'drizzle', drizzles: 'drizzle', splash: 'splash', splashes: 'splash',
  glug: 'glug', glugs: 'glug', slug: 'slug', slugs: 'slug',
  dollop: 'dollop', dollops: 'dollop', squeeze: 'squeeze', squeezes: 'squeeze',
  knob: 'knob', knobs: 'knob',
  drop: 'dash', drops: 'dash', oz: 'oz', ounce: 'oz', ounces: 'oz', lb: 'lb', lbs: 'lb', pound: 'lb', pounds: 'lb'
};

/**
 * Normalizes unicode fractions and parses numeric quantity floats.
 */
export function parseQuantity(rawText) {
  let text = String(rawText || '').trim();
  if (!text) return { qty: 1, remainder: '' };

  // Strip leading bullets, asterisks, dashes, pluses, tildes, unicode bullets, and emojis
  text = text.replace(/^[\s*\-–—~•●◦▪▫▫️▪️+\p{Extended_Pictographic}\uFE0F\u200D]+\s*/u, '');
  if (!text) return { qty: 1, remainder: '' };

  text = text.replace(/(\d+)\s*([½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞])/g, '$1 $2');
  Object.keys(UNICODE_FRACTIONS).forEach(uf => {
    if (text.includes(uf)) {
      text = text.replace(new RegExp(uf, 'g'), UNICODE_FRACTIONS[uf]);
    }
  });

  // 1. Multiplier pattern with fraction: e.g. "2 x 1/2 wraps"
  const multFracMatch = text.match(/^(\d+(?:\.\d+)?)\s*[xX×]\s*(\d+)\/(\d+)\s*(.*)/);
  if (multFracMatch) {
    const m1 = parseFloat(multFracMatch[1]);
    const num = parseFloat(multFracMatch[2]);
    const den = parseFloat(multFracMatch[3]);
    const totalQty = den > 0 ? m1 * (num / den) : m1;
    return { qty: totalQty, remainder: multFracMatch[4].trim() };
  }

  // 2. Multiplier pattern with range e.g. "1 x 160-200g" or "2 x 150-200ml"
  const multRangeMatch = text.match(/^(\d+(?:\.\d+)?)\s*[xX×]\s*(\d+(?:\.\d+)?)\s*(?:-|–|to)\s*(\d+(?:\.\d+)?)\s*([a-zA-Z]+)(.*)/i);
  if (multRangeMatch) {
    const m1 = parseFloat(multRangeMatch[1]);
    const r1 = parseFloat(multRangeMatch[2]);
    const r2 = parseFloat(multRangeMatch[3]);
    const avg = (r1 + r2) / 2;
    const unitStr = multRangeMatch[4];
    return { qty: m1 * avg, remainder: `${unitStr}${multRangeMatch[5]}`.trim() };
  }

  // 3. Multiplier pattern with unit e.g. "2 x 400g" or "2 x 150ml"
  const multMatch = text.match(/^(\d+(?:\.\d+)?)\s*[xX×]\s*(\d+(?:\.\d+)?)\s*([a-zA-Z]+)(.*)/);
  if (multMatch) {
    const m1 = parseFloat(multMatch[1]);
    const m2 = parseFloat(multMatch[2]);
    const unitStr = multMatch[3];
    const totalQty = m1 * m2;
    return { qty: totalQty, remainder: `${unitStr}${multMatch[4]}`.trim() };
  }

  // 4. Multiplier with number only e.g. "2 x 2 wraps"
  const multNumOnlyMatch = text.match(/^(\d+(?:\.\d+)?)\s*[xX×]\s*(\d+(?:\.\d+)?)\s+([a-zA-Z].*)/);
  if (multNumOnlyMatch) {
    const m1 = parseFloat(multNumOnlyMatch[1]);
    const m2 = parseFloat(multNumOnlyMatch[2]);
    return { qty: m1 * m2, remainder: multNumOnlyMatch[3].trim() };
  }

  // 5. Multiplier count only e.g. "4 x chicken breasts" or "1x lime"
  const countMultMatch = text.match(/^(\d+(?:\.\d+)?)\s*[xX×]\s*(.*)/);
  if (countMultMatch && countMultMatch[2] && !/^\d/.test(countMultMatch[2])) {
    return { qty: parseFloat(countMultMatch[1]), remainder: countMultMatch[2].trim() };
  }

  // Range with fractions, mixed numbers, or decimals e.g. "1/4 - 1/2", "1/4–1/2", "3-4", "1 1/2 to 2"
  const rangeMatch = text.match(/^((?:\d+\s+)?\d+\/\d+|\d+(?:\.\d+)?)\s*(?:-|–|—|to)\s*((?:\d+\s+)?\d+\/\d+|\d+(?:\.\d+)?)\s*(.*)/i);
  if (rangeMatch) {
    const q1 = parseFractionOrNumber(rangeMatch[1]);
    const q2 = parseFractionOrNumber(rangeMatch[2]);
    const avg = (q1 + q2) / 2;
    return { qty: avg, remainder: rangeMatch[3].trim() };
  }

  // Mixed fraction e.g. "1 1/2"
  const mixedMatch = text.match(/^(\d+)\s+(\d+)\/(\d+)(.*)/);
  if (mixedMatch) {
    const whole = parseFloat(mixedMatch[1]);
    const num = parseFloat(mixedMatch[2]);
    const den = parseFloat(mixedMatch[3]);
    const qty = whole + (den > 0 ? num / den : 0);
    return { qty, remainder: mixedMatch[4].trim() };
  }

  // Simple fraction e.g. "1/2"
  const fracMatch = text.match(/^(\d+)\/(\d+)(.*)/);
  if (fracMatch) {
    const num = parseFloat(fracMatch[1]);
    const den = parseFloat(fracMatch[2]);
    const qty = den > 0 ? num / den : 1;
    return { qty, remainder: fracMatch[3].trim() };
  }

  // Decimal or integer e.g. "200"
  const numMatch = text.match(/^(\d+(?:\.\d+)?)(.*)/);
  if (numMatch) {
    return { qty: parseFloat(numMatch[1]), remainder: numMatch[2].trim() };
  }

  // Word quantities e.g. "one", "half"
  const wordMatch = text.match(/^(a|an|one|two|three|four|five|half)\b(.*)/i);
  if (wordMatch) {
    const w = wordMatch[1].toLowerCase();
    let qty = 1;
    if (w === 'two') qty = 2;
    else if (w === 'three') qty = 3;
    else if (w === 'four') qty = 4;
    else if (w === 'five') qty = 5;
    else if (w === 'half') qty = 0.5;
    return { qty, remainder: wordMatch[2].trim() };
  }

  return { qty: 1, remainder: text };
}

export function normalizeUnit(rawUnit) {
  if (!rawUnit) return 'qty';
  const clean = String(rawUnit).toLowerCase().trim().replace(/[\.\,]/g, '');
  return UNIT_MAP[clean] || 'qty';
}

/**
 * Returns true if the ingredient line represents standalone unmeasured salt and/or black/white pepper
 * (including "to taste", "for seasoning", or "a pinch/dash of"), while preserving explicit numeric
 * culinary measurements (e.g., "1 tsp salt", "1/2 tsp black pepper") and culinary peppers/blends
 * (e.g., "bell pepper", "garlic salt").
 */
export const CITRUS_JUICE_YIELD_ML = {
  lemon: 45,
  lime: 30,
  orange: 75,
  grapefruit: 120
};

const CITRUS_NAME_PATTERN = /\b(lemons?|limes?|oranges?|grapefruits?)\b/i;

function normalizeCitrusKey(word) {
  return String(word || '').toLowerCase().replace(/s$/, '');
}

/**
 * Scans an array of raw recipe ingredient lines and returns a Set of lowercase citrus keys
 * ('lemon', 'lime', 'orange', 'grapefruit') whose zest/peel/rind is used anywhere in the recipe.
 */
export function detectZestedCitrus(rawLines = []) {
  const zested = new Set();
  if (!Array.isArray(rawLines)) return zested;
  for (const line of rawLines) {
    const s = String(line || '').toLowerCase();
    if (!/\b(?:zest|zested|peel|rind)\b/.test(s)) continue;
    const matches = s.match(/\b(lemons?|limes?|oranges?|grapefruits?)\b/gi);
    if (matches) {
      matches.forEach(m => zested.add(normalizeCitrusKey(m)));
    }
  }
  return zested;
}

const NUM_TOKEN = '(?:\\d+(?:\\s+\\d+\\/\\d+|\\.\\d+)?|\\d+\\/\\d+)';
const NUM_RANGE_TOKEN = `${NUM_TOKEN}(?:\\s*[-–—]\\s*${NUM_TOKEN})?`;
const METRIC_UNIT_TOKEN = '(?:kg|kilograms?|kilos?|g|grams?|ml|mls?|millilit(?:er|re)s?|l|lit(?:er|re)s?)';
const SECONDARY_UNIT_TOKEN = '(?:fl\\.?\\s*oz|fluid\\s+ounces?|oz|ounces?|lbs?|pounds?|cups?|pints?|pt|tbsp|tablespoons?|tbl|tbs|tb|tsp|teaspoons?)';
const METRIC_LENGTH_TOKEN = '(?:cm|centimet(?:er|re)s?|mm|millimet(?:er|re)s?)';
const IMPERIAL_LENGTH_TOKEN = '(?:inch(?:es)?|in\\.?)';
const CONTAINER_NOUN_PATTERN = '(?:blocks?|packs?|packets?|packages?|tins?|cans?|jars?|pots?|tubs?|pouch(?:es)?|sachets?|cartons?|bottles?|bags?|box(?:es)?|bars?|loaves|loaf|rolls?)';
const MEASURE_QUALIFIER_TOKEN = '(?:(?:scant|generous|heaped|heaping|level|rounded|about|approx\\.?|roughly|good|packed|firmly\\s+packed|lightly\\s+packed)\\s+)?';
const GINGER_GRAMS_PER_CM = 2;

/**
 * Extracts the best metric weight/volume (g, kg, ml, l) from a parenthetical string.
 * Prefers explicitly labelled drained weight (e.g. "400g, 240g drained" -> 240g).
 */
function extractMetricFromParenthetical(parenText) {
  if (!parenText || typeof parenText !== 'string') return null;
  const cleaned = parenText.replace(/(\d),(\d{3})(?!\d)/g, '$1$2');
  const isTotal = /\b(?:total|in\s+total|altogether|combined)\b/i.test(cleaned);
  const isEach = /\b(?:each|per\s+\w+)\b/i.test(cleaned);

  // Prefer explicit drained weight when present (do not span across commas, semicolons, or slashes)
  const drainedMatch =
    cleaned.match(/(\d+(?:\.\d+)?)\s*(kg|g|grams?|ml|mls?|l)\b[^,;\/)]*\bdrained\b/i) ||
    cleaned.match(/\bdrained(?:\s+weight)?\s*[:\s]*(\d+(?:\.\d+)?)\s*(kg|g|grams?|ml|mls?|l)\b/i);
  if (drainedMatch) {
    return {
      value: parseFloat(drainedMatch[1]),
      unit: drainedMatch[2].toLowerCase().startsWith('k') ? 'kg'
        : (drainedMatch[2].toLowerCase().startsWith('g') ? 'g'
          : (drainedMatch[2].toLowerCase().startsWith('m') ? 'ml' : 'l')),
      isTotal,
      isEach,
      isDrained: true
    };
  }

  const metricMatch = cleaned.match(/\b(\d+(?:\.\d+)?)\s*(kg|kilograms?|kilos?|g|grams?|ml|mls?|millilit(?:er|re)s?|l|lit(?:er|re)s?)\b/i);
  if (!metricMatch) return null;
  const rawU = metricMatch[2].toLowerCase();
  const unit = rawU.startsWith('k') ? 'kg'
    : (rawU.startsWith('g') ? 'g'
      : (rawU.startsWith('m') ? 'ml' : 'l'));
  return {
    value: parseFloat(metricMatch[1]),
    unit,
    isTotal,
    isEach,
    isDrained: false
  };
}

/**
 * Strips dual or chained metric/imperial/spoon slash or parenthetical counterparts (in any order),
 * always keeping the preferred metric quantity and unit.
 * Examples:
 *   "5g/1/8oz fresh coriander" -> "5g fresh coriander"
 *   "15ml/1 tbsp soy sauce" -> "15ml soy sauce"
 *   "1 tbsp / 15ml olive oil" -> "15ml olive oil"
 *   "120ml / 4 fl oz / 1/2 cup milk" -> "120ml milk"
 *   "1,000ml / 1 3/4 pints stock" -> "1000ml stock"
 *   "200-250g/7-9oz tofu" -> "200-250g tofu"
 */
export function stripDualMetricImperialUnits(text) {
  if (!text || typeof text !== 'string') return '';
  let out = text.replace(/(\d),(\d{3})(?!\d)/g, '$1$2');

  const metricSlashSec = new RegExp(`\\b(${NUM_RANGE_TOKEN}\\s*${METRIC_UNIT_TOKEN})\\s*\\/\\s*${MEASURE_QUALIFIER_TOKEN}${NUM_RANGE_TOKEN}\\s*${SECONDARY_UNIT_TOKEN}\\b`, 'gi');
  const secSlashMetric = new RegExp(`\\b${MEASURE_QUALIFIER_TOKEN}${NUM_RANGE_TOKEN}\\s*${SECONDARY_UNIT_TOKEN}\\s*\\/\\s*(${NUM_RANGE_TOKEN}\\s*${METRIC_UNIT_TOKEN})\\b`, 'gi');
  const metricParenSec = new RegExp(`\\b(${NUM_RANGE_TOKEN}\\s*${METRIC_UNIT_TOKEN})\\s*\\(\\s*${MEASURE_QUALIFIER_TOKEN}${NUM_RANGE_TOKEN}\\s*${SECONDARY_UNIT_TOKEN}\\s*\\)`, 'gi');
  const secParenMetric = new RegExp(`\\b${MEASURE_QUALIFIER_TOKEN}${NUM_RANGE_TOKEN}\\s*${SECONDARY_UNIT_TOKEN}\\s*\\(\\s*${MEASURE_QUALIFIER_TOKEN}(${NUM_RANGE_TOKEN}\\s*${METRIC_UNIT_TOKEN})\\s*\\)`, 'gi');
  const secSlashSec = new RegExp(`\\b(${MEASURE_QUALIFIER_TOKEN}${NUM_RANGE_TOKEN}\\s*${SECONDARY_UNIT_TOKEN})\\s*\\/\\s*${MEASURE_QUALIFIER_TOKEN}${NUM_RANGE_TOKEN}\\s*${SECONDARY_UNIT_TOKEN}\\b`, 'gi');
  const cmSlashIn = new RegExp(`\\b(${NUM_RANGE_TOKEN}\\s*${METRIC_LENGTH_TOKEN})\\s*\\/\\s*${MEASURE_QUALIFIER_TOKEN}${NUM_RANGE_TOKEN}\\s*${IMPERIAL_LENGTH_TOKEN}(?=\\s|$|[,;)])`, 'gi');
  const inSlashCm = new RegExp(`\\b${MEASURE_QUALIFIER_TOKEN}${NUM_RANGE_TOKEN}\\s*${IMPERIAL_LENGTH_TOKEN}\\s*\\/\\s*(${NUM_RANGE_TOKEN}\\s*${METRIC_LENGTH_TOKEN})(?=\\s|$|[,;)])`, 'gi');
  const cmParenIn = new RegExp(`\\b(${NUM_RANGE_TOKEN}\\s*${METRIC_LENGTH_TOKEN})\\s*\\(\\s*${MEASURE_QUALIFIER_TOKEN}${NUM_RANGE_TOKEN}\\s*${IMPERIAL_LENGTH_TOKEN}\\s*\\)`, 'gi');
  const inParenCm = new RegExp(`\\b${MEASURE_QUALIFIER_TOKEN}${NUM_RANGE_TOKEN}\\s*${IMPERIAL_LENGTH_TOKEN}\\s*\\(\\s*${MEASURE_QUALIFIER_TOKEN}(${NUM_RANGE_TOKEN}\\s*${METRIC_LENGTH_TOKEN})\\s*\\)`, 'gi');

  // Loop up to 3 passes so 3-way chains like "120ml / 4 fl oz / 1/2 cup" collapse completely
  for (let pass = 0; pass < 3; pass++) {
    const prev = out;
    out = out
      .replace(metricSlashSec, '$1')
      .replace(secSlashMetric, '$1')
      .replace(metricParenSec, '$1')
      .replace(secParenMetric, '$1')
      .replace(cmSlashIn, '$1')
      .replace(inSlashCm, '$1')
      .replace(cmParenIn, '$1')
      .replace(inParenCm, '$1');
    // If no metric unit is adjacent in a two-imperial slash pair (e.g. "4 fl oz / 1/2 cup"), keep first
    out = out.replace(secSlashSec, '$1');
    if (out === prev) break;
  }

  return out.replace(/\s+/g, ' ').trim();
}

/**
 * Extracts any explicit measurement from a parenthetical string (metric g/kg/ml/l,
 * spoon/imperial tbsp/tsp/cup/oz/fl oz, or length cm/inch) so explicit parentheticals
 * can override vague loose-word estimates like "A drizzle (1 tbsp) of olive oil".
 */
function extractExplicitMeasureFromParenthetical(parenText) {
  if (!parenText || typeof parenText !== 'string') return null;
  const metric = extractMetricFromParenthetical(parenText);
  if (metric && metric.value > 0) {
    return { ...metric, kind: 'metric' };
  }
  const cleaned = parenText.replace(/(\d),(\d{3})(?!\d)/g, '$1$2').trim();
  const lenMatch = cleaned.match(new RegExp(`\\b(${NUM_TOKEN})\\s*(cm|centimet(?:er|re)s?|mm|inch(?:es)?|in\\.|in(?=\\s*$))(?=\\s|$|[,;)])`, 'i'));
  if (lenMatch) {
    const val = parseQuantity(lenMatch[1]).qty || 0;
    const rawU = lenMatch[2].toLowerCase();
    const unit = rawU.startsWith('in') ? 'inch' : (rawU.startsWith('mm') ? 'mm' : 'cm');
    if (val > 0) return { value: val, unit, kind: 'length' };
  }
  const volMatch = cleaned.match(new RegExp(`\\b(${NUM_TOKEN})\\s*(tbsp|tablespoons?|tbl|tbs|tb|tsp|teaspoons?|cups?|fluid\\s+ounces?|fl\\.?\\s*oz\\.?|oz|ounces?|lbs?|pounds?)\\b`, 'i'));
  if (volMatch) {
    const val = parseQuantity(volMatch[1]).qty || 0;
    const rawU = volMatch[2].toLowerCase().replace(/\s+/g, ' ').replace(/\.$/, '');
    const mapped = /^fl|^fluid/.test(rawU)
      ? 'fl oz'
      : (UNIT_MAP[rawU] || UNIT_MAP[rawU.replace(/\s+/g, '')] || rawU);
    if (val > 0) return { value: val, unit: mapped, kind: 'culinary' };
  }
  return null;
}

/**
 * Canonical ingredient name finalizer shared across ALL parser branches:
 * strips serving qualifiers, parentheticals, exposed leading "of" / articles / piece nouns,
 * comma preparation notes, and normalizes to British English Title Case.
 */
function finalizeIngredientName(rawInput, extraNotesList = []) {
  const servingInfo = extractServingQualifier(String(rawInput || '').trim());
  let text = servingInfo.name || '';
  const extractedParens = [];

  text = text.replace(/\(([^)]*)\)/g, (_, inner) => {
    const t = inner.trim();
    if (t) extractedParens.push(t);
    return ' ';
  }).replace(/\s+/g, ' ').trim();

  // Strip exposed leading punctuation, prepositions, articles, and piece/container nouns left after paren removal
  let prevText = '';
  while (text && text !== prevText) {
    prevText = text;
    text = text
      .replace(/^[\*\/\-\–\—:,;]+\s*/, '')
      .replace(/^(?:of|a|an|the)\s+/i, '')
      .replace(/^(?:pieces?|chunks?|knobs?|slices?|blocks?|tins?|cans?|packs?|packets?|packages?|jars?|pots?|tubs?|pouch(?:es)?|sachets?|cartons?|bottles?|bags?|box(?:es)?)\s+of\s+/i, '')
      .trim();
  }

  let commaNote = '';
  if (text.includes(',')) {
    const parts = text.split(',');
    text = parts[0].trim();
    commaNote = parts.slice(1).join(', ').trim();
  }

  text = text.replace(/\*+/g, '').replace(/\s+/g, ' ').trim();
  text = normalizeBritishEnglishIngredient(text);

  if (/^(?:(vegetable|chicken|beef|fish|lamb|vegan|mushroom|onion)\s+)?stock\s*cubes?$/i.test(text)) {
    const typeMatch = text.match(/^(vegetable|chicken|beef|fish|lamb|vegan|mushroom|onion)\b/i);
    const stockType = typeMatch ? toTitleCase(typeMatch[1]) : 'Vegetable';
    text = `${stockType} Stock Cube`;
  }

  const notes = [
    ...extraNotesList.filter(Boolean),
    ...extractedParens,
    commaNote,
    servingInfo.isToServe ? 'to serve' : ''
  ].filter(Boolean).join(', ');

  return {
    name: toTitleCase(text),
    rawCleaned: text,
    extractedParens,
    notes,
    isToServe: servingInfo.isToServe
  };
}

const UK_SLASH_SYNONYM_PAIRS = [
  ['coriander', 'cilantro'],
  ['courgettes', 'zucchinis'],
  ['courgette', 'zucchini'],
  ['aubergines', 'eggplants'],
  ['aubergine', 'eggplant'],
  ['rocket', 'arugula'],
  ['spring onions', 'scallions'],
  ['spring onion', 'scallion'],
  ['spring onions', 'green onions'],
  ['spring onion', 'green onion'],
  ['prawns', 'shrimp'],
  ['king prawns', 'shrimp'],
  ['mangetout', 'snow peas'],
  ['swede', 'rutabaga'],
  ['cornflour', 'cornstarch'],
  ['caster sugar', 'superfine sugar'],
  ['icing sugar', 'powdered sugar'],
  ['icing sugar', 'confectioners sugar'],
  ['double cream', 'heavy cream'],
  ['single cream', 'light cream'],
  ['bicarbonate of soda', 'baking soda'],
  ['plain flour', 'all-purpose flour'],
  ['plain flour', 'all purpose flour'],
  ['wholemeal flour', 'whole wheat flour'],
  ['chillies', 'chiles'],
  ['chilli', 'chile'],
  ['chilli', 'chili']
];

const STANDALONE_US_TO_UK = [
  [/\bcilantro\b/gi, 'coriander'],
  [/\bzucchinis\b/gi, 'courgettes'],
  [/\bzucchini\b/gi, 'courgette'],
  [/\beggplants\b/gi, 'aubergines'],
  [/\beggplant\b/gi, 'aubergine'],
  [/\barugula\b/gi, 'rocket'],
  [/\bscallions\b/gi, 'spring onions'],
  [/\bscallion\b/gi, 'spring onion'],
  [/\bcornstarch\b/gi, 'cornflour'],
  [/\brutabaga\b/gi, 'swede'],
  [/\bsuperfine sugar\b/gi, 'caster sugar'],
  [/\bconfectioners'? sugar\b/gi, 'icing sugar'],
  [/\bpowdered sugar\b/gi, 'icing sugar'],
  [/\bheavy whipping cream\b/gi, 'double cream'],
  [/\bheavy cream\b/gi, 'double cream'],
  [/\bbaking soda\b/gi, 'bicarbonate of soda'],
  [/\ball[- ]purpose flour\b/gi, 'plain flour']
];

/**
 * Resolves US/UK slash pairs (in either order) and standalone US culinary names
 * into British English (e.g. "fresh coriander/cilantro" -> "fresh coriander").
 */
export function normalizeBritishEnglishIngredient(name) {
  if (!name || typeof name !== 'string') return '';
  let out = name;
  for (const [uk, us] of UK_SLASH_SYNONYM_PAIRS) {
    const ukEsc = uk.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const usEsc = us.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out.replace(new RegExp(`\\b(?:${ukEsc}\\s*\\/\\s*${usEsc}|${usEsc}\\s*\\/\\s*${ukEsc})\\b`, 'gi'), uk);
  }
  for (const [pattern, uk] of STANDALONE_US_TO_UK) {
    out = out.replace(pattern, uk);
  }
  return out.replace(/\s+/g, ' ').trim();
}

function isImpliedSaltOrPepperLine(rawStr) {
  if (!rawStr || typeof rawStr !== 'string') return false;
  let text = rawStr.replace(/^[\s•●◦▪▫▫️▪️\-\*]+/, '').trim();
  if (!text) return false;

  // Preserve explicit numeric culinary measurements (e.g., "1 tsp salt", "1/2 tsp black pepper", "10g sea salt")
  const explicitUnitRegex = /^(?:\d+(?:\s+\d+\/\d+|\.\d+)?|\d+\/\d+|[½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞]|a|an|one|two|three|four|five|half)\s*(?:[xX×]\s*\d+(?:\.\d+)?\s*)?(?:(?:heaped|heaping|level|generous|scant|rounded)\s+)?(?:g|grams?|kg|kilograms?|mg|oz|ounces?|lbs?|pounds?|tsp|teaspoons?|tbsp|tablespoons?|tbl|tbs|tb|cups?|ml|millilit(?:er|re)s?|l|lit(?:er|re)s?)\b/i;
  if (explicitUnitRegex.test(text)) return false;

  // Strip optional parenthetical qualifiers and stacked informal pinch/dash prefixes (e.g. "A good pinch of sea salt")
  text = text
    .replace(/\((?:optional|to\s+taste|for\s+seasoning|for\s+serving|to\s+serve)\)/gi, ' ')
    .replace(/^(?:(?:\d+|a|an|one|two|good|generous|small|big|large|tiny|heaped|little|fresh)\s+)*(?:(?:pinch|pinches|dash|dashes|sprinkle|sprinkles|twist|twists|grind|grinds|grinding|crack|cracks|scattering|handful)\s+(?:of\s+)?|little\s+|some\s+)/i, '')
    .replace(/\b(?:to\s+taste|for\s+seasoning|for\s+serving|to\s+serve|optional|as\s+needed|if\s+needed)\b/gi, ' ')
    .replace(/[&+/]/g, ' and ')
    .replace(/[,.;:!?*()]/g, ' ')
    .replace(/\b(?:sea|kosher|flaky|table|maldon|rock|fine|finely|coarse|coarsely|freshly|fresh|ground|cracked|milled|black|white|cooking)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!text) return false;
  return /^(?:salt|pepper)(?:\s+(?:and|or)\s+(?:salt|pepper))*$/i.test(text);
}

/**
 * Parses raw ingredient string into structured quantity, unit, name, and notes,
 * then converts strictly into 'g', 'ml', or 'qty' via UnitConversionService.
 */
export function parseIngredientString(rawStr, options = {}) {
  if (!rawStr || typeof rawStr !== 'string') return null;
  const s = rawStr.trim();
  const unbulleted = s.replace(/^[\s*\-–—~•●◦▪▫▫️▪️+\p{Extended_Pictographic}\uFE0F\u200D]+\s*/u, '');
  if (!unbulleted || /^(?:FOR THE\b|TO SERVE\b)/i.test(unbulleted)) return null;
  if (isImpliedSaltOrPepperLine(unbulleted)) return null;

  // Standalone multiplier guard: never allow orphaned multiplier rows
  if (/^\d+(?:\.\d+)?\s*[xX]$/.test(unbulleted)) return null;

  // Insert space between integer and unicode fraction: "1½" -> "1 ½"
  let clean = unbulleted.replace(/(\d+)\s*([½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞])/g, '$1 $2');
  Object.keys(UNICODE_FRACTIONS).forEach(uf => {
    if (clean.includes(uf)) {
      clean = clean.replace(new RegExp(uf, 'g'), UNICODE_FRACTIONS[uf]);
    }
  });

  // Strip dual metric/imperial counterparts (both orders), always preferring metric g/ml
  clean = stripDualMetricImperialUnits(clean);

  // 0c. Zest-aware citrus juice conversion (e.g. "Juice of half of lemon" -> 23ml Lemon Juice when lemon zest isn't used)
  const zestedCitrus = options?.zestedCitrus instanceof Set ? options.zestedCitrus : new Set();
  const zestAndJuiceMatch = clean.match(
    /^(?:finely\s+grated\s+|grated\s+)?(?:zest\s*(?:&|and)\s*juice|juice\s*(?:&|and)\s*zest)\s+of\s+(?:(a|an|one|two|three|four|five|half|quarter|\d+(?:\s+\d+\/\d+|\.\d+)?|\d+\/\d+)\s+)?(?:(?:of\s+|a\s+|an\s+|the\s+)*)(?:(?:large|medium|small|unwaxed|fresh|juicy|organic|ripe)\s+)*(lemons?|limes?|oranges?|grapefruits?)\b(.*)$/i
  );
  if (zestAndJuiceMatch) {
    const rawQty = zestAndJuiceMatch[1] || '1';
    const parsedQty = rawQty.toLowerCase() === 'quarter' ? 0.25 : (parseQuantity(rawQty).qty || 1);
    const citrusKey = normalizeCitrusKey(zestAndJuiceMatch[2]);
    const tailServing = extractServingQualifier((zestAndJuiceMatch[3] || '').trim());
    const cleanTailName = (tailServing.name || '').replace(/^[,;\s]+/, '').trim();
    return {
      raw: s,
      qty: parsedQty,
      unit: 'qty',
      isEstimated: false,
      isInvalidQtyUnit: false,
      isCitrusHandled: true,
      name: toTitleCase(citrusKey),
      notes: [cleanTailName, 'zest and juice', tailServing.isToServe ? 'to serve' : ''].filter(Boolean).join(', '),
      isToServe: tailServing.isToServe
    };
  }

  const citrusJuiceMatch = clean.match(
    /^(?:freshly\s+squeezed\s+|fresh\s+)?juice\s+(?:of|from)\s+(?:(a|an|one|two|three|four|five|half|quarter|\d+(?:\s+\d+\/\d+|\.\d+)?|\d+\/\d+)\s+)?(?:(?:of\s+|a\s+|an\s+|the\s+)*)(?:(?:large|medium|small|unwaxed|fresh|juicy|organic|ripe)\s+)*(lemons?|limes?|oranges?|grapefruits?)\b(.*)$/i
  );
  if (citrusJuiceMatch) {
    const rawQty = citrusJuiceMatch[1] || '1';
    const parsedQty = rawQty.toLowerCase() === 'quarter' ? 0.25 : (parseQuantity(rawQty).qty || 1);
    const citrusKey = normalizeCitrusKey(citrusJuiceMatch[2]);
    const tailServing = extractServingQualifier((citrusJuiceMatch[3] || '').trim());
    const cleanTailName = (tailServing.name || '').replace(/^[,;\s]+/, '').trim();
    if (zestedCitrus.has(citrusKey)) {
      return {
        raw: s,
        qty: parsedQty,
        unit: 'qty',
        isEstimated: false,
        isInvalidQtyUnit: false,
        isCitrusHandled: true,
        name: toTitleCase(citrusKey),
        notes: [cleanTailName, 'juice', tailServing.isToServe ? 'to serve' : ''].filter(Boolean).join(', '),
        isToServe: tailServing.isToServe
      };
    }
    const yieldPerFruit = CITRUS_JUICE_YIELD_ML[citrusKey] || 45;
    const mlQty = Math.max(1, Math.round(parsedQty * yieldPerFruit));
    return {
      raw: s,
      qty: mlQty,
      unit: 'ml',
      isEstimated: true,
      isInvalidQtyUnit: false,
      isCitrusHandled: true,
      isCitrusJuiceConverted: true,
      name: toTitleCase(`${citrusKey} juice`),
      notes: [cleanTailName, tailServing.isToServe ? 'to serve' : ''].filter(Boolean).join(', '),
      isToServe: tailServing.isToServe
    };
  }

  // 0. Compound stock cube + liquid patterns (e.g., "1 stock cube + 400ml water", "0.5 stock cube in 200ml boiling water", "1 chicken stock cube dissolved in 500ml water")
  const compoundStockMatch = clean.match(
    /^(?:(\d+(?:\.\d+)?|\d+\s*\/\s*\d+|a|an|one|two|three|half)\s*)?(?:x\s*)?(?:(vegetable|chicken|beef|fish|lamb|vegan|mushroom|onion)\s+)?(?:stock\s*cubes?|cubes?\s*(?:of\s*)?stock|cubes?\s*(?:vegetable|chicken|beef|fish|lamb|vegan)?\s*stock)\s*(?:\+|\bin\b|,\s*dissolved\s+in\b|\bdissolved\s+in\b|\bmade\s+(?:up\s+)?(?:to\s+)?with\b|\bmixed\s+with\b)\s*([\s\S]*)$/i
  );
  if (compoundStockMatch) {
    const rawQty = compoundStockMatch[1] || '1';
    const { qty: parsedQty } = parseQuantity(rawQty);
    const stockType = compoundStockMatch[2] ? toTitleCase(compoundStockMatch[2]) : 'Vegetable';
    const name = `${stockType} Stock Cube`;
    const liquidPart = (compoundStockMatch[3] || '').trim();
    let notes = liquidPart;
    if (notes && !notes.toLowerCase().startsWith('in ') && !notes.toLowerCase().startsWith('with ') && !notes.toLowerCase().startsWith('dissolved')) {
      notes = `dissolved in ${notes}`;
    }
    const mlMatch = /(\d+)\s*(?:ml|millilitres|ml\b)/i.exec(liquidPart);
    const waterMl = mlMatch ? parseInt(mlMatch[1], 10) : 400;
    return {
      raw: s,
      qty: parsedQty || 1,
      unit: 'qty',
      isEstimated: false,
      name: toTitleCase(name),
      notes,
      waterMl,
      isToServe: false
    };
  }

  // 0a. Liquid stock / broth volumes (e.g., "500ml (17fl oz) chicken stock", "1,000ml vegetable stock", "1L chicken stock", "500ml hot veg stock", "2 cups chicken stock")
  const cleanForLiquidStock = clean
    .replace(/(\d),(\d{3})(?!\d)/g, '$1$2')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\s*\/\s*\d+(?:\.\d+)?\s*(?:fl\.?\s*oz|oz|cups?|pints?|pt|ml|mls?|l|lit(?:er|re)s?)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const liquidStockMatch = cleanForLiquidStock.match(
    /^((?:\d+\s+)?\d+\/\d+|\d+(?:\.\d+)?)\s*(ml|millilit(?:er|re)s?|mls?|l|lit(?:er|re)s?|pints?|pt|cups?)\b\s+(?:(?:of|hot|warm|boiling|cold|fresh|good[- ]quality|low[- ]salt|reduced[- ]salt|organic|homemade)\s+)*(?:(vegetable|veg|chicken|beef|fish|lamb|vegan|mushroom|onion|pork|turkey)(?:\s*(?:or|\/)\s*(?:vegetable|veg|chicken|beef|fish|lamb|vegan|mushroom|onion|pork|turkey))?\s+)?(?:bone\s+)?(?:stock|bouillon|broth)\b(.*)$/i
  );
  if (liquidStockMatch) {
    const rawVol = parseFractionOrNumber(liquidStockMatch[1]);
    const volUnit = liquidStockMatch[2].toLowerCase();
    let waterMl = 0;
    if (volUnit.startsWith('l')) {
      waterMl = Math.round(rawVol * 1000);
    } else if (volUnit.startsWith('pint') || volUnit === 'pt') {
      waterMl = Math.round(rawVol * 568);
    } else if (volUnit.startsWith('cup')) {
      waterMl = Math.round(rawVol * 240);
    } else {
      waterMl = Math.round(rawVol);
    }
    if (waterMl > 0) {
      const rawType = (liquidStockMatch[3] || '').toLowerCase();
      const stockType = rawType === 'veg' ? 'Vegetable' : (rawType ? toTitleCase(rawType) : 'Vegetable');
      const extraTail = (liquidStockMatch[4] || '').replace(/^[\s,]+/, '').trim();
      const notes = extraTail ? `dissolved in ${waterMl}ml water, ${extraTail}` : `dissolved in ${waterMl}ml water`;
      return {
        raw: s,
        qty: 1,
        unit: 'qty',
        isEstimated: false,
        name: `${stockType} Stock Cube`,
        notes,
        waterMl,
        isToServe: false
      };
    }
  }

  // 0b. Compound split-quantity lines e.g. "4 tsp olive oil, plus 4 tbsp" or "1 tbsp oil + 2 tsp extra"
  const compoundSplitMatch = clean.match(/^(.+?)(?:,\s*|\s+)(?:plus|\+)\s+((?:\d+\s+)?\d+\/\d+|\d+(?:\.\d+)?)\s*([a-zA-Z]+)\b(.*)$/i);
  if (compoundSplitMatch) {
    const primaryStr = compoundSplitMatch[1].trim();
    const rawQ2Str = compoundSplitMatch[2].trim();
    const rawU2Str = compoundSplitMatch[3].trim();
    const tailQualifier = (compoundSplitMatch[4] || '').replace(/^[\s,]+/, '').trim();
    const u2NormKey = rawU2Str.toLowerCase().replace(/[.,]/g, '');

    if (UNIT_MAP[u2NormKey] && primaryStr) {
      const primaryParsed = parseIngredientString(primaryStr);
      if (primaryParsed) {
        const q2 = parseFractionOrNumber(rawQ2Str);
        const u2 = UNIT_MAP[u2NormKey];
        const secondaryStrict = convertToStrictUnit(q2, u2, primaryParsed.name);
        const rawPrimaryMeasureMatch = primaryStr.match(/^((?:\d+\s+)?\d+\/\d+|\d+(?:\.\d+)?)\s*([a-zA-Z]+)\b/);
        const primaryMeasureLabel = rawPrimaryMeasureMatch
          ? `${rawPrimaryMeasureMatch[1].trim()} ${rawPrimaryMeasureMatch[2].trim()}`
          : `${primaryParsed.qty}${primaryParsed.unit}`;
        const secondaryMeasureLabel = `${rawQ2Str} ${rawU2Str}${tailQualifier ? ` ${tailQualifier}` : ''}`;

        if (secondaryStrict.unit === primaryParsed.unit) {
          const totalQty = Math.round((primaryParsed.qty + secondaryStrict.qty) * 100) / 100;
          const splitNote = `${primaryMeasureLabel} + ${secondaryMeasureLabel}`;
          const mergedNotes = [primaryParsed.notes, splitNote].filter(Boolean).join(', ');
          return {
            ...primaryParsed,
            raw: s,
            qty: totalQty,
            isEstimated: Boolean(primaryParsed.isEstimated || secondaryStrict.isEstimated),
            notes: mergedNotes
          };
        }

        const extraNote = `plus ${secondaryMeasureLabel}`;
        const mergedNotes = [primaryParsed.notes, extraNote].filter(Boolean).join(', ');
        return {
          ...primaryParsed,
          raw: s,
          notes: mergedNotes
        };
      }
    }
  }

  // 1. Loose measures without leading numbers e.g. "A drizzle (1 tbsp) of olive oil", "A pinch (5g/⅛oz) of fresh basil", "A knob (20g) of fresh ginger", "small handful of basil"
  const looseMatch = clean.match(/^(?:(?:a|an)\s+)?((?:(?:small|large|generous|big|good|heaped)\s+)?(?:handful|handfuls|bunch|bunches)|(?:(?:small|large|generous|big|good|heaped)\s+)?(?:pinch|pinches|drizzle|drizzles|dash|dashes|splash|splashes|glug|glugs|slug|slugs|squeeze|squeezes|dollop|dollops|knob|knobs))\s+(?:of\s+)?(.*)/i);
  if (looseMatch) {
    const rawLooseUnit = looseMatch[1].toLowerCase().trim();
    const u = /^(?:small|large|generous|big|good|heaped)\s+(?:pinch|pinches|drizzle|drizzles|dash|dashes|splash|splashes|glug|glugs|slug|slugs|squeeze|squeezes|dollop|dollops|knob|knobs)$/i.test(rawLooseUnit)
      ? rawLooseUnit.split(/\s+/).pop()
      : rawLooseUnit.replace(/^(?:good|heaped)\s+(handful|handfuls|bunch|bunches)$/i, 'generous $1');
    const finalized = finalizeIngredientName(looseMatch[2].trim());

    // Prefer any explicit measurement inside parentheses over the vague loose-word estimate
    let explicitMeasure = null;
    for (const pText of finalized.extractedParens) {
      const m = extractExplicitMeasureFromParenthetical(pText);
      if (m) { explicitMeasure = m; break; }
    }

    let normalised;
    if (explicitMeasure) {
      if (explicitMeasure.kind === 'length') {
        const cmVal = explicitMeasure.unit === 'inch' ? explicitMeasure.value * 2.54 : (explicitMeasure.unit === 'mm' ? explicitMeasure.value / 10 : explicitMeasure.value);
        normalised = { qty: Math.round(cmVal * GINGER_GRAMS_PER_CM * 10) / 10, unit: 'g', isEstimated: true };
      } else {
        normalised = convertToStrictUnit(explicitMeasure.value, explicitMeasure.unit, finalized.rawCleaned);
      }
    } else {
      normalised = convertToStrictUnit(1, u, finalized.rawCleaned);
    }

    return {
      raw: s,
      qty: normalised.qty,
      unit: normalised.unit,
      isEstimated: normalised.isEstimated,
      isInvalidQtyUnit: false,
      name: finalized.name,
      notes: finalized.notes,
      isToServe: finalized.isToServe
    };
  }

  // 2. Container + parenthetical metric weight/volume (prefers g/ml over qty in all positions):
  //    - "1 Block (280g) tofu", "2 tins (400g) chopped tomatoes", "1 can (400ml) coconut milk"
  //    - "1 (280g) block tofu", "2 (400g) tins chickpeas"
  //    - "1 block tofu (280g)", "1 x pack plant-based chicken pieces (about 160g)"
  const containerAfterParen = clean.match(
    new RegExp(`^(${NUM_TOKEN}|a|an|one|two|three|four|five|half)\\s*(?:[xX×]\\s*)?\\(([^)]+)\\)\\s*(${CONTAINER_NOUN_PATTERN})\\s+(?:of\\s+)?(.+)$`, 'i')
  );
  const containerBeforeParen = !containerAfterParen && clean.match(
    new RegExp(`^(${NUM_TOKEN}|a|an|one|two|three|four|five|half)\\s*(?:[xX×]\\s*)?(${CONTAINER_NOUN_PATTERN})\\s*\\(([^)]+)\\)\\s*(?:of\\s+)?(.+)$`, 'i')
  );
  const containerTrailingParen = !containerAfterParen && !containerBeforeParen && clean.match(
    new RegExp(`^(${NUM_TOKEN}|a|an|one|two|three|four|five|half)\\s*(?:[xX×]\\s*)?(${CONTAINER_NOUN_PATTERN})\\s+(?:of\\s+)?(.*?)\\s*\\(([^)]+)\\)\\s*(.*)$`, 'i')
  );

  const containerMatch = containerAfterParen || containerBeforeParen || containerTrailingParen;
  if (containerMatch) {
    const rawCount = containerMatch[1];
    const mult = parseQuantity(rawCount).qty || 1;
    let containerWord = '';
    let parenInner = '';
    let rawIngTail = '';
    if (containerAfterParen) {
      parenInner = containerMatch[2];
      containerWord = containerMatch[3];
      rawIngTail = containerMatch[4];
    } else if (containerBeforeParen) {
      containerWord = containerMatch[2];
      parenInner = containerMatch[3];
      rawIngTail = containerMatch[4];
    } else {
      containerWord = containerMatch[2];
      rawIngTail = [containerMatch[3], containerMatch[5]].filter(Boolean).join(' ').trim();
      parenInner = containerMatch[4];
    }

    let metricInfo = extractMetricFromParenthetical(parenInner);
    if (metricInfo && metricInfo.value > 0) {
      const baseNotes = `${mult} ${containerWord.toLowerCase()} (${parenInner.trim()})`;
      const finalized = finalizeIngredientName(rawIngTail, [baseNotes]);
      for (const t of finalized.extractedParens) {
        const drainedOverride = extractMetricFromParenthetical(t);
        if (drainedOverride && drainedOverride.isDrained && drainedOverride.value > 0) {
          metricInfo = drainedOverride;
        }
      }
      const totalMetric = metricInfo.isTotal ? metricInfo.value : (mult * metricInfo.value);
      const normalised = convertToStrictUnit(totalMetric, metricInfo.unit, finalized.rawCleaned);
      return {
        raw: s,
        qty: normalised.qty,
        unit: normalised.unit,
        isEstimated: normalised.isEstimated,
        isInvalidQtyUnit: false,
        name: finalized.name,
        notes: finalized.notes,
        isToServe: finalized.isToServe
      };
    }
  }

  // 3. Explicit unit multiplier e.g. "2 x 400g tins best-quality Italian chopped tomatoes", "1 x 280g tin jackfruit in water", "2x400g cans chickpeas"
  const compMatch = clean.match(/^(\d+(?:\.\d+)?)\s*[xX×]\s*(\d+(?:\.\d+)?)\s*(g|kg|ml|l|tbsp|tablespoons?|tsp|teaspoons?|cups?|oz|fl\s*oz|lbs?|pinch|cm)\b\s*(?:(?:packs?|packets?|packages?|tins?|cans?|jars?|blocks?|pots?|tubs?|pouch(?:es)?|sachets?|cartons?|bottles?|bags?|box(?:es)?)\s*(?:of\s*)?)?(.*)/i);
  if (compMatch) {
    const multComp = parseFloat(compMatch[1]) || 1;
    const baseWeight = parseFloat(compMatch[2]) || 0;
    const rawName = (compMatch[4] || '').replace(/^(?:blocks?|packs?|packets?|packages?|tins?|cans?|jars?|pots?|tubs?|pouch(?:es)?|sachets?|cartons?|bottles?|bags?|box(?:es)?)\s*(?:of\s*)?/i, '').trim();
    const baseNotes = `${multComp} x ${baseWeight}${compMatch[3]}`;
    const finalized = finalizeIngredientName(rawName, [baseNotes]);
    const normalised = convertToStrictUnit(multComp * baseWeight, compMatch[3], finalized.rawCleaned);
    return {
      raw: s,
      qty: normalised.qty,
      unit: normalised.unit,
      isEstimated: normalised.isEstimated,
      name: finalized.name,
      notes: finalized.notes,
      isToServe: finalized.isToServe
    };
  }

  // 3.5. Dimensioned root/produce items e.g. "4cm/1½in piece of fresh ginger", "2.5cm piece of fresh ginger", "thumb-sized piece (20g) of fresh ginger"
  const dimMatch = clean.match(/^(\d+(?:\.\d+)?)\s*(cm|centimet(?:er|re)s?|mm|inch(?:es)?|in\.?)\s*(?:piece(?:\s+of)?|chunk(?:\s+of)?|knob(?:\s+of)?|slice(?:\s+of)?)?\s+(?:of\s+)?(.*)/i);
  const thumbMatch = !dimMatch && clean.match(/^(?:(?:a|an)\s+)?(\d+(?:\.\d+)?\s*)?(?:thumb(?:-sized)?(?:\s+(?:piece|chunk|knob))?)\s+(?:of\s+)?(.*)/i);

  if (dimMatch || thumbMatch) {
    let dimVal = 1;
    let dimUnit = 'cm';
    let rawName = '';

    if (dimMatch) {
      dimVal = parseFloat(dimMatch[1]) || 1;
      const rawU = dimMatch[2].toLowerCase();
      dimUnit = rawU.startsWith('in') ? 'inch' : (rawU.startsWith('mm') ? 'mm' : 'cm');
      rawName = dimMatch[3].trim();
    } else {
      const count = parseFloat(thumbMatch[1]) || 1;
      dimVal = count * 2.5; // 1 thumb ≈ 2.5cm / 1 inch
      dimUnit = 'cm';
      rawName = thumbMatch[2].trim();
    }

    const baseNotes = `${dimVal}${dimUnit} piece`;
    const finalized = finalizeIngredientName(rawName, [baseNotes]);

    // Prefer explicit parenthetical metric/dimension measure if present (e.g. "2.5cm piece of ginger (about 15g)" or "thumb-sized piece (3cm) of ginger")
    let explicitMeasure = null;
    for (const pText of finalized.extractedParens) {
      const m = extractExplicitMeasureFromParenthetical(pText);
      if (m) { explicitMeasure = m; break; }
    }

    let finalQty;
    let finalUnit = 'g';
    let finalEstimated = true;
    if (explicitMeasure && explicitMeasure.kind === 'metric') {
      const norm = convertToStrictUnit(explicitMeasure.value, explicitMeasure.unit, finalized.rawCleaned);
      finalQty = norm.qty;
      finalUnit = norm.unit;
      finalEstimated = norm.isEstimated;
    } else if (explicitMeasure && explicitMeasure.kind === 'length') {
      const cmExplicit = explicitMeasure.unit === 'inch' ? explicitMeasure.value * 2.54 : (explicitMeasure.unit === 'mm' ? explicitMeasure.value / 10 : explicitMeasure.value);
      finalQty = Math.round(cmExplicit * GINGER_GRAMS_PER_CM * 10) / 10;
    } else {
      const cmTotal = dimUnit === 'inch' ? dimVal * 2.54 : (dimUnit === 'mm' ? dimVal / 10 : dimVal);
      // Peeled fresh ginger/turmeric/galangal root: 1 cm ≈ 2g (2.5cm thumb ≈ 5g, 4cm ≈ 8g)
      finalQty = Math.round(cmTotal * GINGER_GRAMS_PER_CM * 10) / 10;
    }

    return {
      raw: s,
      qty: finalQty,
      unit: finalUnit,
      isEstimated: finalEstimated,
      isInvalidQtyUnit: false,
      name: finalized.name,
      notes: finalized.notes,
      isToServe: finalized.isToServe
    };
  }

  // 4. Standard parsed quantity with unit or count
  const { qty, remainder } = parseQuantity(clean);
  const cleanedRemainder = remainder.replace(/^(?:heaped|heaping|level|scant|rounded)\s+|^(?:generous)\s+(?!(?:handful|handfuls)\b)/i, '');
  const sizedUnitMatch = cleanedRemainder.match(/^((?:small|large|generous|big)\s+(?:handful|handfuls|bunch|bunches))\b\s*(.*)/i);
  const unitMatch = sizedUnitMatch || cleanedRemainder.match(/^([a-zA-Z]+)\b\s*(.*)/i);
  let parsedUnit = 'qty';
  let rawName = remainder;

  if (unitMatch) {
    const word = unitMatch[1].toLowerCase();
    const afterWord = (unitMatch[2] || '').trim();
    const isLeafUnit = (word === 'leaf' || word === 'leaves');
    if (UNIT_MAP[word] && (!isLeafUnit || /^of\b/i.test(afterWord))) {
      parsedUnit = isLeafUnit ? 'qty' : UNIT_MAP[word];
      rawName = afterWord.replace(/^(?:of\s+|(?:blocks?|tins?|cans?|packs?|packets?|packages?|pots?|tubs?|pouch(?:es)?|sachets?|cartons?|jars?|bottles?|bags?|box(?:es)?)\s+(?:of\s+)?)/i, '').trim();
    }
  }

  // Defence-in-depth: strip any leftover leading slash secondary measure (e.g. "/ scant 1/2 cup ...", "/ 1 tbsp ...")
  if (rawName) {
    const leadingSlashMeasure = new RegExp(`^\\/\\s*${MEASURE_QUALIFIER_TOKEN}${NUM_RANGE_TOKEN}\\s*(?:${METRIC_UNIT_TOKEN}|${SECONDARY_UNIT_TOKEN})\\b\\s*`, 'i');
    while (leadingSlashMeasure.test(rawName)) {
      rawName = rawName.replace(leadingSlashMeasure, '').trim();
    }
    rawName = rawName.replace(/^\/\s*/, '').trim();
  }

  // Trailing measurement unit check e.g. "4 rosemary sprigs", "3 thyme sprigs", "4 garlic cloves"
  // Botanical leaf nouns ("2 bay leaves", "8 curry leaves", "4 kaffir lime leaves") are preserved in qty.
  if (parsedUnit === 'qty') {
    const trailingUnitMatch = remainder.match(/^(.*?)\s+(sprigs?|cloves?|slices?|stalks?|heads?|bulbs?)\b(?:\s+(?:of\s+)?(.*))?$/i);
    if (trailingUnitMatch) {
      const uWord = trailingUnitMatch[2].toLowerCase();
      if (UNIT_MAP[uWord]) {
        parsedUnit = UNIT_MAP[uWord];
        const prefix = trailingUnitMatch[1].trim();
        const suffix = (trailingUnitMatch[3] || '').trim();
        rawName = suffix ? `${prefix} ${suffix}`.trim() : prefix;
      }
    }
  }

  const finalized = finalizeIngredientName(rawName || remainder);
  const cleanedName = finalized.rawCleaned;
  const extractedParens = finalized.extractedParens;

  // Prefer parenthetical metric g/ml over qty or container units (e.g. "2 onions (about 200g)" -> 200g; "1 can (full fat) coconut milk (400ml)" -> 400ml)
  const CONTAINER_UNIT_KEYS = new Set(['can', 'tin', 'pack', 'packet', 'jar', 'bottle', 'carton', 'pot', 'tub', 'bag', 'box', 'block']);
  let effectiveQty = qty;
  let effectiveUnit = parsedUnit;
  const isContainerParsedUnit = CONTAINER_UNIT_KEYS.has(String(effectiveUnit || '').toLowerCase());
  if ((effectiveUnit === 'qty' || isContainerParsedUnit) && extractedParens.length > 0) {
    let bestParenMetric = null;
    for (const pText of extractedParens) {
      const mInfo = extractMetricFromParenthetical(pText);
      if (mInfo && mInfo.value > 0) {
        if (!bestParenMetric || mInfo.isDrained) bestParenMetric = mInfo;
      }
    }
    if (bestParenMetric) {
      const shouldMultiply = isContainerParsedUnit ? !bestParenMetric.isTotal : bestParenMetric.isEach;
      effectiveQty = shouldMultiply ? (qty * bestParenMetric.value) : bestParenMetric.value;
      effectiveUnit = bestParenMetric.unit;
    }
  }

  const normalised = convertToStrictUnit(effectiveQty, effectiveUnit, cleanedName);
  const isInvalidQtyUnit = Boolean(normalised.unit === 'qty' && isNonDiscreteBulkIngredient(cleanedName));
  return {
    raw: s,
    qty: normalised.qty,
    unit: normalised.unit,
    isEstimated: normalised.isEstimated,
    isInvalidQtyUnit,
    isCloveCount: parsedUnit === 'clove',
    name: finalized.name,
    notes: finalized.notes,
    isToServe: finalized.isToServe
  };
}

export function normalizeTaxonomyName(str) {
  if (!str) return '';
  return String(str).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[,\(\)\/\"\'\:\;\-\–\—\.]/g, ' ').replace(/\s+/g, ' ').trim();
}

export function stemIngredientName(rawName) {
  if (!rawName) return '';
  let str = normalizeTaxonomyName(rawName).replace(/^\d+(?:\.\d+)?\s*(?:x\s*)?/, '').trim();
  str = str.replace(/\b(bay|curry|lime|vine|salad)\s+leaves\b/g, '$1 __botanical_leaf__');
  str = str.replace(/\b(bay|curry|lime|vine|salad)\s+leaf\b/g, '$1 __botanical_leaf__');
  str = str.replace(/\b(cloves?|heads?|bulbs?|stalks?|sprigs?|leaves?|leaf|pieces?|pots?|tubs?|pouch(?:es)?|sachets?|cartons?|tins?|cans?|jars?|packs?|packets?|packages?|box(?:es)?|blocks?|bottles?|bags?|diced|sliced|chopped|minced|grated|crushed|ground|shredded|pitted|peeled|cracked|parboiled|toasted|roasted|pressed|mashed|fresh|dried|dry|raw|cooked|frozen|boiled|organic|unsweetened|sweetened|salted|unsalted|extra virgin|best quality|good quality|pure|natural|plant based|plant-based|vegan|vegetarian|large|small|medium|thick|thin|finely|roughly|coarsely|to serve|for frying|for dusting|optional|garnish)\b/g, ' ').replace(/\s+/g, ' ').trim();
  str = str.replace(/__botanical_leaf__/g, 'leaf');
  if (str.endsWith('potatoes') || str.endsWith('tomatoes')) str = str.slice(0, -2);
  else if (str.endsWith('chillies')) str = str.slice(0, -3) + 'i';
  else if (str.endsWith('ies')) str = str.slice(0, -3) + 'y';
  else if (str.endsWith('es') && !str.endsWith('cheese')) str = str.slice(0, -2);
  else if (str.endsWith('s') && !str.endsWith('ss') && !str.endsWith('is') && !str.endsWith('us')) str = str.slice(0, -1);
  return str.trim();
}

/**
 * Strips quantities, units, container nouns, and preparation notes from a raw ingredient string
 * or parsed item to produce a clean canonical phrase suitable for alias matching and learning.
 */
export function cleanIngredientPhraseForAlias(rawOrItem) {
  if (!rawOrItem) return '';
  if (typeof rawOrItem === 'object') {
    rawOrItem = rawOrItem.raw || rawOrItem.name || '';
  }
  let str = String(rawOrItem).trim();
  if (!str) return '';

  // Convert unicode fractions to ASCII
  str = str.replace(/(\d+)\s*([½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞])/g, '$1 $2');
  Object.keys(UNICODE_FRACTIONS).forEach(uf => {
    if (str.includes(uf)) {
      str = str.replace(new RegExp(uf, 'g'), UNICODE_FRACTIONS[uf]);
    }
  });

  // Strip dual metric/imperial slash units and normalize US/UK spellings before alias cleanup
  str = normalizeBritishEnglishIngredient(stripDualMetricImperialUnits(str));

  // Strip parenthetical qualifiers and comma-trailing preparation notes
  let cleaned = str
    .replace(/\(.*?\)/g, ' ')
    .split(',')[0]
    .replace(/^[\s*\-–—~•●◦▪▫▫️▪️+\p{Extended_Pictographic}\uFE0F\u200D]+\s*/u, ' ');

  // Strip leading, mid-string, or trailing numeric/fraction/range + multiplier + unit measurements
  cleaned = cleaned
    .replace(/(?:^|[\s\/\-–—])(?:\d+(?:\s+\d+\/\d+|\.\d+)?|\d+\/\d+)(?:\s*[-–—]\s*(?:\d+(?:\s+\d+\/\d+|\.\d+)?|\d+\/\d+))?\s*(?:[xX×]\s*(?:\d+(?:\.\d+)?)?\s*)?(?:g|grams?|kg|kilograms?|kilos?|mg|ml|millilit(?:er|re)s?|mls?|l|lit(?:er|re)s?|oz|fl\.?\s*oz|ounces?|lbs?|pounds?|tbsp|tablespoons?|tbl|tbs|tb|tsp|teaspoons?|cups?|scoops?|pinch(?:es)?|dash(?:es)?|drizzles?|splash(?:es)?|cloves?|slices?|sprigs?|stalks?|sticks?|heads?|bulbs?|cm|mm|inch(?:es)?|qty|items?|units?)\b/gi, ' ')
    .replace(/\b(?:tins?|cans?|pots?|tubs?|pouch(?:es)?|sachets?|cartons?|jars?|bottles?|packs?|packets?|packages?|pkg|bags?|box(?:es)?|blocks?)\b(?:\s+of\b)?/gi, ' ')
    .replace(/\b\d+\s*\/\s*\d+\b/g, ' ')
    .replace(/\b\d+(?:\.\d+)?\s*(?:[xX×]\b)?/g, ' ')
    .replace(/\b(?:g|grams?|kg|kilograms?|kilos?|mg|ml|millilit(?:er|re)s?|mls?|l|lit(?:er|re)s?|oz|ounces?|lbs?|pounds?|tbsp|tablespoons?|tsp|teaspoons?|cups?|qty)\b/gi, ' ')
    .replace(/^(?:\s*(?:of|a|an|one|two|three|four|five|half|heaped|heaping|level|generous|scant|rounded|approx\.?|about|x|×)\b[\s\/]*)+/i, ' ');

  const norm = normalizeTaxonomyName(cleaned)
    .replace(/^(?:of\s+)+|(?:\s+of)+$/g, '')
    .trim();

  return norm;
}

export const CANONICAL_COMPOUND_SYNONYMS = {
  'coconut rice': 'jasmine rice',
  'thai coconut rice': 'jasmine rice',
  'curry rice': 'jasmine rice',
  'garlic rice': 'jasmine rice'
};

/**
 * Cross-references parsed ingredient against existing Store items including aliases and subtypes.
 */
export function matchIngredientTaxonomy(parsedItem, existingIngredients = null) {
  if (!parsedItem) return null;
  const storeState = (typeof getState === 'function') ? getState() : {};
  const ingredients = (existingIngredients && existingIngredients.length) ? existingIngredients : (storeState.rootItems || storeState.ingredients || []);
  const rawClean = (parsedItem.name || '').toLowerCase().trim();
  const targetClean = CANONICAL_COMPOUND_SYNONYMS[rawClean] || rawClean;
  const normParsed = normalizeTaxonomyName(targetClean);
  const stemmedParsed = stemIngredientName(targetClean);
  const cleanedRawPhrase = parsedItem.raw ? cleanIngredientPhraseForAlias(parsedItem.raw) : '';
  const stemmedRawPhrase = cleanedRawPhrase ? stemIngredientName(cleanedRawPhrase) : '';

  let bestMatch = null, bestScore = 0;

  const matchesAliasCandidate = (aliasStr) => {
    if (!aliasStr) return 0;
    const normAl = normalizeTaxonomyName(aliasStr);
    const cleanedAl = cleanIngredientPhraseForAlias(aliasStr);
    const stemmedAl = stemIngredientName(cleanedAl || normAl);
    if (!normAl && !stemmedAl) return 0;

    if (
      (normAl && (normParsed === normAl || stemmedParsed === normAl || (cleanedRawPhrase && cleanedRawPhrase === normAl))) ||
      (cleanedAl && (normParsed === cleanedAl || stemmedParsed === cleanedAl || (cleanedRawPhrase && cleanedRawPhrase === cleanedAl))) ||
      (stemmedAl && (stemmedParsed === stemmedAl || normParsed === stemmedAl || (stemmedRawPhrase && stemmedRawPhrase === stemmedAl)))
    ) {
      return 1; // exact or stemmed match
    }

    const tokenTarget = stemmedAl || cleanedAl || normAl;
    if (tokenTarget.length >= 3 && normParsed.length >= 3) {
      const escapedAl = tokenTarget.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&');
      const regexAlInParsed = new RegExp('(^|\\s)' + escapedAl + '(?:s|es)?(\\s|$)', 'i');
      if (regexAlInParsed.test(normParsed) || regexAlInParsed.test(stemmedParsed)) {
        return 2; // alias contained in parsed phrase
      }
      const escapedParsed = (stemmedParsed || normParsed).replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&');
      if (escapedParsed.length >= 3) {
        const regexParsedInAl = new RegExp('(^|\\s)' + escapedParsed + '(?:s|es)?(\\s|$)', 'i');
        if (regexParsedInAl.test(tokenTarget) || regexParsedInAl.test(normAl)) {
          return 3; // parsed phrase contained in multi-word alias
        }
      }
    }
    return 0;
  };

  // Precompute all root-item names/stems so any sub-type sharing a name with any root item yields to the root item
  const allRootNormNames = new Set();
  const allRootStemNames = new Set();
  for (const ing of ingredients) {
    if (!ing) continue;
    const n = normalizeTaxonomyName((ing.name || '').trim());
    const st = stemIngredientName((ing.name || '').trim());
    if (n) allRootNormNames.add(n);
    if (st) allRootStemNames.add(st);
  }

  // Pass 1a: Exact normalized alias on any root item wins first
  for (const ing of ingredients) {
    if (!ing) continue;
    if ((Array.isArray(ing.aliases) ? ing.aliases : []).some(al => normalizeTaxonomyName(al) === normParsed)) {
      return { ...parsedItem, ingredientId: ing.id, subtypeId: null, matchedName: ing.name, matchedCategory: ing.category || 'General', isNewTaxonomyItem: false };
    }
  }

  // Pass 1b: Exact normalized alias on a sub-type (if the sub-type has the exact same name as its root item, promote to root item)
  for (const ing of ingredients) {
    if (!ing) continue;
    const normIng = normalizeTaxonomyName((ing.name || '').trim());
    const subtypes = Array.isArray(ing.subtypes) ? ing.subtypes : [];
    for (const sub of subtypes) {
      if ((Array.isArray(sub.aliases) ? sub.aliases : []).some(sal => normalizeTaxonomyName(sal) === normParsed)) {
        const normSub = normalizeTaxonomyName(sub.name);
        if (normSub && normIng && normSub === normIng) {
          return { ...parsedItem, ingredientId: ing.id, subtypeId: null, matchedName: ing.name, matchedCategory: ing.category || 'General', isNewTaxonomyItem: false };
        }
        return { ...parsedItem, ingredientId: ing.id, subtypeId: sub.id || sub.name, matchedName: `${sub.name} (${ing.name})`, matchedCategory: ing.category || 'General', isNewTaxonomyItem: false };
      }
    }
  }

  // Pass 2a: Exact normalized root-item name wins over any sub-type (eliminates array-order shadowing)
  for (const ing of ingredients) {
    if (!ing) continue;
    const normIng = normalizeTaxonomyName((ing.name || '').trim());
    if (normIng && normParsed === normIng) {
      return { ...parsedItem, ingredientId: ing.id, subtypeId: null, matchedName: ing.name, matchedCategory: ing.category || 'General', isNewTaxonomyItem: false };
    }
  }

  // Pass 2b: Exact normalized sub-type name (preserves distinct or plural sub-types like "Lemons" under "Lemon")
  for (const ing of ingredients) {
    if (!ing) continue;
    const subtypes = Array.isArray(ing.subtypes) ? ing.subtypes : [];
    for (const sub of subtypes) {
      const normSub = normalizeTaxonomyName(sub.name);
      if (normSub && normParsed === normSub) {
        return { ...parsedItem, ingredientId: ing.id, subtypeId: sub.id || sub.name, matchedName: `${sub.name} (${ing.name})`, matchedCategory: ing.category || 'General', isNewTaxonomyItem: false };
      }
    }
  }

  for (const ing of ingredients) {
    if (!ing) continue;
    const ingName = (ing.name || '').trim();
    const normIng = normalizeTaxonomyName(ingName), stemmedIng = stemIngredientName(ingName);

    (Array.isArray(ing.aliases) ? ing.aliases : []).forEach(al => {
      const mType = matchesAliasCandidate(al);
      if (mType === 1 && bestScore < 95) {
        bestScore = 95; bestMatch = { ing, subtype: null, name: ing.name };
      } else if (mType >= 2 && bestScore < 85) {
        bestScore = 85; bestMatch = { ing, subtype: null, name: ing.name };
      }
    });

    const subtypes = Array.isArray(ing.subtypes) ? ing.subtypes : [];
    for (const sub of subtypes) {
      const normSub = normalizeTaxonomyName(sub.name), stemmedSub = stemIngredientName(sub.name);
      const isSameAsRoot = Boolean((normSub && allRootNormNames.has(normSub)) || (stemmedSub && allRootStemNames.has(stemmedSub)));
      const subStemScore = isSameAsRoot ? 87 : 90;
      if (stemmedSub && (stemmedParsed === stemmedSub || normParsed === stemmedSub) && bestScore < subStemScore) {
        bestScore = subStemScore; bestMatch = { ing, subtype: sub, name: `${sub.name} (${ing.name})` };
      }
      (Array.isArray(sub.aliases) ? sub.aliases : []).forEach(sal => {
        const mType = matchesAliasCandidate(sal);
        if (isSameAsRoot && normSub === normIng) {
          // Promote stale identical-name sub-type aliases to the root item
          if (mType === 1 && bestScore < 95) {
            bestScore = 95; bestMatch = { ing, subtype: null, name: ing.name };
          } else if (mType >= 2 && bestScore < 85) {
            bestScore = 85; bestMatch = { ing, subtype: null, name: ing.name };
          }
        } else {
          if (mType === 1 && bestScore < 96) {
            bestScore = 96; bestMatch = { ing, subtype: sub, name: `${sub.name} (${ing.name})` };
          } else if (mType >= 2 && bestScore < 87) {
            bestScore = 87; bestMatch = { ing, subtype: sub, name: `${sub.name} (${ing.name})` };
          }
        }
      });
    }

    if (stemmedIng && (stemmedParsed === stemmedIng || normParsed === stemmedIng) && bestScore < 88) {
      bestScore = 88; bestMatch = { ing, subtype: null, name: ing.name };
    }

    for (const sub of subtypes) {
      const normSub = normalizeTaxonomyName(sub.name), stemmedSub = stemIngredientName(sub.name);
      const isSameAsRoot = Boolean((normSub && allRootNormNames.has(normSub)) || (stemmedSub && allRootStemNames.has(stemmedSub)));
      const subBaseScore = isSameAsRoot ? 69 : 75;
      if (normSub.length >= 3) {
        const regex = new RegExp('(^|\\s)' + normSub.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&') + '(?:s|es)?(\\s|$)', 'i');
        if ((regex.test(normParsed) || regex.test(stemmedParsed)) && (subBaseScore + normSub.length > bestScore)) {
          bestScore = subBaseScore + normSub.length; bestMatch = { ing, subtype: sub, name: `${sub.name} (${ing.name})` };
        }
      }
    }

    if (normIng.length >= 3) {
      const regex = new RegExp('(^|\\s)' + normIng.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&') + '(?:s|es)?(\\s|$)', 'i');
      if ((regex.test(normParsed) || regex.test(stemmedParsed)) && (70 + normIng.length > bestScore)) {
        bestScore = 70 + normIng.length; bestMatch = { ing, subtype: null, name: ing.name };
      } else if (normParsed.length >= 3) {
        const pRegex = new RegExp('(^|\\s)' + normParsed.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&') + '(?:s|es)?(\\s|$)', 'i');
        if (pRegex.test(normIng) && (65 + normParsed.length > bestScore)) {
          bestScore = 65 + normParsed.length; bestMatch = { ing, subtype: null, name: ing.name };
        }
      }
    }
  }

  if (bestMatch && bestScore >= 65) {
    return { ...parsedItem, ingredientId: bestMatch.ing.id, subtypeId: bestMatch.subtype?.id || bestMatch.subtype?.name || null, matchedName: bestMatch.name, matchedCategory: bestMatch.ing.category || 'General', isNewTaxonomyItem: false };
  }

  return { ...parsedItem, ingredientId: null, subtypeId: null, matchedName: parsedItem.name, matchedCategory: 'Store Cupboard', isNewTaxonomyItem: true };
}
