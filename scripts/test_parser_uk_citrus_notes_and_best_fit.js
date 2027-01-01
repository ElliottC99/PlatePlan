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

const {
  parseIngredientString,
  cleanIngredientPhraseForAlias,
  matchIngredientTaxonomy,
  detectZestedCitrus
} = await import('../src/services/RecipeIngredientParser.js');
const { parseSingleRecipeText } = await import('../src/services/RecipeParserService.js');
const { renderFitScoreBadge } = await import('../src/components/FitScoreBadge.js');
const { renderMacroBreakdownCrossbar } = await import('../src/components/recipe/RecipeWizardStep3View.js');
const { calculateMealFitScore } = await import('../src/utils/fitScoreCalculator.js');

// ---------------------------------------------------------------------------
// R1: Zest-aware citrus juice conversion
// ---------------------------------------------------------------------------
{
  const halfLemon = parseIngredientString('Juice of half of lemon');
  assert.equal(halfLemon.unit, 'ml', 'Half lemon juice should convert to ml');
  assert.equal(halfLemon.qty, 23, 'Half lemon (45ml * 0.5) should round to 23ml');
  assert.equal(halfLemon.name, 'Lemon Juice');
  assert.equal(halfLemon.isInvalidQtyUnit, false);

  const oneLime = parseIngredientString('juice of 1 lime');
  assert.equal(oneLime.unit, 'ml');
  assert.equal(oneLime.qty, 30);
  assert.equal(oneLime.name, 'Lime Juice');

  // When lemon zest IS present in the recipe, keep whole-fruit Lemon qty
  const zestedRecipe = parseSingleRecipeText(`
Lemon Herb Pasta
Ingredients:
Zest of 1 lemon
Juice of half of lemon
200g pasta
Method:
1. Boil pasta and toss with lemon.
`);
  const lemonLine = zestedRecipe.ingredients.find(i => /juice of half/i.test(i.raw));
  assert.equal(lemonLine?.unit, 'qty', 'With lemon zest in recipe, keep whole-fruit qty');
  assert.equal(lemonLine?.name, 'Lemon');

  // Without lemon zest in the recipe, convert to Lemon Juice ml
  const noZestRecipe = parseSingleRecipeText(`
Simple Dressing
Ingredients:
Juice of half of lemon
15ml olive oil
Method:
1. Whisk together.
`);
  const juiceLine = noZestRecipe.ingredients.find(i => /juice of half/i.test(i.raw));
  assert.equal(juiceLine?.unit, 'ml');
  assert.equal(juiceLine?.qty, 23);
  assert.equal(juiceLine?.name, 'Lemon Juice');

  const zestAndJuice = parseIngredientString('Zest and juice of 1 orange');
  assert.equal(zestAndJuice.unit, 'qty');
  assert.equal(zestAndJuice.qty, 1);
  assert.equal(zestAndJuice.name, 'Orange');
  assert.match(zestAndJuice.notes, /zest and juice/i);
  console.log('✓ R1: Zest-aware citrus juice conversion passed');
}

