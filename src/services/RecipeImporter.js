/**
 * src/services/RecipeImporter.js (v3.32.4)
 * Modern recipe scraping, JSON-LD microdata extraction,
 * HTML microdata normalization, and facade re-exports for RecipeIngredientParser and RecipeParserService.
 */

import {
  toTitleCase,
  UNICODE_FRACTIONS,
  UNIT_MAP,
  parseQuantity,
  normalizeUnit,
  parseIngredientString,
  detectZestedCitrus,
  stemIngredientName,
  cleanIngredientPhraseForAlias,
  matchIngredientTaxonomy
} from './RecipeIngredientParser.js';

import {
  unpackCollapsedIngredients,
  unpackAndSplitRecipeBlocks,
  parseSingleRecipeText,
  parseBulkRecipeText
} from './RecipeParserService.js';

export {
  toTitleCase,
  UNICODE_FRACTIONS,
  UNIT_MAP,
  parseQuantity,
  normalizeUnit,
  parseIngredientString,
  detectZestedCitrus,
  stemIngredientName,
  cleanIngredientPhraseForAlias,
  matchIngredientTaxonomy,
  unpackCollapsedIngredients,
  unpackAndSplitRecipeBlocks,
  parseSingleRecipeText,
  parseBulkRecipeText
};

export function parseIsoDuration(durationStr) {
  if (!durationStr || typeof durationStr !== 'string') return null;
  const trimmed = durationStr.trim();
  if (!trimmed) return null;
  const match = trimmed.match(/P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/i);
  if (match && (match[1] || match[2] || match[3])) {
    const days = parseInt(match[1] || 0, 10);
    const hours = parseInt(match[2] || 0, 10) + (days * 24);
    const mins = parseInt(match[3] || 0, 10);
    if (hours === 0 && mins === 0) return null;
    return { hours, minutes: mins };
  }
  const simpleMin = trimmed.match(/(\d+)\s*min/i);
  if (simpleMin) {
    const mins = parseInt(simpleMin[1], 10);
    if (mins > 0) return { hours: Math.floor(mins / 60), minutes: mins % 60 };
  }
  return null;
}

export function parseNutritionNumber(val) {
  if (val === undefined || val === null) return 0;
  if (typeof val === 'number') return val;
  const match = String(val).match(/([\d\.]+)/);
  return match ? parseFloat(match[1]) : 0;
}

export function flattenRecipeInstructions(instructions) {
  if (!instructions) return [];
  if (typeof instructions === 'string') {
    return instructions.split(/\n+/).map(s => s.trim()).filter(Boolean);
  }
  if (!Array.isArray(instructions)) return [];
  const steps = [];
  instructions.forEach(step => {
    if (!step) return;
    if (typeof step === 'string') {
      steps.push(step.trim());
    } else if (typeof step === 'object') {
      if (step['@type'] === 'HowToSection' && Array.isArray(step.itemListElement)) {
        step.itemListElement.forEach(sub => {
          if (sub && sub.text) steps.push(sub.text.trim());
          else if (typeof sub === 'string') steps.push(sub.trim());
        });
      } else if (step.text) {
        steps.push(step.text.trim());
      }
    }
  });
  return steps.filter(Boolean);
}

function decodeBasicHtmlEntities(str) {
  return String(str || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&frac12;/gi, '½')
    .replace(/&frac14;/gi, '¼')
    .replace(/&frac34;/gi, '¾')
    .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(parseInt(n, 10)));
}

