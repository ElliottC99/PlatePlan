/**
 * scripts/test_section2_dynamic_macros_and_products.js
 * Regression tests for Section 2 (AC1–AC5):
 * - AC1: macroDrift & planDesync retired; Settings recalibration buttons removed
 * - AC2: No synthetic 450 kcal dummy macros; missing macros badge says "— kcal · Needs mapping"; unmapped recipes excluded from plan generation
 * - AC3: stripPlanPayload writes zero productSelections while preserving manual substitutions
 * - AC4: resolveDynamicProductForIngredient ranks dynamically by strategy regardless of stale isAutoDefault / defaultProductId
 * - AC5: Recipe Enhancement custom taxonomy swaps bind to Category / Root Item / Sub-type (no productId) and survive stripProductIdsFromIngredients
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

const { runAudit } = await import('../src/services/DataQualityScanner.js');
const { renderDietaryExclusionManager } = await import('../src/components/settings/DietaryExclusionManager.js');
const { parseSingleRecipeText } = await import('../src/services/RecipeParserService.js');
const { renderFitScoreBadge } = await import('../src/components/FitScoreBadge.js');
const { stripPlanPayload } = await import('../src/models/MealPlannerModel.js');
const { resolveDynamicProductForIngredient } = await import('../src/services/PantryTaxonomyService.js');
const { stripProductIdsFromIngredients } = await import('../src/services/RecipeFirestoreRepository.js');

// AC1: macroDrift & planDesync are always empty; Settings recalibration buttons are gone
{
  const audit = runAudit({
    recipes: [{ id: 'r1', name: 'Test Pasta', serves: 2, macros: { calories: 999, protein: 1 }, ingredients: [{ ingredientId: 'i1', qty: 100, unit: 'g' }] }],
    ingredients: [{ id: 'i1', name: 'Pasta', category: 'Grains' }],
    products: [{ id: 'p1', name: 'Tesco Pasta', ingredientId: 'i1', cal: 350, prot: 12, carb: 70, fat: 2, packWeight: 500, packUnit: 'g' }],
    currentPlan: { slots: { 1: { dinner: { recipeId: 'r1', cal: 120, prot: 5 } } } }
  });
  assert.equal(audit.macroDrift.length, 0, 'macroDrift must be retired');
  assert.equal(audit.planDesync.length, 0, 'planDesync must be retired');

  const settingsHtml = renderDietaryExclusionManager({}, {});
  assert.equal(settingsHtml.includes('btn-recalibrate-defaults'), false, 'Recalibrate Pantry Defaults button must be removed');
  assert.equal(settingsHtml.includes('btn-recalibrate-recipes'), false, 'Recalibrate Recipe Macros button must be removed');
}

// AC2: No synthetic 450 kcal dummy macros; missing macros badge says "— kcal · Needs mapping"
{
  const parsed = parseSingleRecipeText('Simple Salad\nIngredients:\n100g mystery leaf\nMethod:\n1. Toss.', []);
  assert.equal(parsed.macros, null, 'parseRawRecipeText must not stamp synthetic 450 kcal dummy macros');

  const badgeHtml = renderFitScoreBadge({ isMissingMacros: true, score: null }, 'dinner');
  assert.ok(badgeHtml.includes('— kcal · Needs mapping'), `Expected "— kcal · Needs mapping" badge, got: ${badgeHtml}`);
}

// AC3: stripPlanPayload drops productSelections while preserving manual substitutions
{
  const stripped = stripPlanPayload({
    days: 7,
    startDate: '2026-12-10',
    slots: { 1: { dinnerE: { id: 'r1', recipeId: 'r1' } } },
    substitutions: { '1_dinnerE:ing_1': { productId: 'p2', productName: 'Swap Prod' } },
    productSelections: { '1_dinnerE:ing_1': 'p1' }
  });
  assert.equal('productSelections' in stripped, false, 'stripPlanPayload must not persist productSelections');
  assert.equal(stripped.substitutions['1_dinnerE:ing_1'].productId, 'p2', 'Manual substitutions must be preserved');
}

// AC4: resolveDynamicProductForIngredient follows strategy dynamically, ignoring stale isAutoDefault & defaultProductId
{
  const ingredients = [{ id: 'ing_yog', name: 'Greek Yogurt', category: 'Dairy', defaultProductId: 'p_stale' }];
  const products = [
    { id: 'p_stale', name: 'Full Fat Yogurt', ingredientId: 'ing_yog', cal: 130, prot: 5, price: 2.5, packWeight: 500, isAutoDefault: true },
    { id: 'p_lean', name: '0% Fat Yogurt', ingredientId: 'ing_yog', cal: 54, prot: 10, price: 1.8, packWeight: 500, isAutoDefault: false }
  ];

  const byProteinDensity = resolveDynamicProductForIngredient(
    { ingredientId: 'ing_yog' },
    { products, ingredients, preferences: { autoDefaultStrategy: 'highest_protein_per_kcal' } }
  );
  assert.equal(byProteinDensity?.id, 'p_lean', 'Strategy highest_protein_per_kcal must pick lean yogurt despite stale isAutoDefault/defaultProductId');

  const byLowestPrice = resolveDynamicProductForIngredient(
    { ingredientId: 'ing_yog' },
    { products, ingredients, preferences: { autoDefaultStrategy: 'lowest_absolute_price' } }
  );
  assert.equal(byLowestPrice?.id, 'p_lean', 'Strategy lowest_absolute_price must pick £1.80 yogurt dynamically');
}

// AC5: Sectioned recipe custom taxonomy swap in buildEnhancedRecipePayload strips productId and preserves Category/Root/Sub-type
{
  const { buildEnhancedRecipePayload } = await import('../src/services/RecipeEnhancementService.js');
  const origSectioned = {
    id: 'r_sec',
    name: 'Creamy Curry',
    servings: 2,
    ingredientSections: [{
      sectionTitle: 'Sauce',
      ingredients: [
        { id: 'l1', name: 'Full-Fat Yogurt', ingredientId: 'ing_old', subtypeId: 'sub_old', productId: 'p_stale', qty: 200, unit: 'g' }
      ]
    }],
    ingredients: [
      { id: 'l1', name: 'Full-Fat Yogurt', ingredientId: 'ing_old', subtypeId: 'sub_old', productId: 'p_stale', qty: 200, unit: 'g' }
    ]
  };
  const customSwapAdj = {
    id: 'custom_swap_1',
    type: 'swap',
    active: true,
    isCustom: true,
    ingredientName: 'Full-Fat Yogurt',
    swapTo: 'Dairy',
    postTaxonomy: { ingredientId: null, subtypeId: null, subtype: null, category: 'Dairy', categoryId: 'Dairy', isCategoryDefault: true },
    label: 'Custom Swap (Category): Full-Fat Yogurt ➔ Dairy'
  };
  const payload = buildEnhancedRecipePayload(origSectioned, origSectioned.ingredients, 2, [customSwapAdj]);
  const swappedLine = payload.ingredientSections[0].ingredients[0];
  assert.equal(swappedLine.name, 'Dairy');
  assert.equal('productId' in swappedLine, false, 'productId must be stripped on custom taxonomy swap');
  assert.equal(swappedLine.ingredientId, null, 'stale ingredientId must be cleared when swapping to Category');
  assert.equal(swappedLine.subtypeId, null, 'stale subtypeId must be cleared when swapping to Category');
  assert.equal(swappedLine.categoryId, 'Dairy');
  assert.equal(swappedLine.isCategoryDefault, true);

  const stripped = stripProductIdsFromIngredients({ id: 'r_sec', enhanced: payload });
  assert.equal(stripped.enhanced.ingredientSections[0].ingredients[0].categoryId, 'Dairy');
}

// AC4b: solveOptimalRecipeProducts baseline respects active strategy even when stale isAutoDefault / defaultProductId exists
{
  const { solveOptimalRecipeProducts } = await import('../src/services/RecipeProductSolver.js');
  const ingredients = [{ id: 'ing_yog', name: 'Greek Yogurt', category: 'Dairy', defaultProductId: 'p_stale' }];
  const products = [
    { id: 'p_stale', name: 'Full Fat Yogurt', ingredientId: 'ing_yog', cal: 130, prot: 5, price: 2.5, packWeight: 500, isAutoDefault: true },
    { id: 'p_lean', name: '0% Fat Yogurt', ingredientId: 'ing_yog', cal: 54, prot: 10, price: 1.8, packWeight: 500, isAutoDefault: false }
  ];
  const rec = { id: 'r_yog', name: 'Yogurt Bowl', serves: 1, ingredients: [{ ingredientId: 'ing_yog', qty: 200, unit: 'g' }] };
  const solved = solveOptimalRecipeProducts(rec, {
    products,
    ingredients,
    preferences: { autoDefaultStrategy: 'highest_protein_per_kcal' }
  });
  const picked = Array.from(solved.selections.values())[0];
  assert.equal(picked?.id, 'p_lean', 'RecipeProductSolver must pick strategy-optimal product dynamically instead of stale isAutoDefault');
}

console.log('✅ Section 2 dynamic macros, products, and enhancement tests passed!');
