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
global.CustomEvent = global.CustomEvent || class CustomEvent {
  constructor(type, init = {}) {
    this.type = type;
    this.detail = init.detail;
  }
};
global.localStorage = global.localStorage || {
  getItem: () => null,
  setItem: () => {},
  removeItem: () => {}
};

const { updateState: setState, getState } = await import('../src/store/coreState.js');
const { stripPlanPayload } = await import('../src/models/MealPlannerModel.js');
const {
  generateMealPlan,
  rebalanceUnlockedPlanSlots,
  detectPrimaryProteinKeyword
} = await import('../src/services/MealPlanGeneratorService.js');
const { renderTodayMealCard } = await import('../src/views/TodayRenderService.js');
const {
  findActivePrepGroup,
  openRecipePreview,
  applyCookFridgeSwap
} = await import('../src/services/RecipeDetailModalService.js');

function makeRecipe(id, name, mealTypes, { cal, prot, carb = 50, fat = 18, serves = 2, ingredients = [] }) {
  return {
    id,
    name,
    title: name,
    types: mealTypes,
    type: mealTypes[0],
    mealTypes,
    serves,
    cal,
    prot,
    carb,
    fat,
    macros: { calories: cal, protein: prot, carbs: carb, fat },
    ingredients,
    method: ['Step one', 'Step two']
  };
}

// ---------------------------------------------------------------------------
// 1. Soft consecutive-day primary-protein cooldown + graceful relaxation
// ---------------------------------------------------------------------------
{
  const recipes = [
    makeRecipe('bf1', 'Oats', ['breakfast'], { cal: 420, prot: 28, carb: 55, fat: 10 }),
    makeRecipe('lu1', 'Lentil Soup', ['lunch'], { cal: 580, prot: 34, carb: 65, fat: 15, ingredients: [{ name: 'red lentils', qty: 150, unit: 'g' }] }),
    makeRecipe('di_tofu_a', 'Crispy Tofu Bowl', ['dinner'], { cal: 720, prot: 46, carb: 70, fat: 22, ingredients: [{ name: 'firm tofu', qty: 200, unit: 'g' }] }),
    makeRecipe('di_tofu_b', 'Gochujang Tofu Pasta', ['dinner'], { cal: 720, prot: 46, carb: 70, fat: 22, ingredients: [{ name: 'smoked tofu', qty: 200, unit: 'g' }] }),
    makeRecipe('di_seitan', 'Chimichurri Seitan Fajitas', ['dinner'], { cal: 715, prot: 47, carb: 68, fat: 21, ingredients: [{ name: 'seitan strips', qty: 200, unit: 'g' }] }),
    makeRecipe('di_halloumi', 'Roasted Halloumi Traybake', ['dinner'], { cal: 725, prot: 45, carb: 66, fat: 23, ingredients: [{ name: 'light halloumi', qty: 200, unit: 'g' }] })
  ];

  setState({
    recipes,
    products: [],
    ingredients: [],
    householdProfile: {
      elliott: { calories: 1950, protein: 130, carbs: 200, fat: 65 },
      chloe: { calories: 1650, protein: 105, carbs: 175, fat: 55 }
    },
    currentPlan: null
  });

  const plan = generateMealPlan({
    days: 4,
    startDate: '2026-12-14',
    cadence: { breakfast: 4, lunch: 4, dinner: 1 },
    minFitScore: 0,
    maxFitScore: 100
  });

  const dinnerProteins = [1, 2, 3, 4].map(d => {
    const rid = plan.slots[d]?.dinnerE?.recipeId;
    const rec = recipes.find(r => r.id === rid);
    return detectPrimaryProteinKeyword(rec);
  });

  assert.equal(dinnerProteins.length, 4);
  for (let i = 1; i < dinnerProteins.length; i++) {
    assert.notEqual(
      dinnerProteins[i],
      dinnerProteins[i - 1],
      `Expected consecutive dinners not to repeat primary protein: ${JSON.stringify(dinnerProteins)}`
    );
  }

  // Single-protein pool should relax cleanly and still fill all days without error
  const singleProteinRecipes = [
    makeRecipe('bf1', 'Oats', ['breakfast'], { cal: 420, prot: 28 }),
    makeRecipe('lu1', 'Lentil Soup', ['lunch'], { cal: 580, prot: 34 }),
    makeRecipe('di_tofu_only', 'Only Tofu Curry', ['dinner'], { cal: 720, prot: 46, ingredients: [{ name: 'firm tofu', qty: 200, unit: 'g' }] })
  ];
  setState({ ...getState(), recipes: singleProteinRecipes });
  const relaxedPlan = generateMealPlan({
    days: 3,
    startDate: '2026-12-14',
    cadence: { breakfast: 3, lunch: 3, dinner: 1 },
    minFitScore: 0,
    maxFitScore: 100
  });
  for (let d = 1; d <= 3; d++) {
    assert.equal(relaxedPlan.slots[d]?.dinnerE?.recipeId, 'di_tofu_only');
  }
  console.log('✓ 1. Soft consecutive-day primary-protein cooldown & graceful relaxation passed');
}

