/**
 * scripts/test_section1_preferences_and_writers.js
 * Regression tests for Section 1:
 * - AE1: mealPlanSettings (minFitScore, maxFitScore, mealRepeatCadence) survive sanitizePreferences & whitelistPreferences
 * - AE2: favouriteVariantIds, exclusions, dietary flags survive whitelistPreferences; theme is excluded from Firestore payload
 * - AE3: prepareRecipeForFirestore and prepareIngredientForFirestore strip undefined, legacy macros, and productId
 */
import assert from 'node:assert/strict';

global.window = global.window || {
  localStorage: {
    _data: {},
    getItem(k) { return this._data[k] ?? null; },
    setItem(k, v) { this._data[k] = String(v); },
    removeItem(k) { delete this._data[k]; }
  },
  dispatchEvent() {}
};
global.localStorage = global.window.localStorage;
global.document = global.document || { dispatchEvent() {} };

const { whitelistPreferences } = await import('../src/services/PreferenceRepository.js');
const { sanitizePreferences, setPreferences } = await import('../src/store/actions/pantryActions.js');
const { getState } = await import('../src/store/coreState.js');
const { prepareRecipeForFirestore } = await import('../src/services/RecipeFirestoreRepository.js');
const { prepareIngredientForFirestore } = await import('../src/services/PantryTaxonomyService.js');

// AE1: Planner defaults survive sanitizePreferences -> setPreferences -> whitelistPreferences
{
  const inputPrefs = {
    mealPlanSettings: {
      minFitScore: 80,
      maxFitScore: 98,
      mealRepeatCadence: { breakfast: 4, lunch: 2, dinner: 1 }
    }
  };
  const sanitized = sanitizePreferences(inputPrefs);
  assert.deepEqual(sanitized.mealPlanSettings, inputPrefs.mealPlanSettings, 'sanitizePreferences must preserve mealPlanSettings');

  setPreferences(inputPrefs);
  const st = getState();
  assert.equal(st.preferences.mealPlanSettings.minFitScore, 80);
  assert.equal(st.preferences.mealPlanSettings.maxFitScore, 98);
  assert.deepEqual(st.preferences.mealPlanSettings.mealRepeatCadence, { breakfast: 4, lunch: 2, dinner: 1 });
  assert.strictEqual(st.userPrefs, st.preferences, 'userPrefs must alias canonical state.preferences');

  const whitelisted = whitelistPreferences(st.preferences);
  assert.deepEqual(whitelisted.mealPlanSettings, inputPrefs.mealPlanSettings, 'whitelistPreferences must preserve mealPlanSettings');
}

// AE2: Favourites, exclusions, dietary flags preserved; theme excluded from cloud payload; legacy userPrefs flattened
{
  const raw = {
    theme: 'dark',
    settings: { theme: 'dark', autoDefaultStrategy: 'highest_protein_per_kcal' },
    favouriteVariantIds: ['rec1_original', 'rec2_enhanced'],
    exclusions: { shared: [{ name: 'Peanuts' }] },
    diet: 'vegetarian',
    glutenFree: true,
    dairyFree: false,
    nutFree: true,
    macroTargets: { elliott: { kcal: 2400 } },
    fallbackProducts: [{ id: 'p1' }],
    userPrefs: {
      activeView: 'planner'
    }
  };

  const sanitized = sanitizePreferences(raw);
  assert.equal(sanitized.theme, undefined, 'sanitizePreferences must strip top-level theme');
  assert.equal(sanitized.settings.theme, undefined, 'sanitizePreferences must strip settings.theme');
  assert.equal(sanitized.activeView, 'planner', 'sanitizePreferences must flatten legacy nested userPrefs before deleting wrapper');
  assert.equal(sanitized.userPrefs, undefined, 'sanitizePreferences must delete nested userPrefs wrapper');

  const whitelisted = whitelistPreferences(raw);
  assert.equal(whitelisted.theme, undefined, 'whitelistPreferences must exclude top-level theme');
  assert.equal(whitelisted.settings.theme, undefined, 'whitelistPreferences must exclude settings.theme');
  assert.equal(whitelisted.settings.autoDefaultStrategy, 'highest_protein_per_kcal');
  assert.deepEqual(whitelisted.favouriteVariantIds, ['rec1_original', 'rec2_enhanced']);
  assert.deepEqual(whitelisted.exclusions, { shared: [{ name: 'Peanuts' }] });
  assert.equal(whitelisted.diet, 'vegetarian');
  assert.equal(whitelisted.glutenFree, true);
  assert.equal(whitelisted.dairyFree, false);
  assert.equal(whitelisted.nutFree, true);
  assert.deepEqual(whitelisted.macroTargets, { elliott: { kcal: 2400 } });
  assert.deepEqual(whitelisted.fallbackProducts, [{ id: 'p1' }]);
}

