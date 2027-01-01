/**
 * src/services/RecipeAiParserService.js
 * Client-side free-tier Google AI Studio (Gemini Flash) multimodal recipe parser.
 * Zero backend, zero npm runtime deps; uses strict responseSchema JSON output and
 * delegates final abstract Pantry taxonomy binding to RecipeIngredientParser.
 */

import { getState } from '../store/store.js';
import { toTitleCase, parseIngredientString, detectZestedCitrus, normalizeBritishEnglishIngredient, matchIngredientTaxonomy } from './RecipeIngredientParser.js';
import { convertToStrictUnit } from './UnitConversionService.js';

export const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';

export const RECIPE_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    title: { type: 'STRING', description: 'Clean recipe title in title case' },
    servings: { type: 'INTEGER', description: 'Number of servings/portions (null or 0 if not stated)' },
    prepMinutes: { type: 'INTEGER', description: 'Total prep time in minutes, or 0 if not stated' },
    cookMinutes: { type: 'INTEGER', description: 'Total cook time in minutes, or 0 if not stated' },
    sourceType: { type: 'STRING', description: 'One of: online, book, or empty string' },
    sourceUrl: { type: 'STRING', description: 'Recipe URL if present in input, else empty string' },
    sourceBook: { type: 'STRING', description: 'Cookbook title if visible/stated, else empty string' },
    sourcePage: { type: 'STRING', description: 'Page number if visible/stated, else empty string' },
    notes: { type: 'STRING', description: 'Optional chef tips or serving notes' },
    mealSuitability: {
      type: 'ARRAY',
      items: { type: 'STRING' },
      description: 'Subset of Breakfast, Lunch, Dinner, Snacking'
    },
    ingredientSections: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          sectionTitle: { type: 'STRING', description: 'Section name e.g. Main Ingredients, For the Sauce' },
          ingredients: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                raw: { type: 'STRING', description: 'Original ingredient line as written' },
                qty: { type: 'NUMBER', description: 'Numeric quantity (metric preferred if dual units like 200g / 7oz)' },
                unit: { type: 'STRING', description: 'Unit e.g. g, ml, tbsp, tsp, qty, tin, clove' },
                name: { type: 'STRING', description: 'Clean canonical ingredient name without quantities or prep verbs' }
              },
              required: ['raw', 'name']
            }
          }
        },
        required: ['sectionTitle', 'ingredients']
      }
    },
    methodSteps: {
      type: 'ARRAY',
      items: { type: 'STRING' },
      description: 'Ordered cooking steps as clear paragraphs (combine overly fragmented >10-step methods into ~6-7 balanced steps without losing any detail)'
    }
  },
  required: ['title', 'ingredientSections', 'methodSteps']
};

export function getAiImportConfig(stateOverride = null) {
  const state = stateOverride || (typeof getState === 'function' ? getState() : {}) || {};
  const aiPrefs = state?.preferences?.ai || state?.userPrefs?.ai || {};
  const fallbackModel = (typeof window !== 'undefined' && window.PLATEPLAN_FIREBASE?.aiModel) || DEFAULT_GEMINI_MODEL;
  return {
    apiKey: String(aiPrefs.geminiApiKey || '').trim(),
    model: String(aiPrefs.geminiModel || fallbackModel).trim() || DEFAULT_GEMINI_MODEL
  };
}

function minsToTimeObj(mins) {
  const n = Number(mins);
  if (!Number.isFinite(n) || n <= 0) return null;
  return { hours: Math.floor(n / 60), minutes: Math.round(n % 60) };
}

function normalizeMealSuitability(rawArr) {
  const valid = new Map([
    ['breakfast', 'Breakfast'],
    ['lunch', 'Lunch'],
    ['dinner', 'Dinner'],
    ['snack', 'Snacking'],
    ['snacking', 'Snacking']
  ]);
  const out = [];
  (Array.isArray(rawArr) ? rawArr : []).forEach(v => {
    const mapped = valid.get(String(v || '').toLowerCase().trim());
    if (mapped && !out.includes(mapped)) out.push(mapped);
  });
  return out.length > 0 ? out : ['Dinner'];
}

