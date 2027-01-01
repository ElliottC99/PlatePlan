import assert from 'node:assert/strict';

global.window = global.window || {};
global.localStorage = global.localStorage || {
  getItem: () => null,
  setItem: () => {},
  removeItem: () => {}
};

const {
  parseIngredientString,
  cleanIngredientPhraseForAlias,
  matchIngredientTaxonomy
} = await import('../src/services/RecipeIngredientParser.js');

// ---------------------------------------------------------------------------
// R1: Slash-separated & chained dual/triple unit cleanup (zero volume leakage)
// ---------------------------------------------------------------------------
{
  const soy = parseIngredientString('15ml/1 tbsp soy sauce');
  assert.equal(soy.qty, 15);
  assert.equal(soy.unit, 'ml');
  assert.equal(soy.name, 'Soy Sauce');

  const oil = parseIngredientString('1 tbsp / 15ml olive oil');
  assert.equal(oil.qty, 15);
  assert.equal(oil.unit, 'ml');
  assert.equal(oil.name, 'Olive Oil');

  const sugar = parseIngredientString('2 tsp/10g caster sugar');
  assert.equal(sugar.qty, 10);
  assert.equal(sugar.unit, 'g');
  assert.equal(sugar.name, 'Caster Sugar');

  const triple = parseIngredientString('120ml / 4 fl oz / ½ cup oat milk');
  assert.equal(triple.qty, 120);
  assert.equal(triple.unit, 'ml');
  assert.equal(triple.name, 'Oat Milk');

  const tripleImperialFirst = parseIngredientString('½ cup / 4 fl oz / 120ml oat milk');
  assert.equal(tripleImperialFirst.qty, 120);
  assert.equal(tripleImperialFirst.unit, 'ml');
  assert.equal(tripleImperialFirst.name, 'Oat Milk');

  const comma = parseIngredientString('1,000ml / 1¾ pints vegetable stock');
  assert.equal(comma.waterMl, 1000);
  assert.equal(comma.name, 'Vegetable Stock Cube');

  const rangeSlash = parseIngredientString('200-250g/7-9oz firm tofu');
  assert.equal(rangeSlash.unit, 'g');
  assert.equal(rangeSlash.name, 'Firm Tofu');
  assert.doesNotMatch(rangeSlash.name, /oz|\//i);

  assert.equal(cleanIngredientPhraseForAlias('15ml/1 tbsp soy sauce'), 'soy sauce');
  assert.equal(cleanIngredientPhraseForAlias('120ml / 4 fl oz / ½ cup oat milk'), 'oat milk');
  console.log('✓ R1: Slash & chained dual/triple unit cleanup passed');
}

// ---------------------------------------------------------------------------
// R2: Metric (g/ml) preference over qty for containers & produce parentheticals
// ---------------------------------------------------------------------------
{
  const tofuBlock = parseIngredientString('1 Block (280g) tofu');
  assert.equal(tofuBlock.qty, 280);
  assert.equal(tofuBlock.unit, 'g');
  assert.equal(tofuBlock.name, 'Tofu');

  const tofuBefore = parseIngredientString('1 (280g) block firm tofu');
  assert.equal(tofuBefore.qty, 280);
  assert.equal(tofuBefore.unit, 'g');
  assert.equal(tofuBefore.name, 'Firm Tofu');

  const tofuTrailing = parseIngredientString('1 block firm tofu (280g)');
  assert.equal(tofuTrailing.qty, 280);
  assert.equal(tofuTrailing.unit, 'g');
  assert.equal(tofuTrailing.name, 'Firm Tofu');

  const twoTins = parseIngredientString('2 tins (400g) chopped tomatoes');
  assert.equal(twoTins.qty, 800);
  assert.equal(twoTins.unit, 'g');
  assert.equal(twoTins.name, 'Chopped Tomatoes');

  const twoTinsTotal = parseIngredientString('2 tins (800g total) chopped tomatoes');
  assert.equal(twoTinsTotal.qty, 800);
  assert.equal(twoTinsTotal.unit, 'g');
  assert.equal(twoTinsTotal.name, 'Chopped Tomatoes');

  const coconutCan = parseIngredientString('1 can (400ml) coconut milk');
  assert.equal(coconutCan.qty, 400);
  assert.equal(coconutCan.unit, 'ml');
  assert.equal(coconutCan.name, 'Coconut Milk');

  const drainedChickpeas = parseIngredientString('1 tin (400g, 240g drained) chickpeas');
  assert.equal(drainedChickpeas.qty, 240);
  assert.equal(drainedChickpeas.unit, 'g');
  assert.equal(drainedChickpeas.name, 'Chickpeas');

  const plainProduce = parseIngredientString('2 onions (about 200g)');
  assert.equal(plainProduce.qty, 200);
  assert.equal(plainProduce.unit, 'g');
  assert.equal(plainProduce.name, 'Onions');

  const produceEach = parseIngredientString('2 sweet potatoes (200g each)');
  assert.equal(produceEach.qty, 400);
  assert.equal(produceEach.unit, 'g');
  assert.equal(produceEach.name, 'Sweet Potatoes');

  const blockWithWeightFirst = parseIngredientString('280g block tofu');
  assert.equal(blockWithWeightFirst.qty, 280);
  assert.equal(blockWithWeightFirst.unit, 'g');
  assert.equal(blockWithWeightFirst.name, 'Tofu');

  const trailingParenContainer = parseIngredientString('1 tin (400g) chopped tomatoes (drained, rinsed)');
  assert.equal(trailingParenContainer.qty, 400);
  assert.equal(trailingParenContainer.unit, 'g');
  assert.equal(trailingParenContainer.name, 'Chopped Tomatoes');

  const slashDrained = parseIngredientString('1 tin (400g / 240g drained) chickpeas');
  assert.equal(slashDrained.qty, 240);
  assert.equal(slashDrained.unit, 'g');
  assert.equal(slashDrained.name, 'Chickpeas');

  const multiParenCan = parseIngredientString('1 can (full fat) coconut milk (400ml)');
  assert.equal(multiParenCan.qty, 400);
  assert.equal(multiParenCan.unit, 'ml');
  assert.equal(multiParenCan.name, 'Coconut Milk');
  console.log('✓ R2: Metric (g/ml) over qty preference passed');
}

// ---------------------------------------------------------------------------
// R3: Fresh Basil (identical-name sub-type with stale sub.aliases) maps to root item
// ---------------------------------------------------------------------------
{
  const pantry = [
    {
      id: 'root_fresh_basil',
      name: 'Fresh Basil',
      category: 'Herbs & Spices',
      aliases: [],
      subtypes: [
        {
          id: 'sub_fresh_basil',
          name: 'Fresh Basil',
          aliases: ['fresh basil', 'basil', 'fresh basil leaves']
        },
        {
          id: 'sub_thai_basil',
          name: 'Thai Basil',
          aliases: ['thai basil']
        }
      ]
    }
  ];

  // Exact match with stale sub.aliases: must promote to root item
  const exactBasil = matchIngredientTaxonomy({ name: 'Fresh Basil' }, pantry);
  assert.equal(exactBasil.ingredientId, 'root_fresh_basil');
  assert.equal(exactBasil.subtypeId, null, 'Fresh Basil must map to root item even when sub-type has stale alias');

  // Alias match ("Basil") with stale sub.aliases on identical-name sub-type: must promote to root item
  const shortBasil = matchIngredientTaxonomy({ name: 'Basil' }, pantry);
  assert.equal(shortBasil.ingredientId, 'root_fresh_basil');
  assert.equal(shortBasil.subtypeId, null, 'Stale alias on identical-name sub-type must resolve to root item');

  // Scored fallback ("Fresh Basil Leaves Chopped"): must resolve to root item
  const choppedBasil = matchIngredientTaxonomy({ name: 'Fresh Basil Leaves Chopped' }, pantry);
  assert.equal(choppedBasil.ingredientId, 'root_fresh_basil');
  assert.equal(choppedBasil.subtypeId, null, 'Scored match must resolve to root item over identical-name sub-type');

  // Distinct sub-type ("Thai Basil") must still match the sub-type
  const thaiBasil = matchIngredientTaxonomy({ name: 'Thai Basil' }, pantry);
  assert.equal(thaiBasil.ingredientId, 'root_fresh_basil');
  assert.equal(thaiBasil.subtypeId, 'sub_thai_basil');
  console.log('✓ R3: Root-item priority over identical-name sub-type stale aliases passed');
}

console.log('\nALL SLASH-UNIT, METRIC-OVER-QTY & ROOT-ALIAS TESTS PASSED ✅');