// ---------------------------------------------------------------------------
// R2: Root item wins over identical-name sub-type (while preserving distinct & plural sub-types)
// ---------------------------------------------------------------------------
{
  const bank = [
    {
      id: 'root_other',
      name: 'Salad Veg',
      category: 'Produce',
      subtypes: [{ id: 'sub_tomato_shadow', name: 'Tomato' }]
    },
    {
      id: 'root_tomato',
      name: 'Tomato',
      category: 'Produce',
      subtypes: [
        { id: 'sub_tomato_same', name: 'Tomato' },
        { id: 'sub_cherry', name: 'Cherry Tomatoes' }
      ]
    },
    {
      id: 'root_lemon',
      name: 'Lemon',
      category: 'Produce',
      subtypes: [{ id: 'sub_lemons', name: 'Lemons' }]
    }
  ];

  // Exact match: root_tomato wins even though root_other's sub-type appears earlier in the array
  const exactTomato = matchIngredientTaxonomy({ name: 'Tomato' }, bank);
  assert.equal(exactTomato.ingredientId, 'root_tomato');
  assert.equal(exactTomato.subtypeId, null, 'Root item must beat identical-name sub-type');

  // Scored match (with prep adjective): root_tomato still beats identical-name sub_tomato_same
  const freshTomato = matchIngredientTaxonomy({ name: 'Fresh Ripe Tomatoes' }, bank);
  assert.equal(freshTomato.ingredientId, 'root_tomato');
  assert.equal(freshTomato.subtypeId, null, 'Root item must beat identical-name sub-type in scored fallback');

  // Distinct sub-type still wins
  const cherry = matchIngredientTaxonomy({ name: 'Cherry Tomatoes' }, bank);
  assert.equal(cherry.ingredientId, 'root_tomato');
  assert.equal(cherry.subtypeId, 'sub_cherry');

  // Singular root vs plural sub-type exact match (preserves existing Test 6 behavior)
  const pluralLemons = matchIngredientTaxonomy({ name: 'Lemons' }, bank);
  assert.equal(pluralLemons.ingredientId, 'root_lemon');
  assert.equal(pluralLemons.subtypeId, 'sub_lemons');
  console.log('✓ R2: Root item priority over identical-name sub-type passed');
}

// ---------------------------------------------------------------------------
// R3: "A good pinch of sea salt" filtered out; explicit measurements kept
// ---------------------------------------------------------------------------
{
  assert.equal(parseIngredientString('A good pinch of sea salt'), null);
  assert.equal(parseIngredientString('a generous pinch of flaky sea salt'), null);
  assert.equal(parseIngredientString('a small dash of black pepper'), null);

  const measuredSalt = parseIngredientString('1 tsp sea salt');
  assert.ok(measuredSalt, 'Explicit 1 tsp sea salt must be preserved');
  assert.equal(measuredSalt.name, 'Sea Salt');

  const chilliPinch = parseIngredientString('a good pinch of chilli flakes');
  assert.ok(chilliPinch, 'Non-salt good pinch must still parse');
  assert.equal(chilliPinch.name, 'Chilli Flakes');
  console.log('✓ R3: Stacked-modifier salt/pepper pinch filtering passed');
}

// ---------------------------------------------------------------------------
// R4: Preferred metric units (both orders) & British English spelling
// ---------------------------------------------------------------------------
{
  const coriander = parseIngredientString('5g/⅛oz fresh coriander/cilantro');
  assert.equal(coriander.qty, 5);
  assert.equal(coriander.unit, 'g');
  assert.equal(coriander.name, 'Fresh Coriander');
  assert.equal(cleanIngredientPhraseForAlias('5g/⅛oz fresh coriander/cilantro'), 'fresh coriander');

  const imperialFirst = parseIngredientString('⅛oz/5g fresh cilantro/coriander');
  assert.equal(imperialFirst.qty, 5);
  assert.equal(imperialFirst.unit, 'g');
  assert.equal(imperialFirst.name, 'Fresh Coriander');

  const coconut = parseIngredientString('100ml/3½fl oz coconut milk');
  assert.equal(coconut.qty, 100);
  assert.equal(coconut.unit, 'ml');
  assert.equal(coconut.name, 'Coconut Milk');

  const cheddar = parseIngredientString('7oz (200g) cheddar');
  assert.equal(cheddar.qty, 200);
  assert.equal(cheddar.unit, 'g');
  assert.equal(cheddar.name, 'Cheddar');

  const courgette = parseIngredientString('200g zucchini');
  assert.equal(courgette.name, 'Courgette');
  const aubergine = parseIngredientString('1 eggplant');
  assert.equal(aubergine.name, 'Aubergine');
  console.log('✓ R4: Preferred metric units & British English spelling passed');
}

