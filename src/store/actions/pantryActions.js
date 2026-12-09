/**
 * src/store/actions/pantryActions.js (v3.38.55)
 * Domain-specific store mutations and actions for Ingredients, Products, Categories, and Preferences.
 * Binds directly to the reactive central state object and cacheSlice.
 */

import { state, dispatchStateEvent } from '../coreState.js';
import { saveStateCache } from '../cacheSlice.js';
import { setIngredients as setPantryIngredients, setProducts as setPantryProducts, setCategories as setPantryCategories } from '../pantryStore.js';
import { bumpSolverCatalogEpoch, bumpSolverPrefsEpoch } from '../../services/RecipeProductSolver.js';

export function setIngredients(newIngredients) {
  setPantryIngredients(newIngredients);
  state.ingredients = Array.isArray(newIngredients) ? newIngredients : [];
  state.rootItems = state.ingredients;
  bumpSolverCatalogEpoch();
  saveStateCache(state);
  dispatchStateEvent('plateplan:state:ingredients', state.ingredients);
  dispatchStateEvent('plateplan:state:root-items', state.rootItems);
}

export function setRootItems(newRootItems) {
  setIngredients(newRootItems);
}

export function setProducts(newProducts) {
  setPantryProducts(newProducts);
  state.products = Array.isArray(newProducts) ? newProducts : [];
  bumpSolverCatalogEpoch();
  saveStateCache(state);
  dispatchStateEvent('plateplan:state:products', state.products);
}

export function setCategories(newCategories) {
  setPantryCategories(newCategories);
  state.categories = Array.isArray(newCategories) ? newCategories : [];
  bumpSolverCatalogEpoch();
  saveStateCache(state);
  dispatchStateEvent('plateplan:state:categories', state.categories);
}

export function updateIngredientInStore(ingredient) {
  if (!ingredient || !ingredient.id) return;
  const index = state.ingredients.findIndex(i => i.id === ingredient.id);
  if (index !== -1) {
    state.ingredients[index] = { ...state.ingredients[index], ...ingredient };
  } else {
    state.ingredients.push(ingredient);
  }
  bumpSolverCatalogEpoch();
  saveStateCache(state);
  dispatchStateEvent('plateplan:state:ingredients', state.ingredients);
}

export function removeIngredientFromStore(ingredientId) {
  if (!ingredientId) return;
  state.ingredients = state.ingredients.filter(i => i.id !== ingredientId);
  bumpSolverCatalogEpoch();
  saveStateCache(state);
  dispatchStateEvent('plateplan:state:ingredients', state.ingredients);
}

export function sanitizePreferences(rawPreferences) {
  if (!rawPreferences || typeof rawPreferences !== 'object') return {};

  const cloned = JSON.parse(JSON.stringify(rawPreferences));
  // Flatten legacy nested userPrefs before dropping the nested wrapper so no user data is lost.
  const nestedUserPrefs = (cloned.userPrefs && typeof cloned.userPrefs === 'object') ? cloned.userPrefs : null;
  const cleaned = nestedUserPrefs ? { ...nestedUserPrefs, ...cloned } : cloned;

  delete cleaned.planHistory;
  delete cleaned.ingredientGroups;
  delete cleaned.ingredientFamilies;
  delete cleaned.userPrefs;
  delete cleaned.preferences;
  delete cleaned.theme;
  if (cleaned.settings && typeof cleaned.settings === 'object') {
    delete cleaned.settings.theme;
  }
  if (!Array.isArray(cleaned.favouriteVariantIds) && Array.isArray(cleaned.favoriteVariantIds)) {
    cleaned.favouriteVariantIds = cleaned.favoriteVariantIds;
  }

  const keysToPurge = ['snapshots', 'history', 'cache', 'recipeSnapshots', 'ingredientCache', 'productCache', 'advisoryLogs'];
  const deepClean = (obj) => {
    if (!obj || typeof obj !== 'object') return;
    keysToPurge.forEach(k => delete obj[k]);
    Object.keys(obj).forEach(key => {
      const lowerKey = key.toLowerCase();
      if (keysToPurge.includes(key) || lowerKey.includes('cache') || lowerKey.includes('snapshot') || lowerKey.includes('log')) {
        delete obj[key];
      } else if (obj[key] && typeof obj[key] === 'object') {
        deepClean(obj[key]);
      }
    });
  };
  deepClean(cleaned);

  return cleaned;
}

