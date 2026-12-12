import assert from 'node:assert/strict';

global.localStorage = global.localStorage || {
  getItem: () => null,
  setItem: () => {},
  removeItem: () => {},
  clear: () => {}
};
global.window = global.window || {
  addEventListener: () => {},
  dispatchEvent: () => {}
};
global.document = global.document || {
  addEventListener: () => {},
  dispatchEvent: () => {},
  getElementById: () => null,
  querySelectorAll: () => []
};
global.CustomEvent = global.CustomEvent || class CustomEvent {
  constructor(type, init = {}) { this.type = type; this.detail = init.detail; }
};

const {
  generateEnhancementPlan,
  classifyCulinaryLockDefault,
  runPinAndFloatGoalSeek,
  buildEnhancedRecipePayload
} = await import('../src/services/RecipeEnhancementService.js');
const { findCulinarySwapCandidates } = await import('../src/services/RecipeEnhancementSwaps.js');
const { solveOptimalRecipeProducts } = await import('../src/services/RecipeProductSolver.js');
const { buildMathProvenanceReport } = await import('../src/components/recipe/MathProvenanceModal.js');

const ingredients = [
  { id: 'ing_cf', name: 'Creme Fraiche', category: 'Dairy & Eggs' },
  { id: 'ing_cc', name: 'Cream Cheese', category: 'Dairy & Eggs', subtypes: [{ id: 'sub_light_cc', name: 'Light Cream Cheese' }] },
  { id: 'ing_chicken', name: 'Chicken Breast', category: 'Meat & Poultry' },
  { id: 'ing_rice', name: 'White Rice', category: 'Grains & Pasta' },
  { id: 'ing_oil', name: 'Olive Oil', category: 'Oils & Fats' },
  { id: 'ing_garlic', name: 'Garlic', category: 'Fruit & Vegetables' }
];

const products = [
  { id: 'p_cf', name: 'Tesco Creme Fraiche', ingredientId: 'ing_cf', category: 'Dairy & Eggs', cal: 300, protein: 2.5, carbs: 3, fat: 30, packSize: 300, packUnit: 'g', price: 1.5 },
  { id: 'p_light_cc', name: 'Philadelphia Lightest Cream Cheese', ingredientId: 'ing_cc', subTypeId: 'sub_light_cc', category: 'Dairy & Eggs', cal: 95, protein: 9.5, carbs: 4, fat: 3, packSize: 165, packUnit: 'g', price: 1.8 },
  { id: 'p_chicken', name: 'Tesco Chicken Breast', ingredientId: 'ing_chicken', category: 'Meat & Poultry', cal: 110, protein: 24, carbs: 0, fat: 1.5, packSize: 600, packUnit: 'g', price: 4.5 },
  { id: 'p_rice', name: 'Tesco Basmati Rice', ingredientId: 'ing_rice', category: 'Grains & Pasta', cal: 350, protein: 8, carbs: 77, fat: 1, packSize: 1000, packUnit: 'g', price: 2.0 },
  { id: 'p_oil', name: 'Tesco Olive Oil', ingredientId: 'ing_oil', category: 'Oils & Fats', cal: 884, protein: 0, carbs: 0, fat: 100, packSize: 500, packUnit: 'ml', price: 4.0 },
  { id: 'p_garlic', name: 'Tesco Garlic', ingredientId: 'ing_garlic', category: 'Fruit & Vegetables', cal: 149, protein: 6.4, carbs: 33, fat: 0.5, itemWeight: 6, packSize: 1, packUnit: 'qty', price: 0.4 }
];

// 1. Abstract taxonomy learned swap preferences (preferredIngredientId + preferredSubtypeId, no preferredProductId)
{
  const cands = findCulinarySwapCandidates(
    { name: 'Creme Fraiche', ingredientId: 'ing_cf', qty: 150, unit: 'g' },
    {
      products,
      allIngredients: ingredients,
      swapPreferences: {
        creme_fraiche: {
          preferredIngredientId: 'ing_cc',
          preferredSubtypeId: 'sub_light_cc',
          preferredName: 'Light Cream Cheese'
        }
      }
    }
  );
  assert.ok(cands.length > 0, 'Learned abstract swap preference must surface candidate');
  assert.equal(cands[0].isLearned, true);
  assert.equal(cands[0].ingredientId, 'ing_cc');
  assert.equal(cands[0].subtypeId, 'sub_light_cc');
  assert.equal(cands[0].productId, 'p_light_cc');
}