function stripTagsToText(html) {
  return decodeBasicHtmlEntities(String(html || '').replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Pure-JS HTML microdata & common recipe-card DOM extractor (runs identically in browser and Node).
 */
function extractRecipeFromMicrodataOrDom(html, sourceUrl = '', ingredientsBank = []) {
  const str = String(html || '');
  if (!str) return null;

  // 1. Schema.org Microdata (itemprop="recipeIngredient" / itemprop="recipeInstructions")
  const hasMicrodata = /itemprop=["'](?:recipeIngredient|ingredients|recipeInstructions)["']/i.test(str);
  if (hasMicrodata) {
    const extractMetaOrTagProp = (propName) => {
      const metaFirst = new RegExp(`<meta[^>]+itemprop=["']${propName}["'][^>]+content=["']([^"']+)["']`, 'i').exec(str)
        || new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+itemprop=["']${propName}["']`, 'i').exec(str)
        || new RegExp(`<time[^>]+itemprop=["']${propName}["'][^>]+datetime=["']([^"']+)["']`, 'i').exec(str)
        || new RegExp(`<time[^>]+datetime=["']([^"']+)["'][^>]+itemprop=["']${propName}["']`, 'i').exec(str)
        || new RegExp(`<(?!meta\\b)(?:h[1-6]|span|p|div|time|li)[^>]+itemprop=["']${propName}["'][^>]*>([\\s\\S]*?)<\\/(?:h[1-6]|span|p|div|time|li)>`, 'i').exec(str);
      return metaFirst ? stripTagsToText(metaFirst[1]) : '';
    };

    const rawName = extractMetaOrTagProp('name')
      || (() => { const h1 = str.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i); return h1 ? stripTagsToText(h1[1]) : ''; })();
    const title = rawName ? toTitleCase(rawName) : 'Imported Recipe';

    const yieldRaw = extractMetaOrTagProp('recipeYield');
    const yieldNum = yieldRaw ? yieldRaw.match(/\d+/) : null;
    const servings = yieldNum ? parseInt(yieldNum[0], 10) : null;

    const prepRaw = extractMetaOrTagProp('prepTime');
    const cookRaw = extractMetaOrTagProp('cookTime');

    const rawIngredients = [];
    const ingRegex = /<(?:li|span|p|div)[^>]+itemprop=["'](?:recipeIngredient|ingredients)["'][^>]*>([\s\S]*?)<\/(?:li|span|p|div)>/gi;
    let m;
    while ((m = ingRegex.exec(str)) !== null) {
      const txt = stripTagsToText(m[1]);
      if (txt) rawIngredients.push(txt);
    }

    const instructions = [];
    const stepRegex = /<(ol|ul|li|p|span)[^>]+itemprop=["']recipeInstructions["'][^>]*>([\s\S]*?)<\/\1>/gi;
    while ((m = stepRegex.exec(str)) !== null) {
      const innerLis = m[2].match(/<li[^>]*>[\s\S]*?<\/li>/gi);
      if (innerLis && innerLis.length > 0) {
        innerLis.forEach(li => {
          const txt = stripTagsToText(li);
          if (txt) instructions.push(txt);
        });
      } else {
        const txt = stripTagsToText(m[2]);
        if (txt) instructions.push(txt);
      }
    }
    if (instructions.length === 0) {
      const divStepRegex = /<div[^>]+itemprop=["']recipeInstructions["'][^>]*>([\s\S]*?)(?:<\/section>|<\/article>|$)/i;
      const dm = divStepRegex.exec(str);
      if (dm) {
        const innerSteps = dm[1].match(/<(?:li|p)[^>]*>[\s\S]*?<\/(?:li|p)>/gi) || [];
        innerSteps.forEach(s => {
          const txt = stripTagsToText(s);
          if (txt) instructions.push(txt);
        });
      }
    }

    if (rawIngredients.length > 0) {
      const zestedCitrus = detectZestedCitrus(rawIngredients);
      const parsedIngredients = rawIngredients.map(s => {
        const parsed = parseIngredientString(s, { zestedCitrus });
        return parsed ? matchIngredientTaxonomy(parsed, ingredientsBank) : null;
      }).filter(Boolean);

      return {
        title,
        imageUrl: '',
        servings,
        prepTime: parseIsoDuration(prepRaw),
        cookTime: parseIsoDuration(cookRaw),
        sourceType: sourceUrl ? 'online' : '',
        sourceUrl: sourceUrl || '',
        mealSuitability: ['Dinner'],
        ingredientSections: [{ sectionTitle: 'Main Ingredients', ingredients: parsedIngredients }],
        ingredients: parsedIngredients,
        instructions,
        methodSteps: instructions,
        _parsedBy: 'microdata'
      };
    }
  }

  // 2. Common Recipe-Card DOM patterns (WPRM, Tasty Recipes, Mediavine Create, generic recipe lists)
  const domPatterns = [
    {
      ing: /<li[^>]+class=["'][^"']*wprm-recipe-ingredient[^"']*["'][^>]*>([\s\S]*?)<\/li>/gi,
      step: /<(?:div|li)[^>]+class=["'][^"']*wprm-recipe-instruction-text[^"']*["'][^>]*>([\s\S]*?)<\/(?:div|li)>/gi,
      title: /<h[1-3][^>]+class=["'][^"']*wprm-recipe-name[^"']*["'][^>]*>([\s\S]*?)<\/h[1-3]>/i
    },
    {
      ing: /<li[^>]+class=["'][^"']*(?:tasty-recipes-ingredients|mv-create-ingredients|recipe-ingredient)[^"']*["'][^>]*>([\s\S]*?)<\/li>/gi,
      step: /<li[^>]+class=["'][^"']*(?:tasty-recipes-instructions|mv-create-instructions|recipe-instruction)[^"']*["'][^>]*>([\s\S]*?)<\/li>/gi,
      title: /<h[1-3][^>]+class=["'][^"']*(?:tasty-recipes-title|mv-create-title|recipe-title)[^"']*["'][^>]*>([\s\S]*?)<\/h[1-3]>/i
    }
  ];

  for (const pat of domPatterns) {
    const rawIngredients = [];
    let m;
    while ((m = pat.ing.exec(str)) !== null) {
      const txt = stripTagsToText(m[1]);
      if (txt) rawIngredients.push(txt);
    }
    if (rawIngredients.length === 0) continue;

    const instructions = [];
    while ((m = pat.step.exec(str)) !== null) {
      const txt = stripTagsToText(m[1]);
      if (txt) instructions.push(txt);
    }
    const titleMatch = str.match(pat.title) || str.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
    const title = titleMatch ? toTitleCase(stripTagsToText(titleMatch[1])) : 'Imported Recipe';
    const zestedCitrus = detectZestedCitrus(rawIngredients);
    const parsedIngredients = rawIngredients.map(s => {
      const parsed = parseIngredientString(s, { zestedCitrus });
      return parsed ? matchIngredientTaxonomy(parsed, ingredientsBank) : null;
    }).filter(Boolean);

    return {
      title,
      imageUrl: '',
      servings: null,
      prepTime: null,
      cookTime: null,
      sourceType: sourceUrl ? 'online' : '',
      sourceUrl: sourceUrl || '',
      mealSuitability: ['Dinner'],
      ingredientSections: [{ sectionTitle: 'Main Ingredients', ingredients: parsedIngredients }],
      ingredients: parsedIngredients,
      instructions,
      methodSteps: instructions,
      _parsedBy: 'dom-card'
    };
  }

  return null;
}

/**
 * Extracts schema.org/Recipe JSON-LD, HTML Microdata, or common recipe-card DOM blocks.
 */
export function extractRecipeFromHtml(html, sourceUrl = '', ingredientsBank = []) {
  if (!html || typeof html !== 'string') return null;

  let recipeData = null;
  const scriptRegex = /<script\s+[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match;

  while ((match = scriptRegex.exec(html)) !== null) {
    try {
      const parsedJson = JSON.parse(match[1]);
      const items = Array.isArray(parsedJson) ? parsedJson : (parsedJson['@graph'] || [parsedJson]);
      for (const item of items) {
        if (!item) continue;
        const type = Array.isArray(item['@type']) ? item['@type'] : [item['@type']];
        if (type.some(t => String(t).toLowerCase() === 'recipe')) {
          recipeData = item;
          break;
        }
      }
    } catch (_e) {}
    if (recipeData) break;
  }

  if (recipeData) {
    const rawTitle = recipeData.name || recipeData.headline || 'Imported Recipe';
    const title = toTitleCase(decodeBasicHtmlEntities(rawTitle));
    let imageUrl = '';
    if (typeof recipeData.image === 'string') imageUrl = recipeData.image;
    else if (Array.isArray(recipeData.image)) {
      const firstImg = recipeData.image[0];
      imageUrl = typeof firstImg === 'string' ? firstImg : (firstImg?.url || '');
    } else if (recipeData.image && typeof recipeData.image === 'object') {
      imageUrl = recipeData.image.url || '';
    }

    let servings = null;
    if (recipeData.recipeYield) {
      const yieldStr = Array.isArray(recipeData.recipeYield) ? recipeData.recipeYield[0] : String(recipeData.recipeYield);
      const yieldNum = String(yieldStr).match(/\d+/);
      if (yieldNum) servings = parseInt(yieldNum[0], 10);
    }

    const prepTime = parseIsoDuration(recipeData.prepTime);
    const cookTime = parseIsoDuration(recipeData.cookTime);

    const rawIngredients = Array.isArray(recipeData.recipeIngredient) ? recipeData.recipeIngredient : [];
    const decodedIngredients = rawIngredients.map(decodeBasicHtmlEntities);
    const zestedCitrus = detectZestedCitrus(decodedIngredients);
    const parsedIngredients = decodedIngredients.map(ingStr => {
      const parsed = parseIngredientString(ingStr, { zestedCitrus });
      return parsed ? matchIngredientTaxonomy(parsed, ingredientsBank) : null;
    }).filter(Boolean);

    const instructions = flattenRecipeInstructions(recipeData.recipeInstructions).map(decodeBasicHtmlEntities);

    return {
      title,
      imageUrl,
      servings,
      prepTime,
      cookTime,
      sourceType: sourceUrl ? 'online' : '',
      sourceUrl: sourceUrl || '',
      mealSuitability: ['Dinner'],
      ingredientSections: [{ sectionTitle: 'Main Ingredients', ingredients: parsedIngredients }],
      ingredients: parsedIngredients,
      instructions,
      methodSteps: instructions,
      _parsedBy: 'json-ld'
    };
  }

  return extractRecipeFromMicrodataOrDom(html, sourceUrl, ingredientsBank);
}

/**
 * Evaluates deterministic parse confidence to decide whether auto-escalating to
 * free-tier Gemini Flash rescue will meaningfully improve the result.
 */
export function assessParseConfidence(parsedRecipe, rawText = '') {
  const reasons = [];
  let score = 100;

  if (!parsedRecipe || typeof parsedRecipe !== 'object') {
    return { score: 0, needsAiRescue: true, reasons: ['No recipe structure detected'] };
  }

  const title = String(parsedRecipe.title || '').trim();
  if (!title || /^imported recipe$/i.test(title) || title.length < 3) {
    score -= 25;
    reasons.push('Missing or generic title');
  }

  const ings = Array.isArray(parsedRecipe.ingredients) && parsedRecipe.ingredients.length > 0
    ? parsedRecipe.ingredients
    : (parsedRecipe.ingredientSections || []).flatMap(s => s.ingredients || []);
  if (ings.length < 2) {
    score -= 45;
    reasons.push('Fewer than 2 ingredients detected');
  }

  const steps = Array.isArray(parsedRecipe.methodSteps) && parsedRecipe.methodSteps.length > 0
    ? parsedRecipe.methodSteps
    : (Array.isArray(parsedRecipe.instructions) ? parsedRecipe.instructions : []);
  if (steps.length === 0) {
    score -= 35;
    reasons.push('No method steps detected');
  }

  // Flag suspiciously long "ingredient" lines (often glued prose or method steps misclassified as ingredients)
  const proseIngs = ings.filter(i => String(i?.raw || i?.name || '').length > 110);
  if (proseIngs.length > 0) {
    score -= 25;
    reasons.push('Long prose line misclassified as ingredient');
  }

  // Flag raw text that looks like a dense single-line social caption or OCR block with few extracted lines
  const rawLen = String(rawText || '').trim().length;
  if (rawLen > 250 && (ings.length + steps.length) <= 3) {
    score -= 30;
    reasons.push('Dense raw text yielded very few structured lines');
  }

  score = Math.max(0, Math.min(100, score));
  return {
    score,
    needsAiRescue: score < 70,
    reasons
  };
}

/**
 * UTF-8 safe base64url encoder/decoder for #import= browser clipper payloads.
 */
export function encodeClipperPayload(payload) {
  const json = JSON.stringify(payload || {});
  const bytes = new TextEncoder().encode(json);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  const b64 = (typeof btoa === 'function')
    ? btoa(binary)
    : Buffer.from(bytes).toString('base64');
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decodeClipperPayload(encoded) {
  if (!encoded || typeof encoded !== 'string') return null;
  try {
    let clean = encoded.trim();
    if (clean.startsWith('#import=')) clean = clean.slice('#import='.length);
    else if (clean.startsWith('import=')) clean = clean.slice('import='.length);
    const pad = clean.length % 4 === 0 ? '' : '='.repeat(4 - (clean.length % 4));
    const b64 = clean.replace(/-/g, '+').replace(/_/g, '/') + pad;
    let bytes;
    if (typeof atob === 'function') {
      const bin = atob(b64);
      bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    } else {
      bytes = new Uint8Array(Buffer.from(b64, 'base64'));
    }
    const json = new TextDecoder().decode(bytes);
    return JSON.parse(json);
  } catch (_e) {
    return null;
  }
}

/**
 * Generates a compact, CORS-free 1-tap browser bookmarklet that extracts pruned JSON-LD
 * (or cleaned page text) from any open recipe webpage and opens PlatePlan with #import=.
 */
export function buildBookmarkletCode(appUrl = '') {
  const baseUrl = String(appUrl || 'https://elliottc99.github.io/PlatePlan/').split('#')[0];
  const fnBody = `(()=>{try{var r=null,s=document.querySelectorAll('script[type="application/ld+json"]');for(var i=0;i<s.length&&!r;i++){try{var j=JSON.parse(s[i].textContent||''),a=Array.isArray(j)?j:(j['@graph']||[j]);for(var k=0;k<a.length;k++){var t=a[k]&&a[k]['@type'],tl=Array.isArray(t)?t:[t];if(tl.some(function(x){return String(x).toLowerCase()==='recipe';})){r=a[k];break;}}}catch(e){}}var p={v:1,url:location.href,title:document.title};if(r){p.jsonLd={name:r.name||r.headline||document.title,recipeYield:r.recipeYield||'',prepTime:r.prepTime||'',cookTime:r.cookTime||'',recipeIngredient:Array.isArray(r.recipeIngredient)?r.recipeIngredient:[],recipeInstructions:r.recipeInstructions||[]};}else{p.text=(document.body&&document.body.innerText||'').replace(/\\s+/g,' ').trim().slice(0,8500);}var b=new TextEncoder().encode(JSON.stringify(p)),bin='';for(var n=0;n<b.length;n++)bin+=String.fromCharCode(b[n]);var enc=btoa(bin).replace(/\\+/g,'-').replace(/\\//g,'_').replace(/=+$/,'');window.open(${JSON.stringify(baseUrl)}+'#import='+enc,'_blank');}catch(err){alert('PlatePlan clipper error: '+err.message);}})();`;
  return `javascript:${fnBody}`;
}

export function importRecipeFromHtml(htmlOrText, sourceUrl = '', ingredientsBank = []) {
  const extracted = extractRecipeFromHtml(htmlOrText, sourceUrl, ingredientsBank);
  if (extracted) {
    return {
      id: crypto.randomUUID(),
      ...extracted,
      title: toTitleCase(extracted.title),
      createdAt: new Date().toISOString()
    };
  }

  const bulk = parseBulkRecipeText(htmlOrText, ingredientsBank);
  if (bulk.length > 0) {
    const first = bulk[0];
    return {
      id: crypto.randomUUID(),
      title: toTitleCase(first.title),
      servings: first.servings || null,
      prepTime: first.prepTime || null,
      cookTime: first.cookTime || null,
      sourceType: first.sourceType || (sourceUrl ? 'online' : ''),
      sourceUrl: first.sourceUrl || sourceUrl || '',
      sourceBook: first.sourceBook || '',
      sourcePage: first.sourcePage || '',
      notes: first.notes || '',
      mealSuitability: first.mealSuitability || ['Dinner'],
      ingredientSections: first.ingredientSections || [{ sectionTitle: 'Main Ingredients', ingredients: first.ingredients }],
      ingredients: first.ingredients,
      instructions: first.instructions || first.methodSteps || [],
      methodSteps: first.methodSteps || first.instructions || [],
      macros: first.macros || null,
      createdAt: new Date().toISOString()
    };
  }

  return null;
}

if (typeof window !== 'undefined') {
  window.toTitleCase = toTitleCase;
  window.parseIngredientString = parseIngredientString;
  window.extractRecipeFromHtml = extractRecipeFromHtml;
  window.importRecipeFromHtml = importRecipeFromHtml;
  window.matchIngredientTaxonomy = matchIngredientTaxonomy;
  window.RecipeImporter = {
    toTitleCase,
    parseIngredientString,
    normalizeUnit,
    parseQuantity,
    matchIngredientTaxonomy,
    extractRecipeFromHtml,
    parseBulkRecipeText,
    importRecipeFromHtml
  };
}