function buildPantryVocabularyDigest(ingredientsBank = []) {
  if (!Array.isArray(ingredientsBank) || ingredientsBank.length === 0) return '';
  const names = [];
  const seen = new Set();
  for (const item of ingredientsBank) {
    const n = String(item?.name || '').trim();
    if (!n) continue;
    const key = n.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    names.push(n);
    if (names.length >= 300) break;
  }
  return names.join(', ');
}

function normalizeGeminiRecipeOutput(data, ingredientsBank = [], sourceHint = '') {
  if (!data || typeof data !== 'object') return null;

  const rawSections = Array.isArray(data.ingredientSections) ? data.ingredientSections : [];
  const ingredientSections = [];
  const flatIngredients = [];

  const allRawLines = rawSections.flatMap(sec =>
    (Array.isArray(sec?.ingredients) ? sec.ingredients : [])
      .filter(Boolean)
      .map(item => String(item.raw || `${item.qty || ''} ${item.unit || ''} ${item.name || ''}`).trim())
      .filter(Boolean)
  );
  const zestedCitrus = detectZestedCitrus(allRawLines);

  for (const sec of rawSections) {
    const sectionTitle = String(sec?.sectionTitle || 'Main Ingredients').trim() || 'Main Ingredients';
    const rawItems = Array.isArray(sec?.ingredients) ? sec.ingredients : [];
    const parsedItems = [];

    for (const item of rawItems) {
      if (!item) continue;
      const rawLine = String(item.raw || `${item.qty || ''} ${item.unit || ''} ${item.name || ''}`).trim();
      if (!rawLine) continue;

      // Run PlatePlan's canonical parser first so units stay strictly g/ml/qty (never raw tbsp/clove/cup)
      const syntheticLine = `${item.qty || ''} ${item.unit || ''} ${item.name || ''}`.trim();
      const baseParsed = parseIngredientString(rawLine, { zestedCitrus }) || parseIngredientString(syntheticLine, { zestedCitrus }) || {
        raw: rawLine,
        name: String(item.name || rawLine).trim(),
        qty: Number(item.qty) || 1,
        unit: 'qty'
      };

      if (!baseParsed.isCitrusHandled && item.name && String(item.name).trim()) {
        baseParsed.name = toTitleCase(normalizeBritishEnglishIngredient(String(item.name).trim()));
      }
      // Enforce strict canonical unit (g, ml, or qty) so Step 2 dropdowns never silently corrupt tbsp/clove/cup to g
      const strict = convertToStrictUnit(baseParsed.qty, baseParsed.unit, baseParsed.name);
      if (strict && strict.unit) {
        baseParsed.qty = strict.qty;
        baseParsed.unit = strict.unit;
      } else if (!['g', 'ml', 'qty'].includes(baseParsed.unit)) {
        baseParsed.unit = 'qty';
      }
      baseParsed.raw = rawLine;

      // Always resolve abstract taxonomy deterministically (never trust AI for IDs or productIds)
      const matched = matchIngredientTaxonomy(baseParsed, ingredientsBank);
      delete matched.productId;
      parsedItems.push(matched);
      flatIngredients.push(matched);
    }

    if (parsedItems.length > 0) {
      ingredientSections.push({ sectionTitle, ingredients: parsedItems });
    }
  }

  const methodSteps = (Array.isArray(data.methodSteps) ? data.methodSteps : [])
    .map(s => String(s || '').replace(/^\d+[\.\)]\s*/, '').trim())
    .filter(Boolean);

  const rawSourceType = String(data.sourceType || '').toLowerCase().trim();
  const sourceUrl = String(data.sourceUrl || '').trim();
  const sourceBook = String(data.sourceBook || '').trim();
  const sourcePage = String(data.sourcePage || '').trim();
  let sourceType = '';
  if (rawSourceType === 'online' || sourceUrl) sourceType = 'online';
  else if (rawSourceType === 'book' || sourceBook || sourcePage || sourceHint === 'book') sourceType = 'book';

  const servesNum = parseInt(data.servings, 10);

  const mealSuitability = normalizeMealSuitability(data.mealSuitability);
  const mealTypes = mealSuitability.map(t => String(t).toLowerCase());
  return {
    title: toTitleCase(String(data.title || 'Imported Recipe').trim()),
    servings: Number.isFinite(servesNum) && servesNum > 0 ? servesNum : null,
    prepTime: minsToTimeObj(data.prepMinutes),
    cookTime: minsToTimeObj(data.cookMinutes),
    sourceType,
    sourceUrl,
    sourceBook,
    sourcePage,
    notes: String(data.notes || '').trim(),
    mealSuitability,
    types: mealTypes,
    mealType: mealTypes[0] || 'dinner',
    ingredientSections: ingredientSections.length > 0
      ? ingredientSections
      : [{ sectionTitle: 'Main Ingredients', ingredients: [] }],
    ingredients: flatIngredients,
    instructions: methodSteps,
    methodSteps,
    _parsedBy: 'gemini-ai'
  };
}