export function setPreferences(newPreferences) {
  const safe = sanitizePreferences(newPreferences);
  state.preferences = safe || {};
  state.userPrefs = state.preferences;
  state.settings = (safe && safe.settings && typeof safe.settings === 'object') ? safe.settings : (state.settings || {});
  bumpSolverPrefsEpoch();
  saveStateCache(state);
  dispatchStateEvent('plateplan:state:preferences', state.preferences);
}

export async function learnIngredientAlias(ingredientId, rawString, subtypeId = null) {
  if (!ingredientId || !rawString) return;
  const ingredientsList = state.ingredients.length > 0 ? state.ingredients : [];
  const ing = ingredientsList.find(i => String(i.id) === String(ingredientId));
  if (!ing) return;

  let cleanAlias = '';
  try {
    const { cleanIngredientPhraseForAlias } = await import('../../services/RecipeIngredientParser.js');
    cleanAlias = String(cleanIngredientPhraseForAlias(rawString) || '').trim().toLowerCase();
  } catch (_) {
    cleanAlias = String(rawString)
      .trim()
      .toLowerCase()
      .replace(/^[\d\s\/\.\-\u00BC-\u00BE\u2150-\u215E]+(?:x\s*)?(?:g|kg|ml|l|oz|lb|tbsp|tsp|cup|cups|scoop|scoops|pinch|can|cans|tin|tins|clove|cloves|slice|slices|pack|packs|bunch|bunches)?\s+(?:of\s+)?/i, '')
      .split(',')[0]
      .replace(/\(.*?\)/g, '')
      .trim()
      .toLowerCase();
  }
  if (!cleanAlias || cleanAlias.length < 2 || /^\d+$/.test(cleanAlias)) return;

  let targetDoc = ing;
  if (subtypeId && Array.isArray(ing.subtypes)) {
    const sub = ing.subtypes.find(s => String(s.id) === String(subtypeId) || String(s.name).toLowerCase() === String(subtypeId).toLowerCase());
    if (sub) targetDoc = sub;
  }

  const targetOwnName = String(targetDoc.name || '').trim().toLowerCase();
  const rootOwnName = String(ing.name || '').trim().toLowerCase();
  const hasCompetingNode = Array.isArray(ing.subtypes) && ing.subtypes.some(sub => {
    const subOwn = String(sub.name || '').trim().toLowerCase();
    return subOwn === cleanAlias || subOwn === rootOwnName || (subOwn.replace(/s$/, '') === rootOwnName.replace(/s$/, ''));
  });
  if (!hasCompetingNode && (cleanAlias === targetOwnName || (!subtypeId && cleanAlias === rootOwnName))) return;

  let removedFromSibling = false;
  if (subtypeId) {
    if (Array.isArray(ing.aliases)) {
      const next = ing.aliases.filter(a => String(a).trim().toLowerCase() !== cleanAlias);
      if (next.length !== ing.aliases.length) { ing.aliases = next; removedFromSibling = true; }
    }
  }
  if (Array.isArray(ing.subtypes)) {
    ing.subtypes.forEach(sub => {
      if (sub !== targetDoc && Array.isArray(sub.aliases)) {
        const next = sub.aliases.filter(a => String(a).trim().toLowerCase() !== cleanAlias);
        if (next.length !== sub.aliases.length) { sub.aliases = next; removedFromSibling = true; }
      }
    });
  }

  if (!Array.isArray(targetDoc.aliases)) targetDoc.aliases = [];
  const lowerAliases = targetDoc.aliases.map(a => String(a).toLowerCase());

  if (!lowerAliases.includes(cleanAlias) || removedFromSibling) {
    if (!lowerAliases.includes(cleanAlias)) targetDoc.aliases.push(cleanAlias);
    if (!state.ingredients.includes(ing)) state.ingredients.push(ing);
    saveStateCache(state);
    dispatchStateEvent('plateplan:state:ingredients', state.ingredients);

    try {
      const { saveRootItem: saveIngredient } = await import('../../services/PantryTaxonomyService.js');
      await saveIngredient(ing);
    } catch (err) {
      console.warn('[Store] Failed to persist learned ingredient alias:', err);
    }
  }
}
