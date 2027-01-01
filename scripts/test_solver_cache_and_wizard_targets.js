import assert from 'node:assert/strict';

global.window = global.window || {};
global.window.dispatchEvent = global.window.dispatchEvent || (() => true);
global.document = global.document || {
  getElementById: () => null,
  querySelector: () => null,
  querySelectorAll: () => [],
  dispatchEvent: () => true,
  addEventListener: () => {}
};
global.localStorage = global.localStorage || {
  getItem: () => null,
  setItem: () => {},
  removeItem: () => {}
};

const { solveOptimalRecipeProducts } = await import('../src/services/RecipeProductSolver.js');
const { renderMacroBreakdownCrossbar } = await import('../src/components/recipe/RecipeWizardStep3View.js');

const pantryIngredients = [
  { id: 'ing_carrot', name: 'Carrot', category: 'Produce', subtypes: [] },
  { id: 'ing_pasta', name: 'Chickpea Pasta', category: 'Grains', subtypes: [] },
  { id: 'ing_oil', name: 'Olive Oil', category: 'Oils', subtypes: [] }
];

const pantryProducts = [
  { id: 'prod_carrot', name: 'Carrots', ingredientId: 'ing_carrot', cal: 41, prot: 0.9, carb: 10, fat: 0.2, price: 0.8, packSize: 1000, unit: 'g' },
  { id: 'prod_pasta_low', name: 'Regular Pasta', ingredientId: 'ing_pasta', cal: 350, prot: 12, carb: 70, fat: 1.5, price: 1.0, packSize: 500, unit: 'g' },
  { id: 'prod_pasta_high', name: 'High-Protein Chickpea Pasta', ingredientId: 'ing_pasta', cal: 360, prot: 24, carb: 52, fat: 5, price: 2.0, packSize: 250, unit: 'g' },
  { id: 'prod_oil', name: 'Olive Oil', ingredientId: 'ing_oil', cal: 884, prot: 0, carb: 0, fat: 100, price: 5.0, packSize: 500, unit: 'ml' }
];

const preferences = {
  profiles: {
    elliott: {
      dailyKcal: 1950,
      dailyProtein: 140,
      calorieSplits: { breakfast: 20, lunch: 30, snack: 15, dinner: 35 },
      proteinSplits: { breakfast: 25, lunch: 30, snack: 15, dinner: 30 }
    },
    chloe: {
      dailyKcal: 1350,
      dailyProtein: 90,
      calorieSplits: { breakfast: 20, lunch: 30, snack: 15, dinner: 35 },
      proteinSplits: { breakfast: 25, lunch: 30, snack: 15, dinner: 30 }
    }
  }
};

// ---------------------------------------------------------------------------
// 1. Mapping ingredient at index 1 (i % 3 !== 0) must bust solverMemoCache
// ---------------------------------------------------------------------------
{
  const draftRecipe = {
    title: 'Carroty Chickpea Pasta',
    servings: 4,
    serves: 4,
    mealSuitability: ['Lunch'],
    types: ['lunch'],
    ingredients: [
      { name: 'Carrot', qty: 300, unit: 'g', ingredientId: 'ing_carrot' },
      { name: 'Mystery Pasta', qty: 300, unit: 'g', ingredientId: null }, // index 1 (unmapped initially)
      { name: 'Olive Oil', qty: 30, unit: 'ml', ingredientId: 'ing_oil' }  // index 2
    ]
  };

  const beforeMap = solveOptimalRecipeProducts(draftRecipe, {
    mealType: 'all',
    products: pantryProducts,
    ingredients: pantryIngredients,
    preferences
  });

  // Now map index 1 (previously skipped by `i % 3 === 0` in buildRecipeFingerprint!)
  draftRecipe.ingredients[1].ingredientId = 'ing_pasta';

  const afterMap = solveOptimalRecipeProducts(draftRecipe, {
    mealType: 'all',
    products: pantryProducts,
    ingredients: pantryIngredients,
    preferences
  });

  assert.ok(
    afterMap.macros.cal > beforeMap.macros.cal + 200,
    `Mapping index 1 must bust solver cache and increase calories (before=${beforeMap.macros.cal}, after=${afterMap.macros.cal})`
  );
  assert.ok(
    afterMap.macros.prot > beforeMap.macros.prot + 10,
    `Mapping index 1 must bust solver cache and increase protein (before=${beforeMap.macros.prot}, after=${afterMap.macros.prot})`
  );
  console.log('✓ 1. Solver cache fingerprint hashes every ingredient index (no stale partial totals)');
}

// ---------------------------------------------------------------------------
// 2. Switching Lunch -> Dinner while mealType === 'all' must bust solverMemoCache
// ---------------------------------------------------------------------------
{
  const recipe = {
    id: 'rec_lunch_to_dinner',
    title: 'Carroty Chickpea Pasta',
    servings: 4,
    serves: 4,
    mealSuitability: ['Lunch'],
    types: ['lunch'],
    ingredients: [
      { name: 'Carrot', qty: 300, unit: 'g', ingredientId: 'ing_carrot' },
      { name: 'Chickpea Pasta', qty: 300, unit: 'g', ingredientId: 'ing_pasta' },
      { name: 'Olive Oil', qty: 30, unit: 'ml', ingredientId: 'ing_oil' }
    ]
  };

  const lunchSolve = solveOptimalRecipeProducts(recipe, {
    mealType: 'all',
    products: pantryProducts,
    ingredients: pantryIngredients,
    preferences
  });
  assert.equal(lunchSolve.mealType, 'lunch');

  recipe.mealSuitability = ['Dinner'];
  recipe.types = ['dinner'];

  const dinnerSolve = solveOptimalRecipeProducts(recipe, {
    mealType: 'all',
    products: pantryProducts,
    ingredients: pantryIngredients,
    preferences
  });
  assert.equal(dinnerSolve.mealType, 'dinner', 'Switching Lunch -> Dinner must bust solver cache when mealType === "all"');
  console.log('✓ 2. Solver cache memoKey includes eligible meal types when mealType === "all"');
}

// ---------------------------------------------------------------------------
// 3. Wizard crossbar renders explicit /targetKcal and /targetProt in compact & full modes
// ---------------------------------------------------------------------------
{
  const rec = {
    id: 'rec_crossbar',
    title: 'Carroty Chickpea Pasta',
    servings: 4,
    serves: 4,
    mealSuitability: ['Lunch'],
    types: ['lunch'],
    macros: { calories: 400, protein: 20, carbs: 50, fat: 10 },
    cal: 400,
    prot: 20
  };
  const compactHtml = renderMacroBreakdownCrossbar(rec, 'original', { compact: true, mealType: 'lunch' });
  assert.match(compactHtml, /\/\d+/, 'Compact Step 2 crossbar should display explicit /targetKcal');
  assert.match(compactHtml, /\/\d+g/, 'Compact Step 2 crossbar should display explicit /targetProt');

  const fullHtml = renderMacroBreakdownCrossbar(rec, 'original', { mealType: 'dinner' });
  assert.match(fullHtml, /\/\d+ kcal/, 'Full Step 3 crossbar should display explicit /targetKcal kcal');
  assert.match(fullHtml, /\/\d+g/, 'Full Step 3 crossbar should display explicit /targetProt');
  console.log('✓ 3. Wizard crossbar displays explicit meal calorie and protein targets');
}

console.log('\nALL SOLVER CACHE & WIZARD TARGET TESTS PASSED ✅');