// ---------------------------------------------------------------------------
// 2. Whole-day macro tie-breaker inside per-meal Fit Score brake
// ---------------------------------------------------------------------------
{
  // Household avg daily target = 1800 kcal, 120g protein.
  // BF (400 kcal, 25g P) + LU (500 kcal, 30g P) = 900 kcal, 55g P already assigned -> remaining = 900 kcal, 65g P.
  // Two balanced dinners both comfortably pass the per-meal Fit Score brake (minFitScore: 70):
  //   - di_light: 590 kcal, 38g P (score ~77, leaves day short of 1800 kcal / 120g P)
  //   - di_match: 710 kcal, 48g P (score ~92, brings whole day closer to 1800 kcal / 120g P)
  //   - di_extreme: 1600 kcal, 10g P (score 0, excluded by per-meal Fit Score brake)
  const recipes = [
    makeRecipe('bf_a', 'Light Oats', ['breakfast'], { cal: 400, prot: 25, carb: 52, fat: 10 }),
    makeRecipe('lu_a', 'Light Salad', ['lunch'], { cal: 500, prot: 30, carb: 55, fat: 14 }),
    makeRecipe('di_light', 'Light Tempeh Stir Fry', ['dinner'], { cal: 590, prot: 38, carb: 60, fat: 18, ingredients: [{ name: 'tempeh', qty: 150, unit: 'g' }] }),
    makeRecipe('di_match', 'Hearty Seitan Bowl', ['dinner'], { cal: 710, prot: 48, carb: 68, fat: 21, ingredients: [{ name: 'seitan', qty: 200, unit: 'g' }] }),
    makeRecipe('di_extreme', 'Pure Oil Bomb', ['dinner'], { cal: 1600, prot: 10, carb: 10, fat: 170 })
  ];
  setState({
    ...getState(),
    recipes,
    householdProfile: {
      elliott: { calories: 1800, protein: 120, carbs: 200, fat: 60 },
      chloe: { calories: 1800, protein: 120, carbs: 200, fat: 60 }
    }
  });

  const plan = generateMealPlan({
    days: 1,
    startDate: '2026-12-14',
    cadence: { breakfast: 1, lunch: 1, dinner: 1 },
    minFitScore: 70,
    maxFitScore: 100
  });

  assert.equal(plan.slots[1]?.dinnerE?.recipeId, 'di_match', 'Whole-day tie-breaker should prefer the balanced dinner that closes the daily calorie/protein gap');
  console.log('✓ 2. Whole-day macro tie-breaker inside per-meal Fit Score brake passed');
}