/**
 * Calls Google AI Studio Gemini Flash (free tier compatible) with strict JSON schema
 * to parse messy pasted text, TikTok/Instagram captions, or 1-2 cookbook page photos.
 */
export async function parseRecipeWithGemini({
  text = '',
  images = [],
  ingredientsBank = [],
  sourceHint = '',
  apiKey: apiKeyOverride,
  model: modelOverride,
  signal
} = {}) {
  const cfg = getAiImportConfig();
  const apiKey = String(apiKeyOverride ?? cfg.apiKey ?? '').trim();
  const model = String(modelOverride ?? cfg.model ?? DEFAULT_GEMINI_MODEL).trim() || DEFAULT_GEMINI_MODEL;

  if (!apiKey) {
    return {
      ok: false,
      errorCode: 'NO_API_KEY',
      message: 'No free Gemini API key configured in Settings.'
    };
  }

  const trimmedText = String(text || '').trim();
  const safeImages = Array.isArray(images) ? images.slice(0, 2).filter(img => img && img.base64) : [];
  if (!trimmedText && safeImages.length === 0) {
    return {
      ok: false,
      errorCode: 'EMPTY_INPUT',
      message: 'Provide recipe text or at least one photo to parse.'
    };
  }

  const pantryVocab = buildPantryVocabularyDigest(ingredientsBank);
  const systemInstruction = [
    'You are a precision culinary recipe extractor for a UK meal-planning app (PlatePlan).',
    'Extract the recipe accurately into the required JSON schema. Never invent ingredients or quantities not present in the input.',
    'Prefer metric units (g, ml) when dual units appear (e.g., "200g / 7oz" -> qty: 200, unit: "g").',
    'For unmeasured salt and black pepper seasoning lines, omit them unless an explicit measurement (e.g. 1 tsp salt) is given.',
    'Keep prepMinutes and cookMinutes as 0 if not explicitly stated.',
    'If the recipe has more than 10 method steps, merge adjacent short steps verbatim into 6-7 balanced steps without losing any text.',
    pantryVocab ? `Prefer matching canonical ingredient names from the household Pantry when applicable: ${pantryVocab}.` : ''
  ].filter(Boolean).join(' ');

  const parts = [];
  if (trimmedText) {
    parts.push({ text: `Extract this recipe:\n\n${trimmedText.slice(0, 24000)}` });
  } else {
    parts.push({ text: 'Extract the complete recipe (title, servings, times, ingredient sections, and method steps) from these cookbook/recipe photos.' });
  }
  for (const img of safeImages) {
    parts.push({
      inline_data: {
        mime_type: img.mimeType || 'image/jpeg',
        data: img.base64
      }
    });
  }

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify({
        system_instruction: { parts: [{ text: systemInstruction }] },
        contents: [{ role: 'user', parts }],
        generationConfig: {
          temperature: 0.1,
          responseMimeType: 'application/json',
          responseSchema: RECIPE_RESPONSE_SCHEMA
        }
      })
    });

    if (!res.ok) {
      if (res.status === 429) {
        return { ok: false, errorCode: 'QUOTA_EXCEEDED', message: 'Free Gemini rate limit reached — fell back to local parsing.' };
      }
      if (res.status === 400 || res.status === 401 || res.status === 403) {
        return { ok: false, errorCode: 'INVALID_KEY', message: 'Gemini API key or model rejected (check Settings).' };
      }
      return { ok: false, errorCode: 'API_ERROR', message: `Gemini request failed (HTTP ${res.status}).` };
    }

    const payload = await res.json();
    const rawJsonText = payload?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    if (!rawJsonText) {
      return { ok: false, errorCode: 'EMPTY_RESPONSE', message: 'Gemini returned an empty response.' };
    }

    const parsedJson = JSON.parse(rawJsonText);
    const recipe = normalizeGeminiRecipeOutput(parsedJson, ingredientsBank, sourceHint || (safeImages.length > 0 ? 'book' : ''));
    if (!recipe || (recipe.ingredients.length === 0 && recipe.methodSteps.length === 0)) {
      return { ok: false, errorCode: 'PARSE_FAILED', message: 'Gemini could not extract a valid recipe.' };
    }

    return { ok: true, recipe };
  } catch (err) {
    if (err?.name === 'AbortError') {
      return { ok: false, errorCode: 'ABORTED', message: 'AI parsing cancelled.' };
    }
    return { ok: false, errorCode: 'NETWORK_ERROR', message: 'Network error contacting Gemini — fell back to local parsing.' };
  }
}

