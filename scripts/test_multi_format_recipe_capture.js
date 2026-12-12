import assert from 'node:assert/strict';

global.localStorage = global.localStorage || {
  getItem: () => null,
  setItem: () => {},
  removeItem: () => {},
  clear: () => {}
};
global.window = global.window || {
  PLATEPLAN_FIREBASE: { aiModel: 'gemini-2.5-flash' },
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
  extractRecipeFromHtml,
  importRecipeFromHtml,
  assessParseConfidence,
  encodeClipperPayload,
  decodeClipperPayload,
  buildBookmarkletCode
} = await import('../src/services/RecipeImporter.js');
const {
  parseRecipeWithGemini,
  testGeminiApiKey,
  RECIPE_RESPONSE_SCHEMA
} = await import('../src/services/RecipeAiParserService.js');
const { whitelistPreferences } = await import('../src/services/PreferenceRepository.js');

const sampleBank = [
  { id: 'ing_chicken', name: 'Chicken Breast', category: 'Meat & Poultry', aliases: ['chicken'] },
  { id: 'ing_garlic', name: 'Garlic', category: 'Fruit & Vegetables', aliases: ['garlic cloves'] },
  { id: 'ing_passata', name: 'Passata', category: 'Cupboard & Tins', aliases: ['tomato passata'] }
];

// 1. JSON-LD (@graph + HowToSection + omitted prep/cook times stay null)
{
  const html = `
    <html><head>
      <script type="application/ld+json">
      {
        "@context": "https://schema.org",
        "@graph": [
          { "@type": "WebPage", "name": "Blog" },
          {
            "@type": ["Recipe"],
            "name": "Garlic Chicken &amp; Passata Bake",
            "image": [{ "url": "https://example.com/pic.jpg" }],
            "recipeYield": "4 servings",
            "recipeIngredient": ["500g chicken breast", "2 cloves garlic", "400g passata"],
            "recipeInstructions": [
              {
                "@type": "HowToSection",
                "name": "Bake",
                "itemListElement": [
                  { "@type": "HowToStep", "text": "Brown the chicken in a pan." },
                  { "@type": "HowToStep", "text": "Pour over passata and bake 25 mins." }
                ]
              }
            ]
          }
        ]
      }
      </script>
    </head></html>
  `;
  const rec = extractRecipeFromHtml(html, 'https://example.com/bake', sampleBank);
  assert.ok(rec, 'JSON-LD recipe should be extracted');
  assert.equal(rec._parsedBy, 'json-ld');
  assert.equal(rec.title, 'Garlic Chicken & Passata Bake');
  assert.equal(rec.servings, 4);
  assert.equal(rec.prepTime, null, 'Omitted prepTime must remain null, not {0,0}');
  assert.equal(rec.cookTime, null, 'Omitted cookTime must remain null, not {0,0}');
  assert.equal(rec.sourceType, 'online');
  assert.equal(rec.sourceUrl, 'https://example.com/bake');
  assert.equal(rec.ingredients.length, 3);
  assert.equal(rec.ingredients[0].ingredientId, 'ing_chicken');
  assert.equal(rec.methodSteps.length, 2);
}

// 2. HTML Microdata fallback (runs cleanly in Node without DOMParser)
{
  const microdataHtml = `
    <div itemscope itemtype="https://schema.org/Recipe">
      <h1 itemprop="name">Quick Microdata Curry</h1>
      <span itemprop="recipeYield">2 portions</span>
      <meta itemprop="prepTime" content="PT10M" />
      <meta itemprop="cookTime" content="PT25M" />
      <ul>
        <li itemprop="recipeIngredient">300g chicken breast</li>
        <li itemprop="recipeIngredient">200g passata</li>
      </ul>
      <ol itemprop="recipeInstructions">
        <li>Sear the chicken breast.</li>
        <li>Simmer with passata until cooked through.</li>
      </ol>
    </div>
  `;
  const rec = extractRecipeFromHtml(microdataHtml, 'https://site.test/curry', sampleBank);
  assert.ok(rec, 'Microdata recipe should be extracted');
  assert.equal(rec._parsedBy, 'microdata');
  assert.equal(rec.servings, 2);
  assert.deepEqual(rec.prepTime, { hours: 0, minutes: 10 });
  assert.deepEqual(rec.cookTime, { hours: 0, minutes: 25 });
  assert.equal(rec.ingredients.length, 2);
  assert.equal(rec.methodSteps.length, 2);
}