// ---------------------------------------------------------------------------
// 3. Exact mealPrepGroups[].servings & stripPlanPayload preserving instanceId
// ---------------------------------------------------------------------------
{
  const recipes = [
    makeRecipe('bf1', 'Oats', ['breakfast'], { cal: 420, prot: 28 }),
    makeRecipe('lu1', 'Lentil Dal', ['lunch'], { cal: 580, prot: 34 }),
    makeRecipe('di1', 'Tofu Curry', ['dinner'], { cal: 720, prot: 46, serves: 6 })
  ];
  setState({ ...getState(), recipes });

  // Case A: 2 shared days -> 4 servings
  const sharedPlan = generateMealPlan({
    days: 2,
    startDate: '2026-12-14',
    cadence: { breakfast: 2, lunch: 2, dinner: 2 },
    minFitScore: 0,
    maxFitScore: 100
  });
  const dinnerGroup = sharedPlan.mealPrepGroups.find(g => g.mealType === 'dinner');
  assert.ok(dinnerGroup, 'Expected a dinner mealPrepGroup for 2-day cadence');
  assert.equal(dinnerGroup.servings, 4, '2 shared days should equal 4 servings');
  assert.ok(dinnerGroup.instanceId, 'stripPlanPayload must preserve mealPrepGroups[].instanceId');
  assert.equal(dinnerGroup.instanceId, sharedPlan.slots[1].dinnerE.instanceId);

  // Case B: Day 1 shared (2 srv) + Day 2 Chloe skipped (1 srv) -> 3 servings
  const splitPlan = generateMealPlan({
    days: 2,
    startDate: '2026-12-14',
    cadence: { breakfast: 2, lunch: 2, dinner: 2 },
    skeletonGrid: {
      2: { dinner: { isSplit: true, chloe: { isSkipped: true } } }
    },
    minFitScore: 0,
    maxFitScore: 100
  });
  const splitDinnerGroup = splitPlan.mealPrepGroups.find(g => g.mealType === 'dinner');
  assert.ok(splitDinnerGroup, 'Expected a dinner mealPrepGroup when 1 person skips day 2');
  assert.equal(splitDinnerGroup.servings, 3, 'Day 1 shared (2) + Day 2 Elliott only (1) should equal 3 servings');

  // Verify stripPlanPayload directly preserves instanceId
  const stripped = stripPlanPayload(sharedPlan);
  assert.equal(stripped.mealPrepGroups.find(g => g.mealType === 'dinner')?.instanceId, dinnerGroup.instanceId);
  console.log('✓ 3. Exact mealPrepGroups[].servings & stripPlanPayload instanceId preservation passed');
}

