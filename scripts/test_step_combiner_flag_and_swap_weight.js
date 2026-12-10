/**
 * scripts/test_step_combiner_flag_and_swap_weight.js
 * Regression tests for:
 * - AC1: combineVerboseMethodSteps (> 10 steps -> ~7 steps verbatim, <= 10 untouched) + migrateVerboseRecipeMethodSteps
 * - AC2: toggleRecipeNeedsFixing sets/clears needsFixing + note, generateMealPlan excludes flagged recipes
 * - AC3: resolveSwapWeightOrVolume + ProductSwapModal + ShoppingCalculationService + RecipeProductSolver convert `2 qty tomatoes` -> `200g cherry tomatoes`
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
global.document = global.document || {
  dispatchEvent() {},
  getElementById() { return null; }
};

const { combineVerboseMethodSteps } = await import('../src/utils/stringUtils.js');
const { migrateVerboseRecipeMethodSteps } = await import('../src/services/MaintenanceService.js');
const { generateMealPlan } = await import('../src/services/MealPlanGeneratorService.js');
const { toggleRecipeNeedsFixing } = await import('../src/views/RecipeVaultView.js');
const { getState, setRecipes } = await import('../src/store/store.js');
const { resolveSwapWeightOrVolume } = await import('../src/services/UnitConversionService.js');
const { sanitizeSubstitutions } = await import('../src/models/MealPlannerModel.js');
const { aggregateShoppingListFromPlan } = await import('../src/services/ShoppingCalculationService.js');
const { solveOptimalRecipeProducts } = await import('../src/services/RecipeProductSolver.js');

// --- AC1: Verbatim method step combiner (> 10 steps -> 7 steps, <= 10 untouched) ---
{
  const tenSteps = Array.from({ length: 10 }, (_, i) => `Step number ${i + 1} instruction.`);
  const untouched = combineVerboseMethodSteps(tenSteps);
  assert.deepEqual(untouched, tenSteps, 'Recipes with <= 10 steps must be left completely untouched');

  const sixteenSteps = [
    'Slice the peppers thinly.',
    'Slice the red onion.',
    'Finely chop the parsley.',
    'Finely chop the coriander.',
    'Mince the garlic cloves.',
    'Mix herbs, garlic, oil, vinegar, and chilli flakes for chimichurri.',
    'Season the chimichurri with salt.',
    'Slice the seitan into strips.',
    'Heat oil in a large frying pan.',
    'Fry the seitan until golden.',
    'Add the peppers and onion.',
    'Sprinkle over the fajita spices.',
    'Cook for 5 minutes until softened.',
    'Warm the tortillas in a dry pan.',
    'Load tortillas with seitan and veg.',
    'Drizzle generously with chimichurri and serve.'
  ];
  const combined = combineVerboseMethodSteps(sixteenSteps);
  assert.ok(combined.length >= 6 && combined.length <= 8, `Expected 6–8 combined steps, got ${combined.length}`);
  assert.equal(combined.join(' '), sixteenSteps.join(' '), '100% of step text must be preserved verbatim in exact order');

  // Boot migration dryRun test
  const migRes = await migrateVerboseRecipeMethodSteps({
    dryRun: true,
    recipes: [
      { id: 'r_short', name: 'Short Recipe', methodSteps: tenSteps },
      { id: 'r_fajitas', name: 'Chimichurri Seitan Fajitas', methodSteps: sixteenSteps }
    ]
  });
  assert.equal(migRes.updatedCount, 1, 'Migration must update only recipes with > 10 steps');
  assert.equal(migRes.updatedRecipes[0].id, 'r_fajitas');
  assert.equal(migRes.updatedRecipes[0].methodSteps.join(' '), sixteenSteps.join(' '));
}

// --- AC2: Needs Fixing recipe flag & exclusion from generateMealPlan ---
{
  const recA = { id: 'r_ok', name: 'Good Curry', types: ['dinner'], macros: { calories: 600, protein: 40 } };
  const recB = { id: 'r_fix', name: 'Broken Fajitas', types: ['dinner'], macros: { calories: 600, protein: 40 } };
  setRecipes([recA, recB]);

  const flagged = await toggleRecipeNeedsFixing('r_fix', { prompt: false, note: 'Fix spice quantities' });
  assert.equal(flagged.needsFixing, true, 'Recipe must be flagged needsFixing=true');
  assert.equal(flagged.needsFixingNote, 'Fix spice quantities');

  const plan = generateMealPlan({
    days: 4,
    recipes: getState().recipes,
    cadence: { breakfast: 1, lunch: 1, dinner: 1 }
  });
  const usedIds = Object.values(plan.slots || {}).flatMap(day => Object.values(day || {}).map(s => s?.recipeId)).filter(Boolean);
  assert.ok(usedIds.includes('r_ok'), 'Unflagged recipe must be planned');
  assert.equal(usedIds.includes('r_fix'), false, 'Flagged needsFixing recipe must be excluded from meal plan generation');

  const cleared = await toggleRecipeNeedsFixing('r_fix', { forceClear: true });
  assert.equal(cleared.needsFixing, false, 'Clearing flag must restore recipe');
  assert.equal(cleared.needsFixingNote, '');
}

// --- AC3: Weight/volume conversion on Shopping List product swaps (2 qty tomatoes -> 200g cherry tomatoes) ---
{
  const vineTomatoes = { id: 'p_vine', name: 'Tesco Vine Tomatoes', ingredientId: 'ing_tom', itemWeight: 100, packWeight: 500, packUnit: 'g', cal: 18, prot: 0.9, price: 1.5 };
  const cherryTomatoes = { id: 'p_cherry', name: 'Tesco Cherry Tomatoes 250g', ingredientId: 'ing_tom', itemWeight: 15, packWeight: 250, packUnit: 'g', cal: 24, prot: 1.0, price: 1.2 };

  const conv = resolveSwapWeightOrVolume({
    qty: 2,
    unit: 'qty',
    ingredientName: 'Tomatoes',
    originalProduct: vineTomatoes,
    targetProduct: cherryTomatoes
  });
  assert.deepEqual(conv, { qty: 200, unit: 'g', converted: true }, '2 qty vine tomatoes (100g each) must convert to 200g');

  // Already in grams stays unchanged
  const alreadyG = resolveSwapWeightOrVolume({ qty: 250, unit: 'g', ingredientName: 'Tomatoes', originalProduct: vineTomatoes, targetProduct: cherryTomatoes });
  assert.deepEqual(alreadyG, { qty: 250, unit: 'g', converted: false });

  // sanitizeSubstitutions preserves convertToWeightVolume + sourceItemWeightG
  const cleanSubs = sanitizeSubstitutions({
    '1_dinnerE:ing_tom': {
      productId: 'p_cherry',
      productName: 'Tesco Cherry Tomatoes 250g',
      brand: 'Tesco',
      price: 1.2,
      timestamp: 12345,
      convertToWeightVolume: true,
      sourceItemWeightG: 100
    },
    '1_dinnerC:ing_tom': {
      productId: 'p_cherry',
      productName: 'Tesco Cherry Tomatoes 250g',
      brand: 'Tesco',
      price: 1.2,
      timestamp: 12345,
      convertToWeightVolume: true,
      sourceItemWeightG: 100
    }
  });
  assert.equal(cleanSubs['1_dinnerE:ing_tom'].convertToWeightVolume, true);
  assert.equal(cleanSubs['1_dinnerE:ing_tom'].sourceItemWeightG, 100);

  // Shopping List aggregation + RecipeProductSolver both use 200g cherry tomatoes (not 2 qty = 30g!)
  const ingredients = [{ id: 'ing_tom', name: 'Tomatoes', category: 'Fruit & Vegetables' }];
  const products = [vineTomatoes, cherryTomatoes];
  const recipe = {
    id: 'r_tom',
    name: 'Tomato Salad',
    serves: 2,
    types: ['dinner'],
    ingredients: [{ name: 'Tomatoes', ingredientId: 'ing_tom', qty: 2, unit: 'qty' }]
  };
  const planWithSwap = {
    days: 1,
    slots: { 1: { dinnerE: { id: 'r_tom', recipeId: 'r_tom', variant: 'original' }, dinnerC: { id: 'r_tom', recipeId: 'r_tom', variant: 'original' } } },
    substitutions: cleanSubs
  };

  const shop = aggregateShoppingListFromPlan(planWithSwap, { recipes: [recipe], preferences: {} }, ingredients, products);
  const cherryRow = shop.items.find(i => i.bankIng?.id === 'p_cherry');
  assert.ok(cherryRow, 'Swapped cherry tomatoes must appear in Shopping List');
  assert.equal(cherryRow.unit, 'g', 'Swapped row must be converted to grams');
  assert.equal(Math.round(cherryRow.requiredQty), 200, 'Swapped row requiredQty must be 200g (not 2 qty)');

  const solved = solveOptimalRecipeProducts(recipe, {
    products,
    ingredients,
    productOverrides: { ing_tom: cleanSubs['1_dinnerE:ing_tom'] }
  });
  // 200g cherry tomatoes at 24 kcal / 100g = 48 kcal total / 2 serves = 24 kcal/serving
  assert.equal(Math.round(solved.macros.cal), 24, 'RecipeProductSolver must compute macros from 200g cherry tomatoes (24 kcal/serv), not 2 qty = 30g');
}

console.log('✅ Step combiner, Needs Fixing flag, and weight/volume swap conversion tests passed!');
