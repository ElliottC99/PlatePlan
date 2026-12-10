/**
 * scripts/test_section3_data_quality_and_schema.js
 * Regression tests for Section 3 (AC1–AC5):
 * - AC1: RecipeAuditModal groupAuditIssuesByPhrase groups issues by phrase; Data Quality omits open-sweeper, relink-catalog, and hides Taxonomy Elevation when 0
 * - AC2: Data Quality Card #6 "Edit in Wizard" calls openRecipeWizard('review', recipeId)
 * - AC3: resolveHouseholdProfileTargets / hasConfiguredProfileTargets return unconfigured (0 / false) when no custom targets are saved; TodayRenderService prompts user to set targets
 * - AC4: state.rootItems is retired (undefined on coreState; setIngredients does not populate state.rootItems)
 * - AC5: resolveEffectiveProductCategory derives from linked Root Item hierarchy; normalizeRecipeRecord populates canonical servings, types, ingredientSections
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';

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

const { groupAuditIssuesByPhrase } = await import('../src/components/recipe/RecipeAuditModal.js');
const { getState, resolveHouseholdProfileTargets, hasConfiguredProfileTargets } = await import('../src/store/coreState.js');
const { setIngredients } = await import('../src/store/actions/pantryActions.js');
const { renderTodayMacrosCard } = await import('../src/views/TodayRenderService.js');
const { resolveEffectiveProductCategory } = await import('../src/services/PantryHierarchyService.js');
const { normalizeRecipeRecord } = await import('../src/services/RecipeFirestoreRepository.js');

// AC1: groupAuditIssuesByPhrase groups occurrences cleanly by normalized phrase
{
  const grouped = groupAuditIssuesByPhrase([
    { id: '1', recipeId: 'r1', recipeName: 'Chili', itemName: 'Spring Onions' },
    { id: '2', recipeId: 'r2', recipeName: 'Stir Fry', itemName: 'spring onions' },
    { id: '3', recipeId: 'r3', recipeName: 'Curry', itemName: 'Garam Masala' }
  ]);
  assert.equal(grouped.length, 2, 'Must group case-insensitive identical phrases');
  assert.equal(grouped[0].issues.length, 2, 'Most frequent phrase sorted first');
  assert.deepEqual(grouped[0].recipeNames, ['Chili', 'Stir Fry']);
}

// AC1 & AC2: DataQualityTableRenderService removes broken buttons and fixes Edit in Wizard call
{
  const dqSrc = fs.readFileSync(new URL('../src/views/DataQualityTableRenderService.js', import.meta.url), 'utf8');
  assert.equal(dqSrc.includes('data-action-dq="open-sweeper"'), false, 'Separate Unlinked Sweeper button must be removed');
  assert.equal(dqSrc.includes('data-action-dq="relink-catalog"'), false, 'Broken Auto-Relink Catalog button must be removed');
  assert.ok(dqSrc.includes("window.openRecipeWizard('review', recipeId)"), 'Card #6 Edit in Wizard must pass "review" mode before recipeId');
  assert.ok(dqSrc.includes('elevationCount > 0'), 'Taxonomy Elevation must be hidden when elevationCount is 0');
}

// AC3: Custom-only profile targets return unconfigured when empty and Today card prompts Settings
{
  const st = getState();
  st.preferences = {};
  st.userPrefs = {};
  assert.equal(hasConfiguredProfileTargets(), false, 'Unconfigured profiles must return false');
  const resolved = resolveHouseholdProfileTargets({});
  assert.equal(resolved.elliott.dailyKcal, 0, 'Must not fabricate hardcoded fallback kcal');
  assert.equal(resolved.chloe.dailyKcal, 0, 'Must not fabricate hardcoded fallback kcal');
  assert.equal(resolved.elliott.configured, false);

  const todayHtml = renderTodayMacrosCard(
    { elliott: { calories: 500, protein: 30 }, chloe: { calories: 400, protein: 25 } },
    { elliott: { calories: 0, protein: 0 }, chloe: { calories: 0, protein: 0 } }
  );
  assert.ok(todayHtml.includes('Set macro targets in Settings'), 'Today card must prompt user to set macro targets in Settings when unconfigured');

  const configured = resolveHouseholdProfileTargets({
    profiles: {
      elliott: { dailyKcal: 2300, dailyProtein: 160 },
      chloe: { dailyKcal: 1700, dailyProtein: 115 }
    }
  });
  assert.equal(configured.allConfigured, true);
  assert.equal(configured.elliott.dailyKcal, 2300);
  assert.equal(configured.chloe.dailyProtein, 115);

  // Explicit empty override must NOT leak populated global store preferences
  st.preferences = { profiles: { elliott: { dailyKcal: 2400, dailyProtein: 170 }, chloe: { dailyKcal: 1800, dailyProtein: 120 } } };
  const isolatedEmpty = resolveHouseholdProfileTargets({});
  assert.equal(isolatedEmpty.allConfigured, false, 'Explicit empty override must not inherit global store targets');
  assert.equal(isolatedEmpty.elliott.dailyKcal, 0);
  st.preferences = {};
}

// AC4: state.rootItems is retired
{
  setIngredients([{ id: 'ing_1', name: 'Tofu', category: 'Tofu, Tempeh and Seitan' }]);
  const st = getState();
  assert.equal('rootItems' in st, false, 'state.rootItems must be retired from coreState');
  assert.equal(st.ingredients.length, 1);
}

// AC5: Hierarchy-derived product category + boundary recipe normalization
{
  const ingredients = [
    { id: 'ing_1', name: 'Greek Yogurt', category: 'Dairy', subtypes: [{ id: 'sub_1', name: '0% Fat' }] }
  ];
  const staleProd = { id: 'p_1', name: 'Fage 0%', ingredientId: 'ing_1', category: 'Old Stale Category' };
  assert.equal(resolveEffectiveProductCategory(staleProd, ingredients), 'Dairy', 'Must derive category from linked Root Item hierarchy');

  const subOnlyProd = { id: 'p_2', name: 'Fage 0% Sub', subtypeId: 'sub_1', category: 'Old Stale Category' };
  assert.equal(resolveEffectiveProductCategory(subOnlyProd, ingredients), 'Dairy', 'Must derive category via subtype parent Root Item');

  const unallocatedProd = { id: 'p_3', name: 'Mystery Item', category: 'Store Cupboard' };
  assert.equal(resolveEffectiveProductCategory(unallocatedProd, ingredients), 'Store Cupboard', 'Unallocated product falls back to own category');

  const normRec = normalizeRecipeRecord({
    id: 'r1',
    name: 'Oats',
    yield: 3,
    mealSuitability: ['Breakfast', 'Snacking'],
    cal: 400,
    prot: 20,
    ingredients: [{ name: 'Oats', qty: 100, unit: 'g' }]
  });
  assert.equal(normRec.servings, 3);
  assert.equal(normRec.serves, 3);
  assert.deepEqual(normRec.types, ['breakfast', 'snack']);
  assert.equal(normRec.ingredientSections.length, 1);
  assert.equal(normRec.ingredientSections[0].ingredients.length, 1);
  assert.equal(normRec.macros.calories, 400);
}

console.log('✅ Section 3 Data Quality consolidation and canonical schema tests passed!');