// 3. WPRM recipe-card DOM fallback + importRecipeFromHtml null times check
{
  const wprmHtml = `
    <div class="wprm-recipe">
      <h2 class="wprm-recipe-name">WPRM Garlic Chicken</h2>
      <ul>
        <li class="wprm-recipe-ingredient">400g chicken breast</li>
        <li class="wprm-recipe-ingredient">3 cloves garlic</li>
      </ul>
      <div class="wprm-recipe-instruction-text">Roast garlic and chicken together.</div>
    </div>
  `;
  const rec = extractRecipeFromHtml(wprmHtml, '', sampleBank);
  assert.ok(rec, 'WPRM DOM card should be extracted');
  assert.equal(rec._parsedBy, 'dom-card');
  assert.equal(rec.ingredients.length, 2);
  assert.equal(rec.methodSteps.length, 1);

  const plainFallback = importRecipeFromHtml('Simple Soup\nIngredients:\n400g passata\nMethod:\n1. Heat passata.', '', sampleBank);
  assert.ok(!plainFallback.prepTime || plainFallback.prepTime.minutes === '', 'importRecipeFromHtml must not fabricate 15m prepTime');
  assert.ok(!plainFallback.cookTime || plainFallback.cookTime.minutes === '', 'importRecipeFromHtml must not fabricate 30m cookTime');
}

// 4. Parse confidence scoring
{
  const goodConf = assessParseConfidence({
    title: 'Garlic Chicken',
    ingredients: [{ raw: '500g chicken' }, { raw: '2 cloves garlic' }],
    methodSteps: ['Cook chicken', 'Serve hot']
  }, 'Garlic Chicken\n500g chicken\n2 cloves garlic\nCook chicken');
  assert.equal(goodConf.needsAiRescue, false, 'Clean recipe should not trigger AI rescue');

  const messyConf = assessParseConfidence({
    title: 'Imported Recipe',
    ingredients: [{ raw: 'just throw some chicken and garlic in a pan with passata and cook for twenty mins omg so good #fyp' }],
    methodSteps: []
  }, 'just throw some chicken and garlic in a pan with passata and cook for twenty mins omg so good #fyp '.repeat(5));
  assert.equal(messyConf.needsAiRescue, true, 'Mangled caption with 0 steps must trigger AI rescue');
}

// 5. PreferenceRepository whitelist preserves preferences.ai
{
  const cleaned = whitelistPreferences({
    ai: { geminiApiKey: 'AIzaTest123', geminiModel: 'gemini-2.5-flash' },
    unknownKey: 'dropped'
  });
  assert.deepEqual(cleaned.ai, { geminiApiKey: 'AIzaTest123', geminiModel: 'gemini-2.5-flash' });
  assert.equal(cleaned.unknownKey, undefined);
}