/**
 * Lightweight key verification for the Settings "Test Connection" button.
 */
export async function testGeminiApiKey(apiKey, model = DEFAULT_GEMINI_MODEL) {
  const key = String(apiKey || '').trim();
  const mod = String(model || DEFAULT_GEMINI_MODEL).trim() || DEFAULT_GEMINI_MODEL;
  if (!key) return { ok: false, message: 'Enter a Google AI Studio API key first.' };

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(mod)}:generateContent?key=${encodeURIComponent(key)}`;
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: 'Reply with OK' }] }],
        generationConfig: { maxOutputTokens: 8, temperature: 0 }
      })
    });
    if (res.ok) return { ok: true, message: `Connected to ${mod} successfully.` };
    if (res.status === 429) return { ok: false, message: 'Key is valid, but free-tier rate limit is temporarily reached. Try again in a minute.' };
    if (res.status === 404) return { ok: false, message: `Model "${mod}" not found. Try a current free Flash model name.` };
    return { ok: false, message: `API key check failed (HTTP ${res.status}). Check your key and model name.` };
  } catch (_err) {
    return { ok: false, message: 'Network error testing Gemini API key.' };
  }
}

/**
 * Client-side canvas downscaler for mobile cookbook photos (keeps payloads fast and lightweight).
 */
export function downscaleImageFileToBase64(file, maxDim = 1600, quality = 0.82) {
  return new Promise((resolve, reject) => {
    if (!file) return reject(new Error('No image file provided'));
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed reading image file'));
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      if (typeof Image === 'undefined' || typeof document === 'undefined') {
        const base64 = dataUrl.split(',')[1] || '';
        return resolve({ base64, mimeType: file.type || 'image/jpeg', previewUrl: dataUrl, name: file.name || 'photo.jpg' });
      }
      const img = new Image();
      img.onerror = () => {
        const base64 = dataUrl.split(',')[1] || '';
        resolve({ base64, mimeType: file.type || 'image/jpeg', previewUrl: dataUrl, name: file.name || 'photo.jpg' });
      };
      img.onload = () => {
        const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          const base64 = dataUrl.split(',')[1] || '';
          return resolve({ base64, mimeType: file.type || 'image/jpeg', previewUrl: dataUrl, name: file.name || 'photo.jpg' });
        }
        ctx.drawImage(img, 0, 0, w, h);
        const outUrl = canvas.toDataURL('image/jpeg', quality);
        resolve({
          base64: outUrl.split(',')[1] || '',
          mimeType: 'image/jpeg',
          previewUrl: outUrl,
          name: file.name || 'photo.jpg'
        });
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  });
}
