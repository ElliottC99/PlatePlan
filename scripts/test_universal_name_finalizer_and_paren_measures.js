import assert from 'node:assert/strict';

global.window = global.window || {};
global.localStorage = global.localStorage || {
  getItem: () => null,
  setItem: () => {},
  removeItem: () => {}
};

const { parseIngredientString } = await import('../src/services/RecipeIngredientParser.js');

// ---------------------------------------------------------------------------
// 1. Loose measures with explicit parenthetical measurements & UK quantifiers
// ---------------------------------------------------------------------------
{
  const drizzleOil = parseIngredientString('A drizzle (1 tbsp) of olive oil');
  assert.equal(drizzleOil.qty, 15, 'Should use explicit (1 tbsp) = 15ml instead of drizzle estimate');
  assert.equal(drizzleOil.unit, 'ml');
  assert.equal(drizzleOil.name, 'Olive Oil');

  const pinchBasil = parseIngredientString('A pinch (5g/⅛oz) of fresh basil');
  assert.equal(pinchBasil.qty, 5, 'Should use explicit (5g/⅛oz) = 5g instead of pinch estimate');
  assert.equal(pinchBasil.unit, 'g');
  assert.equal(pinchBasil.name, 'Fresh Basil');

  const handfulCoriander = parseIngredientString('A small handful (15g) of fresh coriander/cilantro, roughly chopped');
  assert.equal(handfulCoriander.qty, 15);
  assert.equal(handfulCoriander.unit, 'g');
  assert.equal(handfulCoriander.name, 'Fresh Coriander');
  assert.match(handfulCoriander.notes, /roughly chopped/i);

  const splashSoy = parseIngredientString('A splash (1 tbsp) of soy sauce');
  assert.equal(splashSoy.qty, 15);
  assert.equal(splashSoy.unit, 'ml');
  assert.equal(splashSoy.name, 'Soy Sauce');

  const knobGinger = parseIngredientString('A knob (15g) of fresh ginger');
  assert.equal(knobGinger.qty, 15);
  assert.equal(knobGinger.unit, 'g');
  assert.equal(knobGinger.name, 'Fresh Ginger');

  const glugOil = parseIngredientString('A glug of olive oil');
  assert.equal(glugOil.unit, 'ml', 'A glug of olive oil should convert to ml, not qty');
  assert.equal(glugOil.name, 'Olive Oil');

  const dollopYogurt = parseIngredientString('A dollop of Greek yogurt');
  assert.equal(dollopYogurt.unit, 'g', 'A dollop of Greek yogurt should convert to g, not qty');
  assert.equal(dollopYogurt.name, 'Greek Yogurt');
  console.log('✓ 1. Loose measures with explicit parentheticals & UK quantifiers passed');
}

// ---------------------------------------------------------------------------
// 2. Ginger / dimensioned root items (cm/in slashes + thumb-sized + parentheticals)
// ---------------------------------------------------------------------------
{
  const gingerCmIn = parseIngredientString('4cm/1½in piece of fresh ginger');
  assert.equal(gingerCmIn.qty, 8, '4cm * 2g/cm = 8g');
  assert.equal(gingerCmIn.unit, 'g');
  assert.equal(gingerCmIn.name, 'Fresh Ginger');

  const gingerInCm = parseIngredientString('1½in/4cm piece of fresh ginger, peeled');
  assert.equal(gingerInCm.qty, 8);
  assert.equal(gingerInCm.unit, 'g');
  assert.equal(gingerInCm.name, 'Fresh Ginger');

  const thumbGingerCm = parseIngredientString('A thumb-sized piece (2.5cm) of fresh ginger, peeled and finely grated');
  assert.equal(thumbGingerCm.qty, 5);
  assert.equal(thumbGingerCm.unit, 'g');
  assert.equal(thumbGingerCm.name, 'Fresh Ginger');
  assert.match(thumbGingerCm.notes, /peeled and finely grated/i);

  const thumbGingerGrams = parseIngredientString('A thumb-sized piece (20g) of fresh ginger, grated');
  assert.equal(thumbGingerGrams.qty, 20);
  assert.equal(thumbGingerGrams.unit, 'g');
  assert.equal(thumbGingerGrams.name, 'Fresh Ginger');

  const cmGingerWithGrams = parseIngredientString('2.5cm piece of fresh ginger (about 15g), finely grated');
  assert.equal(cmGingerWithGrams.qty, 15, 'Explicit (about 15g) should override 2.5cm estimate');
  assert.equal(cmGingerWithGrams.unit, 'g');
  assert.equal(cmGingerWithGrams.name, 'Fresh Ginger');
  console.log('✓ 2. Ginger cm/in slashes, thumb-sized pieces & parentheticals passed');
}

// ---------------------------------------------------------------------------
// 3. Compound multiplier branch (compMatch) strips parens & comma notes cleanly
// ---------------------------------------------------------------------------
{
  const compTomatoes = parseIngredientString('2 x 400g tins chopped tomatoes (drained), organic');
  assert.equal(compTomatoes.qty, 800);
  assert.equal(compTomatoes.unit, 'g');
  assert.equal(compTomatoes.name, 'Chopped Tomatoes');
  assert.doesNotMatch(compTomatoes.name, /[(),]/);

  // Regression: "(1 in total)" must NOT falsely match as "1 inch"
  const knobInTotal = parseIngredientString('A knob (1 in total) of butter');
  assert.equal(knobInTotal.qty, 15, 'Should keep 15g knob, not misread "(1 in total)" as 1 inch');
  assert.equal(knobInTotal.name, 'Butter');

  // Regression: containerMatch uses finalizeIngredientName (strips exposed "of")
  const tinDrainedOf = parseIngredientString('1 tin (400g) (drained) of chopped tomatoes');
  assert.equal(tinDrainedOf.qty, 400);
  assert.equal(tinDrainedOf.name, 'Chopped Tomatoes');

  // Regression: numbered UK loose quantifiers
  const twoGlugs = parseIngredientString('2 glugs of olive oil');
  assert.equal(twoGlugs.qty, 30);
  assert.equal(twoGlugs.unit, 'ml');
  assert.equal(twoGlugs.name, 'Olive Oil');

  // Regression: 3-way slash chain with qualifier ("scant ½ cup", "generous 1 cup")
  const scantVinegar = parseIngredientString('100ml/3½fl oz/scant ½ cup apple cider vinegar');
  assert.equal(scantVinegar.qty, 100);
  assert.equal(scantVinegar.unit, 'ml');
  assert.equal(scantVinegar.name, 'Apple Cider Vinegar');

  const generousOats = parseIngredientString('100g / generous 1 cup rolled oats');
  assert.equal(generousOats.qty, 100);
  assert.equal(generousOats.unit, 'g');
  assert.equal(generousOats.name, 'Rolled Oats');
  console.log('✓ 3. Compound multiplier, container & edge-case finalization passed');
}

console.log('\nALL UNIVERSAL NAME FINALIZER & PAREN MEASURE TESTS PASSED ✅');