// AE3: prepareRecipeForFirestore strips id, undefined, legacy flat macros, and productId on original & enhanced ingredients
{
  const dirtyRecipe = {
    id: 'rec-123',
    name: 'Test Chili',
    calories: 520,
    protein: 42,
    carbs: 48,
    fat: 14,
    notes: undefined,
    arbitraryUnused: undefined,
    ingredients: [
      { name: 'Black Beans', ingredientId: 'ing-1', productId: 'prod-stale', qty: 400, unit: 'g', extra: undefined }
    ],
    enhanced: {
      ingredients: [
        { name: 'Black Beans', ingredientId: 'ing-1', productId: 'prod-stale-2', qty: 400, unit: 'g' }
      ]
    }
  };

  const prepared = prepareRecipeForFirestore(dirtyRecipe, '2026-12-09T00:00:00.000Z');
  assert.equal(prepared.id, undefined, 'prepareRecipeForFirestore must delete id');
  assert.equal(prepared.schemaVersion, 2);
  assert.equal(prepared.updatedAt, '2026-12-09T00:00:00.000Z');
  assert.equal(prepared.calories, undefined, 'legacy flat calories must be removed');
  assert.equal(prepared.protein, undefined, 'legacy flat protein must be removed');
  assert.equal(prepared.macros.calories, 520);
  assert.equal(prepared.macros.protein, 42);
  assert.equal(prepared.notes, '', 'undefined notes must normalize to empty string for Firestore merge safety');
  assert.equal('arbitraryUnused' in prepared, false, 'arbitrary undefined top-level fields must be stripped');
  assert.equal('productId' in prepared.ingredients[0], false, 'productId must be stripped from recipe ingredients');
  assert.equal('extra' in prepared.ingredients[0], false, 'undefined nested fields must be stripped');
  assert.equal('productId' in prepared.enhanced.ingredients[0], false, 'productId must be stripped from enhanced ingredients');
}

// AE3b: prepareIngredientForFirestore strips id, ref, undefined, and enforces category SSOT
{
  const dirtyIng = {
    id: 'ing-99',
    ref: { internal: true },
    name: 'Greek Yogurt',
    category: 'Dairy',
    unusedField: undefined,
    subtypes: [{ id: 'sub-1', name: '0% Fat', badProp: undefined }]
  };
  const preparedIng = prepareIngredientForFirestore(dirtyIng, [], '2026-12-09T00:00:00.000Z');
  assert.equal(preparedIng.id, undefined, 'prepareIngredientForFirestore must delete id');
  assert.equal(preparedIng.ref, undefined, 'prepareIngredientForFirestore must delete ref');
  assert.equal(preparedIng.schemaVersion, 2);
  assert.equal(preparedIng.updatedAt, '2026-12-09T00:00:00.000Z');
  assert.equal('unusedField' in preparedIng, false, 'undefined top-level fields must be stripped');
  assert.equal('badProp' in preparedIng.subtypes[0], false, 'undefined nested subtype fields must be stripped');
}

console.log('✅ Section 1 preferences and sanitized writer tests passed!');