// ---------------------------------------------------------------------------
// 4. rebalanceUnlockedPlanSlots preserves pinned/swapped slots & user state
// ---------------------------------------------------------------------------
{
  const recipes = [
    makeRecipe('bf1', 'Oats', ['breakfast'], { cal: 420, prot: 28 }),
    makeRecipe('lu1', 'Lentil Soup', ['lunch'], { cal: 580, prot: 34 }),
    makeRecipe('di1', 'Tofu Curry', ['dinner'], { cal: 720, prot: 46, ingredients: [{ name: 'tofu', qty: 200, unit: 'g' }] }),
    makeRecipe('di2', 'Seitan Stir Fry', ['dinner'], { cal: 715, prot: 47, ingredients: [{ name: 'seitan', qty: 200, unit: 'g' }] }),
    makeRecipe('di3', 'Halloumi Bake', ['dinner'], { cal: 725, prot: 45, ingredients: [{ name: 'halloumi', qty: 200, unit: 'g' }] })
  ];
  setState({ ...getState(), recipes });

  const initial = generateMealPlan({
    days: 3,
    startDate: '2026-12-14',
    cadence: { breakfast: 3, lunch: 3, dinner: 1 },
    skeletonGrid: {
      1: { breakfast: { isPinned: true, recipeId: 'bf1' } },
      '2_dinner': { isPinned: true, recipeId: 'di1' }
    },
    minFitScore: 0,
    maxFitScore: 100
  });

  // User swaps day 2 dinner from Step 1 anchor di1 -> di3 and marks it pinned (as selectAndSwapRecipe / swapSlot does)
  initial.slots[2].dinnerE = { ...initial.slots[2].dinnerE, recipeId: 'di3', id: 'di3', pinned: true, isPinned: true };
  initial.slots[2].dinnerC = { ...initial.slots[2].dinnerC, recipeId: 'di3', id: 'di3', pinned: true, isPinned: true };
  initial.eatenMeals = { '2026-12-14:dinner:e': true };
  initial.shoppingAtHome = { prod_1: true };
  initial.substitutions = { 'pm-123:0': { productId: 'prod_alt', productName: 'Alt Tofu' } };

  const rebalanced = rebalanceUnlockedPlanSlots(initial, { minFitScore: 0, maxFitScore: 100 });

  assert.equal(rebalanced.slots[2].dinnerE.recipeId, 'di3', 'Pinned/swapped dinnerE must survive rebalance');
  assert.equal(rebalanced.slots[2].dinnerC.recipeId, 'di3', 'Pinned/swapped dinnerC must survive rebalance');
  assert.deepEqual(rebalanced.eatenMeals, initial.eatenMeals, 'eatenMeals must be preserved');
  assert.deepEqual(rebalanced.shoppingAtHome, initial.shoppingAtHome, 'shoppingAtHome must be preserved');
  assert.equal(rebalanced.substitutions['pm-123:0']?.productId, 'prod_alt', 'substitutions productId must be preserved');
  assert.equal(rebalanced.substitutions['pm-123:0']?.productName, 'Alt Tofu', 'substitutions productName must be preserved');
  assert.deepEqual(rebalanced.skeletonGrid, initial.skeletonGrid, 'original Step 1 skeletonGrid must be preserved');
  console.log('✓ 4. rebalanceUnlockedPlanSlots preservation passed');
}

// ---------------------------------------------------------------------------
// 5. TodayRenderService data-target-serves (2 for 6-srv single vs 4 for 2-day batch) & findActivePrepGroup
// ---------------------------------------------------------------------------
{
  const recipes = [
    makeRecipe('di_single', 'Big Batch Chili', ['dinner'], { cal: 700, prot: 45, serves: 6 }),
    makeRecipe('lu_prep', 'Prep Lentil Dal', ['lunch'], { cal: 580, prot: 34, serves: 6 })
  ];
  const plan = {
    days: 2,
    startDate: '2026-12-14',
    dayDates: { 1: '2026-12-14', 2: '2026-12-15' },
    slots: {
      1: {
        lunchE: { recipeId: 'lu_prep', id: 'lu_prep', instanceId: 'pm-lunch-batch', variant: 'original' },
        lunchC: { recipeId: 'lu_prep', id: 'lu_prep', instanceId: 'pm-lunch-batch', variant: 'original' },
        dinnerE: { recipeId: 'di_single', id: 'di_single', instanceId: 'pm-dinner-single', variant: 'original' },
        dinnerC: { recipeId: 'di_single', id: 'di_single', instanceId: 'pm-dinner-single', variant: 'original' }
      },
      2: {
        lunchE: { recipeId: 'lu_prep', id: 'lu_prep', instanceId: 'pm-lunch-batch', variant: 'original' },
        lunchC: { recipeId: 'lu_prep', id: 'lu_prep', instanceId: 'pm-lunch-batch', variant: 'original' }
      }
    },
    mealPrepGroups: [
      { id: 'prep_pm-lunch-batch', instanceId: 'pm-lunch-batch', recipeId: 'lu_prep', mealType: 'lunch', days: [1, 2], servings: 4 }
    ],
    eatenMeals: {},
    substitutions: {}
  };

  setState({ ...getState(), recipes, currentPlan: plan });

  const lunchHtml = renderTodayMealCard(
    { type: 'lunch', label: 'Lunch' },
    { info: { id: 'lu_prep', variant: 'original', instanceId: 'pm-lunch-batch', recipe: recipes[1], active: recipes[1] }, person: 'both' },
    {},
    '2026-12-14',
    '2026-12-14'
  );
  const dinnerHtml = renderTodayMealCard(
    { type: 'dinner', label: 'Dinner' },
    { info: { id: 'di_single', variant: 'original', instanceId: 'pm-dinner-single', recipe: recipes[0], active: recipes[0] }, person: 'both' },
    {},
    '2026-12-14',
    '2026-12-14'
  );

  assert.match(lunchHtml, /🍲 Meal Prep \(4 srv\)/, 'Multi-day lunch should display Meal Prep (4 srv) chip');
  assert.match(lunchHtml, /data-target-serves="4"/, 'Multi-day lunch should pass data-target-serves="4"');
  assert.match(dinnerHtml, /data-target-serves="2"/, 'Single-day 6-serving dinner should scale down to data-target-serves="2"');
  assert.doesNotMatch(dinnerHtml, /🍲 Meal Prep/, 'Single-day dinner must not display Meal Prep chip');

  const foundGroup = findActivePrepGroup(plan, { instanceId: 'pm-lunch-batch', recipeId: 'lu_prep', mealType: 'lunch', dayKey: '2026-12-14' });
  assert.equal(foundGroup?.servings, 4);
  const notFound = findActivePrepGroup(plan, { instanceId: 'pm-dinner-single', recipeId: 'di_single', mealType: 'dinner', dayKey: '2026-12-14' });
  assert.equal(notFound, null);
  console.log('✓ 5. Context-aware Today serving scaling & Meal Prep batch detection passed');
}