// 6. RecipeAiParserService (no key, 429 quota, mocked multimodal success)
{
  const noKeyRes = await parseRecipeWithGemini({ text: 'test', apiKey: '' });
  assert.equal(noKeyRes.ok, false);
  assert.equal(noKeyRes.errorCode, 'NO_API_KEY');

  const origFetch = global.fetch;
  try {
    // 429 quota fallback
    global.fetch = async () => ({ ok: false, status: 429, json: async () => ({}) });
    const quotaRes = await parseRecipeWithGemini({ text: 'messy tiktok', apiKey: 'AIzaTest' });
    assert.equal(quotaRes.ok, false);
    assert.equal(quotaRes.errorCode, 'QUOTA_EXCEEDED');

    // Multimodal 2-image + Pantry seeding success
    let capturedBody = null;
    global.fetch = async (_url, opts) => {
      capturedBody = JSON.parse(opts.body);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [{
            content: {
              parts: [{
                text: JSON.stringify({
                  title: 'Ottolenghi Chicken Traybake',
                  servings: 4,
                  prepMinutes: 0,
                  cookMinutes: 45,
                  sourceType: 'book',
                  sourceBook: 'Simple',
                  sourcePage: '142',
                  mealSuitability: ['Dinner'],
                  ingredientSections: [{
                    sectionTitle: 'Main Ingredients',
                    ingredients: [
                      { raw: '600g chicken breast', qty: 600, unit: 'g', name: 'Chicken Breast' },
                      { raw: '3 cloves garlic', qty: 3, unit: 'clove', name: 'Garlic' }
                    ]
                  }],
                  methodSteps: ['Season chicken and garlic.', 'Roast at 200C for 45 mins.']
                })
              }]
            }
          }]
        })
      };
    };

    const okRes = await parseRecipeWithGemini({
      text: '',
      images: [
        { base64: 'AAA', mimeType: 'image/jpeg' },
        { base64: 'BBB', mimeType: 'image/jpeg' },
        { base64: 'CCC', mimeType: 'image/jpeg' } // should cap at 2
      ],
      ingredientsBank: sampleBank,
      apiKey: 'AIzaTest',
      model: 'gemini-2.5-flash'
    });
    assert.equal(okRes.ok, true);
    assert.equal(okRes.recipe.title, 'Ottolenghi Chicken Traybake');
    assert.equal(okRes.recipe.sourceType, 'book');
    assert.equal(okRes.recipe.sourceBook, 'Simple');
    assert.equal(okRes.recipe.prepTime, null, '0 prepMinutes must stay null');
    assert.deepEqual(okRes.recipe.cookTime, { hours: 0, minutes: 45 });
    assert.equal(okRes.recipe.ingredients[0].ingredientId, 'ing_chicken');
    assert.equal(okRes.recipe.ingredients[0].productId, undefined, 'AI output must never pin productId');
    assert.equal(okRes.recipe.ingredients[1].unit, 'qty', 'Gemini non-canonical unit (clove) must normalize to strict g/ml/qty');

    const imgParts = capturedBody.contents[0].parts.filter(p => p.inline_data);
    assert.equal(imgParts.length, 2, 'Multimodal request must cap at 2 images');
    assert.deepEqual(capturedBody.generationConfig.responseSchema, RECIPE_RESPONSE_SCHEMA);
    assert.ok(capturedBody.system_instruction.parts[0].text.includes('Chicken Breast'), 'System prompt must include Pantry vocabulary');

    // Empty Gemini payload must return PARSE_FAILED
    global.fetch = async () => ({
      ok: true,
      status: 200,
      json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify({ title: '', ingredientSections: [], methodSteps: [] }) }] } }] })
    });
    const emptyRes = await parseRecipeWithGemini({ text: 'nonsense', apiKey: 'AIzaTest' });
    assert.equal(emptyRes.ok, false);
    assert.equal(emptyRes.errorCode, 'PARSE_FAILED');

    // testGeminiApiKey
    global.fetch = async () => ({ ok: true, status: 200, json: async () => ({}) });
    const testOk = await testGeminiApiKey('AIzaTest', 'gemini-2.5-flash');
    assert.equal(testOk.ok, true);
  } finally {
    global.fetch = origFetch;
  }
}

// 7. Clipper payload Unicode round-trip & bookmarklet generation
{
  const payload = {
    v: 1,
    url: 'https://bbcgoodfood.com/recipes/creme-fraiche-chicken',
    title: 'Crème Fraîche Chicken — ½ Pot 🍗',
    jsonLd: { name: 'Crème Fraîche Chicken', recipeIngredient: ['½ cup crème fraîche'] }
  };
  const encoded = encodeClipperPayload(payload);
  const decoded = decodeClipperPayload(`#import=${encoded}`);
  assert.deepEqual(decoded, payload);

  const bm = buildBookmarkletCode('https://elliottc99.github.io/PlatePlan/');
  assert.ok(bm.startsWith('javascript:'), 'Bookmarklet must start with javascript:');
  assert.ok(bm.includes('#import='), 'Bookmarklet must target #import= hash');
}

console.log('✅ Multi-format recipe capture (HTML/Microdata/DOM, Gemini AI rescue, Settings whitelist, Clipper) tests passed!');