// ---------------------------------------------------------------------------
// R5: Method-section Notes: extracted to Recipe Notes & Tips (without swallowing steps)
// ---------------------------------------------------------------------------
{
  const pasted = parseSingleRecipeText(`
Grated Carrot Salad
Ingredients:
200g carrots
Method:
1. Grate the carrots carefully.
Notes: *BE CAREFUL NOT TO RUSH THIS BTW, I don't want you grating your fingers.
`);
  assert.match(pasted.notes, /BE CAREFUL NOT TO RUSH THIS BTW/i);
  assert.equal(pasted.methodSteps.some(s => /BE CAREFUL NOT TO RUSH/i.test(s)), false);
  assert.equal(pasted.methodSteps.length, 1);

  // Inline Notes: after sentence punctuation in method
  const inlineNotes = parseSingleRecipeText(`
Quick Slaw
Ingredients:
100g cabbage
Method:
1. Slice the cabbage thinly. Notes: *BE CAREFUL NOT TO RUSH THIS BTW, I don't want you grating your fingers.
`);
  assert.match(inlineNotes.notes, /BE CAREFUL NOT TO RUSH THIS BTW/i);
  assert.equal(inlineNotes.methodSteps.some(s => /BE CAREFUL NOT TO RUSH/i.test(s)), false);

  // Notes: BEFORE a numbered step must NOT swallow the subsequent step
  const preStepNotes = parseSingleRecipeText(`
Baked Tofu
Ingredients:
200g tofu
Method:
Notes: Press the tofu for 15 minutes before starting.
1. Preheat oven to 200C.
2. Bake tofu for 25 minutes.
`);
  assert.match(preStepNotes.notes, /Press the tofu/i);
  assert.equal(preStepNotes.methodSteps.length, 2, 'Subsequent numbered steps must not be swallowed by a preceding Notes: block');
  console.log('✓ R5: Method-section Notes: extraction passed');
}

// ---------------------------------------------------------------------------
// R6: Multi-meal-type Fit Score selects highest-scoring meal type & metrics
// ---------------------------------------------------------------------------
{
  // Put 'lunch' FIRST in types/mealSuitability, 'breakfast' SECOND.
  // Low-calorie breakfast-sized macros (~380 kcal, 28g P) score higher for Breakfast than Lunch/Dinner.
  const multiRecipe = {
    id: 'rec_multi',
    name: 'Protein Berry Oats',
    mealSuitability: ['Lunch', 'Breakfast'],
    types: ['lunch', 'breakfast'],
    type: 'lunch',
    serves: 2,
    cal: 360,
    prot: 26,
    carb: 45,
    fat: 8,
    macros: { calories: 360, protein: 26, carbs: 45, fat: 8 }
  };

  const bfScore = calculateMealFitScore(multiRecipe, 'breakfast', { activeProfile: 'everyone', portionScaled: true }).score;
  const luScore = calculateMealFitScore(multiRecipe, 'lunch', { activeProfile: 'everyone', portionScaled: true }).score;
  assert.ok(bfScore > luScore, `Expected breakfast score (${bfScore}) > lunch score (${luScore})`);

  const bestFit = calculateMealFitScore(multiRecipe, 'all', { activeProfile: 'everyone', portionScaled: true });
  assert.equal(bestFit.mealType, 'breakfast');
  assert.equal(bestFit.score, bfScore);

  const badgeHtml = renderFitScoreBadge(multiRecipe, 'all', { showLabel: true });
  assert.match(badgeHtml, /data-meal-type="breakfast"/);
  assert.match(badgeHtml, /Breakfast/);
  assert.match(badgeHtml, new RegExp(`${Math.round(bfScore)}%`));

  const crossbarHtml = renderMacroBreakdownCrossbar(multiRecipe, 'original');
  assert.match(crossbarHtml, /Best: Breakfast/);
  console.log('✓ R6: Multi-meal-type best Fit Score & metrics selection passed');
}

console.log('\nALL 6 PARSER, MAPPING, NOTES & BEST FIT SCORE TESTS PASSED ✅');