// ---------------------------------------------------------------------------
// 6. applyCookFridgeSwap updates plan.substitutions without mutating state.recipes
// ---------------------------------------------------------------------------
{
  const originalRecipe = makeRecipe('di_cook', 'Creamy Pasta', ['dinner'], {
    cal: 700,
    prot: 42,
    serves: 2,
    ingredients: [{ name: 'creme fraiche', qty: 100, unit: 'g', ingredientId: 'ing_cf' }]
  });
  const recipeSnapshot = JSON.stringify(originalRecipe);
  const plan = {
    days: 1,
    startDate: '2026-12-14',
    dayDates: { 1: '2026-12-14' },
    slots: {
      1: {
        dinnerE: { recipeId: 'di_cook', id: 'di_cook', instanceId: 'pm-cook-1', variant: 'original' },
        dinnerC: { recipeId: 'di_cook', id: 'di_cook', instanceId: 'pm-cook-1', variant: 'original' }
      }
    },
    mealPrepGroups: [],
    eatenMeals: {},
    substitutions: {}
  };
  const altProduct = { id: 'prod_greek_yogurt', name: '0% Greek Yogurt', brand: 'Fage', price: 2.25, cal: 54, prot: 10 };

  setState({ ...getState(), recipes: [originalRecipe], products: [altProduct], currentPlan: plan });

  openRecipePreview('di_cook', 'pm-cook-1', 'original', 'both', 'dinner', 2, '2026-12-14');
  const ok = await applyCookFridgeSwap('0', altProduct);
  assert.equal(ok, true, 'applyCookFridgeSwap should return true');

  const updatedPlan = getState().currentPlan;
  assert.equal(updatedPlan.substitutions['pm-cook-1:0']?.productId, 'prod_greek_yogurt', 'Substitution should be keyed by instanceId:lineKey');
  assert.equal(JSON.stringify(getState().recipes[0]), recipeSnapshot, 'Vault recipe in state.recipes must remain untouched');
  console.log('✓ 6. Stove-side fridge swap updates plan.substitutions without mutating Vault recipe passed');
}

console.log('\nALL TRACK C TESTS PASSED ✅');