// 2. Zero synthetic fallbacks (no +140/+24 tofu injection, no 620/42 default, no Math.max(100,...) floor)
{
  const lowProtRecipe = {
    id: 'r_veg',
    name: 'Garlic Rice',
    servings: 2,
    types: ['dinner'],
    ingredients: [
      { name: 'White Rice', ingredientId: 'ing_rice', qty: 100, unit: 'g' },
      { name: 'Garlic', ingredientId: 'ing_garlic', qty: 2, unit: 'qty' }
    ]
  };
  const plan = generateEnhancementPlan(lowProtRecipe, { products, ingredients, preferences: {} });
  assert.equal(plan.routes.length, 3, 'Hybrid Workspace must expose all 3 routes (Swap Only, Lean & Boost, Goal-Seek)');
  const allAdjs = plan.routes.flatMap(r => r.adjustments || []);
  assert.ok(!allAdjs.some(a => a.id === 'adj_add_protein' && a.deltaProt === 24), 'Must not inject synthetic +140/+24 tofu booster');

  const emptyPayload = buildEnhancedRecipePayload(lowProtRecipe, [], 2, [], null);
  assert.equal(emptyPayload.macros.calories, 0, 'Unsolved payload must default to 0, never synthetic 620 kcal');
  assert.equal(emptyPayload.macros.protein, 0, 'Unsolved payload must default to 0, never synthetic 42g protein');
}

// 3. Safe Pin & Float Culinary Goal-Seek respects pinned aromatics/spices and user locks
{
  assert.equal(classifyCulinaryLockDefault({ name: 'Garlic', unit: 'qty', qty: 2 }), 'pinned');
  assert.equal(classifyCulinaryLockDefault({ name: 'Smoked Paprika', unit: 'g', qty: 5 }), 'pinned');
  assert.equal(classifyCulinaryLockDefault({ name: 'Chicken Breast', unit: 'g', qty: 200 }), 'float');
  assert.equal(classifyCulinaryLockDefault({ name: 'Olive Oil', unit: 'ml', qty: 30 }), 'float');

  const heavyRecipe = {
    id: 'r_creamy',
    name: 'Creamy Garlic Chicken Rice',
    servings: 2,
    types: ['dinner'],
    ingredients: [
      { name: 'Chicken Breast', ingredientId: 'ing_chicken', qty: 180, unit: 'g' },
      { name: 'White Rice', ingredientId: 'ing_rice', qty: 260, unit: 'g' },
      { name: 'Olive Oil', ingredientId: 'ing_oil', qty: 45, unit: 'ml' },
      { name: 'Garlic', ingredientId: 'ing_garlic', qty: 3, unit: 'qty' }
    ]
  };
  // Pin Chicken (index 0) and Garlic (index 3) — Goal-Seek must NOT touch index 0 or 3
  const gs = runPinAndFloatGoalSeek(heavyRecipe, {
    pinnedIndices: new Set([0, 3]),
    targetScore: 85,
    targetMealType: 'dinner',
    products,
    allIngredients: ingredients,
    options: { preferences: {} }
  });
  assert.equal(gs.workingIngredients[0].qty, 180, 'Pinned Chicken Breast must remain untouched');
  assert.equal(gs.workingIngredients[3].qty, 3, 'Pinned Garlic must remain untouched');
  assert.ok(gs.workingIngredients[2].qty >= 20, 'Olive Oil must never be cut below 50% culinary floor');
}

// 4. RecipeProductSolver exposes carbs/fat + lineTrace and Math Provenance detects missing mappings
{
  const partialRecipe = {
    id: 'r_partial',
    name: 'Chicken & Mystery Spice',
    servings: 2,
    types: ['dinner'],
    ingredients: [
      { name: 'Chicken Breast', ingredientId: 'ing_chicken', qty: 300, unit: 'g' },
      { name: 'Mystery Seasoning', qty: 15, unit: 'g' }
    ]
  };
  const solved = solveOptimalRecipeProducts(partialRecipe, { products, ingredients, preferences: {} });
  assert.ok(solved && typeof solved.macros.carbs === 'number' && typeof solved.macros.fat === 'number', 'Solver must expose carbs and fat');
  assert.equal(solved.lineTrace.length, 2);

  const report = buildMathProvenanceReport(partialRecipe, { products, ingredients, preferences: {} });
  assert.equal(report.mappedCount, 1);
  assert.equal(report.missingItems.length, 1);
  assert.equal(report.missingItems[0].missingReason, 'unmapped_ingredient');
}

console.log('✅ Enhancement Studio, Abstract Learned Swaps, Pin & Float Goal-Seek, and Math Provenance tests passed!');
