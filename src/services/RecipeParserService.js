/**
 * src/services/RecipeParserService.js (v3.32.9)
 * Multi-Recipe Batch Parsing, Token Normalisation, Block Chunking,
 * Collapsed Ingredient Unpacking & Method Step Splitting.
 */

import { toTitleCase, parseIngredientString, matchIngredientTaxonomy, detectZestedCitrus } from './RecipeIngredientParser.js';
import { combineVerboseMethodSteps } from '../utils/stringUtils.js';

const escapeRegex = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const isMethodHeader = l => /^(?:#+\s*)?(?:Method\s+Instructions|Method|Instructions|Steps|Preparation):?/i.test(l.trim());
const isIngredientsHeader = l => /^(?:#+\s*)?(?:main\s+)?ingredients?:?/i.test(l.trim());

const isCalloutHeader = (l) =>
  /^(?:[\*\-•●◦▪▫▫️▪️]\s*)?(?:Make\s+it\s+[A-Za-z][A-Za-z\s-]{0,25}|Cooking\s+Hacks?|Chef'?s?\s+Tips?|Cook'?s?\s+Tips?|Kitchen\s+Tips?|Top\s+Tips?|Tips?|Recipe\s+Notes?|Notes?|Serving\s+Suggestions?|Storage|Variations?|Swaps?|Substitutions?)\s*:/i.test(String(l || '').trim());

const isMethodStepStart = (l) =>
  /^(?:step\s*\d+[\.\):]?|\d+[\.\)]\s+)/i.test(String(l || '').trim());

function extractMethodCalloutNotes(rawMethodText) {
  if (!rawMethodText || typeof rawMethodText !== 'string') {
    return { cleanedMethodText: rawMethodText || '', extractedNotes: '' };
  }
  // Pre-split inline Notes:/Tips: callouts that appear after sentence punctuation (never after step numbers like "1.")
  const normalized = rawMethodText
    .replace(/\r\n/g, '\n')
    .replace(/([^\d][.!?])\s+(?=(?:[\*\-•]\s*)?(?:Recipe\s+)?Notes?\s*:|(?:Chef'?s?|Cook'?s?|Kitchen|Top)\s+Tips?\s*:|Tips?\s*:|Serving\s+Suggestions?\s*:|Storage\s*:)/gi, '$1\n');

  const lines = normalized.split('\n');
  const keptMethodLines = [];
  const capturedNoteLines = [];
  let inCallout = false;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      if (inCallout) capturedNoteLines.push('');
      else keptMethodLines.push('');
      continue;
    }

    // Drop trailing social noise while inside a callout
    if (inCallout && (/^(?:#[a-z0-9_]+\s*)+$/i.test(trimmed) || /^(?:enjoy!|bon\s+app[eé]tit!)$/i.test(trimmed))) {
      continue;
    }

    if (inCallout) {
      if (isMethodStepStart(trimmed)) {
        inCallout = false;
        keptMethodLines.push(rawLine);
      } else {
        capturedNoteLines.push(trimmed);
      }
      continue;
    }

    if (isCalloutHeader(trimmed)) {
      inCallout = true;
      if (capturedNoteLines.length > 0 && capturedNoteLines[capturedNoteLines.length - 1] !== '') {
        capturedNoteLines.push('');
      }
      capturedNoteLines.push(trimmed);
      continue;
    }

    keptMethodLines.push(rawLine);
  }

  return {
    cleanedMethodText: keptMethodLines.join('\n').trim(),
    extractedNotes: capturedNoteLines.join('\n').replace(/\n{3,}/g, '\n\n').trim()
  };
}

const isExplicitRecipeHeader = l => {
  const t = l.trim();
  if (/^(?:Recipe|Dish)\s*(?:#?\s*\d+[:\.\-\s]?|[:\-])|^(?:Recipe\s*)?(?:Title|Name):/i.test(t)) return true;
  if (/^#+\s+/.test(t)) {
    const withoutHash = t.replace(/^#+\s*/, '').trim();
    if (isIngredientsHeader(withoutHash) || isMethodHeader(withoutHash)) return false;
    if (/^(?:notes|equipment|yield|servings):?/i.test(withoutHash)) return false;
    return true;
  }
  return false;
};

/**
 * Splits raw multi-recipe text into distinct recipe blocks using a semantic
 * state machine that handles unnumbered recipes, dividers, markdown and glued headers.
 * @param {string} rawText
 * @returns {string[]}
 */
export function unpackAndSplitRecipeBlocks(rawText) {
  if (!rawText || typeof rawText !== 'string') return [];
  let clean = rawText.replace(/\r\n/g, '\n').trim();

  // 1. Expand glued structural headers without preceding newlines
  const structural = ['Recipe Title:', 'Total Servings:', 'Prep Time:', 'Cook Time:', 'Ingredients:', 'Method Instructions:', 'Instructions:', 'Method:'];
  structural.forEach(h => { clean = clean.replace(new RegExp(`([^\\n])(${h})`, 'gi'), '$1\n$2'); });

  // 2. Normalise dividers and ensure headers have clear boundaries
  // Never split mid-line on "Source Name:" — only split bare Title:/Name: at line start
  clean = clean.replace(/(?:^|\n)\s*[-=_*~]{3,}\s*(?:\n|$)/g, '\n\n__RECIPE_SPLIT__\n\n')
    .replace(/([^\n])\n*((?:Dish|Recipe)\s*(?:#?\s*\d+[:\.\-\s]?|[:\-])|Recipe\s+(?:Title|Name):)/gi, '$1\n\n$2')
    .replace(/([^\n])\n((?:Title|Name):)/gi, '$1\n\n$2');

  // 3. Line-by-line semantic state machine
  const lines = clean.split('\n');
  const blocks = [];
  let currentBlockLines = [];
  let seenIngredients = false, seenMethod = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i], trimmed = line.trim();

    if (trimmed.includes('__RECIPE_SPLIT__')) {
      if (currentBlockLines.length > 0) blocks.push(currentBlockLines.join('\n').trim());
      currentBlockLines = []; seenIngredients = false; seenMethod = false;
      continue;
    }

    let isNewBoundary = false;
    if (isExplicitRecipeHeader(trimmed) && currentBlockLines.length > 0 && (seenIngredients || seenMethod)) {
      isNewBoundary = true;
    }

    // Semantic transition: Ingredients header after method indicates next recipe
    if (seenMethod && isIngredientsHeader(trimmed) && !isNewBoundary) {
      const candidates = [];
      while (currentBlockLines.length > 0) {
        const last = currentBlockLines[currentBlockLines.length - 1].trim();
        if (!last) { currentBlockLines.pop(); break; }
        if (isMethodHeader(last) || /^\d+[\.\)]/.test(last)) break;
        candidates.unshift(currentBlockLines.pop());
      }
      if (currentBlockLines.length > 0) blocks.push(currentBlockLines.join('\n').trim());
      currentBlockLines = [...candidates];
      seenIngredients = false; seenMethod = false;
    }

    if (isNewBoundary) {
      if (currentBlockLines.length > 0) blocks.push(currentBlockLines.join('\n').trim());
      currentBlockLines = []; seenIngredients = false; seenMethod = false;
    }

    if (isIngredientsHeader(trimmed)) seenIngredients = true;
    if (isMethodHeader(trimmed)) seenMethod = true;
    currentBlockLines.push(line);
  }

  if (currentBlockLines.length > 0) blocks.push(currentBlockLines.join('\n').trim());

  const valid = blocks.filter(b => b.length > 20 && (isIngredientsHeader(b) || isMethodHeader(b) || /ingredients?:/i.test(b)));
  return valid.length > 0 ? valid : [rawText.trim()];
}

/**
 * Unpacks collapsed ingredients by separating subsections, unspaced units and quantities.
 * @param {string} rawIngText
 * @returns {string}
 */
export function unpackCollapsedIngredients(rawIngText) {
  if (!rawIngText || typeof rawIngText !== 'string') return '';
  let text = rawIngText.replace(/\r\n/g, '\n').trim();

  // 1. Mask parentheticals to protect inner weights & serving notes e.g. "(about 160g)", "(to serve, optional)"
  const parens = [];
  text = text.replace(/\([^)]*\)/g, m => { parens.push(m); return `###PAREN_${parens.length - 1}###`; });

  // 2. Separate subsections e.g. "For the chips:", "To serve:"
  text = text.replace(/([^\n,])\s*(FOR THE\s+[A-Za-z\s]+:|TO SERVE:)/gi, '$1\n\n$2\n')
    .replace(/\)\s*(?=[0-9a-zA-Z])/g, ')\n');

  // 3. Separate letters followed immediately by ANY quantity (never splits inside parens)
  text = text.replace(/([a-zA-Z])(?=(?:0\.\d+|[1-9]\d*(?:\.\d+)?)(?:\s*[-–]\s*\d+(?:\.\d+)?)?\s*(?:x\s*\d+|g|kg|ml|l|tbsp|tsp|cm|packs?|cloves?|spring|tin|pot|large|medium|small|pieces?|blocks?|handful|bunch|drizzle|pinch|aubergine|onion|[a-zA-Z]+))/gi, '$1\n');

  // 4. Separate known descriptor phrases glued to words without numbers
  const unspacedTokens = ['bunch of', 'handful of', 'a few', 'nooch', 'flat-leaf', 'drizzle of', 'pinch of', 'vegetable oil', 'olive oil', 'sun-dried tomatoes', 'cornflour'];
  unspacedTokens.forEach(tok => { text = text.replace(new RegExp(`([a-zA-Z])(${tok})`, 'gi'), '$1\n$2'); });

  // 5. Restore parentheticals cleanly
  text = text.replace(/###PAREN_(\d+)###/g, (_, i) => parens[Number(i)]);

  // 6. Stitch standalone multiplier lines ("1 x\n280g" -> "1 x 280g")
  const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
  const stitched = [];
  for (let i = 0; i < lines.length; i++) {
    const curr = lines[i];
    if (/^\d+(?:\.\d+)?\s*[xX]$/.test(curr) && i + 1 < lines.length) {
      stitched.push(`${curr} ${lines[i + 1]}`);
      i++;
    } else {
      stitched.push(curr);
    }
  }
  return stitched.join('\n');
}

/**
 * Pre-normalizes single-line and social-media recipe captions (such as TikTok / Instagram captions)
 * into structured lines with Ingredients: and Method: boundaries when explicit headers are absent.
 * @param {string} rawBlock
 * @returns {string}
 */
function normalizeSocialCaptionText(rawBlock) {
  if (!rawBlock || typeof rawBlock !== 'string') return '';
  let text = rawBlock.replace(/\r\n/g, '\n').trim();

  // 1. Strip trailing social sign-offs ("ENJOY!") and markdown or plain hashtag blocks at the end
  text = text.replace(/\s*(?:ENJOY!?\s*)?(?:\s*(?:\[#[^\]]+\]\([^)]*\)|#[a-zA-Z0-9_]+))+\s*$/i, '').trim();
  text = text.replace(/(?<=[.!?])\s*ENJOY!?\s*$/i, '').trim();

  // 2. Separate a leading ALL-CAPS title glued directly to a Capitalized+lowercase sentence
  text = text.replace(/^([A-Z0-9\s&'’\-]{3,}[A-Z])(?=[A-Z][a-z]{2,})/, '$1\n');

  // 3. Place "Makes X-Y servings." / "Serves: X" onto its own line when glued to preceding text
  text = text.replace(/([^\n])\s*((?:(?:Makes|Serves)\s+\d+(?:\s*[-–to]+\s*\d+)?\s+servings?\.?|(?:Serves|Yield|Servings|Total\s+Servings):\s*\d+(?:\s*[-–to]+\s*\d+)?(?:\s*(?:servings?|portions?))?\.?))/gi, '$1\n$2\n');

  // 4. Remove inline "* If you're using..." / "* Note..." footnote explanations before numbered Step 1
  text = text.replace(/\*\s+(?:If\b|Note\b|You\s+can\b|Use\b|Adjust\b)[\s\S]*?(?=(?:\n|\s)*1[\.\)]\s+[A-Z])/gi, '\n');

  // 5. Separate inline "For the <section>:" headers when glued to preceding words
  text = text.replace(/([^\n])\s*(For\s+the\s+[A-Za-z\s]+:|To\s+serve:)/gi, '$1\n$2\n');

  // 6. Expand Unicode square/round bullets onto their own lines and unpack inline "- qty" subsections
  if (/(?:▫️|▪️|[•●◦▪▫])/.test(text)) {
    text = text.replace(/\s*(?:▫️|▪️|[•●◦▪▫])\s*/g, '\n▫️ ');
    const rawLines = text.split('\n');
    const expandedLines = [];
    let insertedIngredientsHeader = /(?:^|\n)\s*(?:#+\s*)?(?:main\s+)?ingredients?:?/i.test(text);

    for (const rawLine of rawLines) {
      const trimmed = rawLine.trim();
      if (!trimmed) continue;

      if (trimmed.startsWith('▫️')) {
        if (!insertedIngredientsHeader) {
          expandedLines.push('Ingredients:');
          insertedIngredientsHeader = true;
        }
        const content = trimmed.replace(/^▫️\s*/, '').trim();
        const subParts = content.split(/(?<!\d)-\s+(?=(?:\d|[½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞]))/).map(p => p.trim()).filter(Boolean);
        if (
          subParts.length > 1 &&
          !/^(?:\d|[½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞]|a\b|an\b|one\b|two\b|three\b|four\b|five\b|half\b|pinch\b|handful\b|dash\b|drizzle\b)/i.test(subParts[0])
        ) {
          const secHeader = subParts[0].replace(/:$/, '').trim();
          expandedLines.push(`${secHeader}:`);
          for (let j = 1; j < subParts.length; j++) {
            expandedLines.push(subParts[j]);
          }
        } else {
          expandedLines.push(content);
        }
      } else {
        expandedLines.push(trimmed);
      }
    }
    text = expandedLines.join('\n');
  }

  // 7. Split inline numbered method steps glued to sentence punctuation (e.g. ".1. Preheat... .2. In a...")
  text = text.replace(/([.!?])\s*(?=[1-9]\d?[\.\)]\s+[A-Z])/g, '$1\n');

  // 8. If no explicit Method/Instructions header exists, insert "Method:" before "1. <Step>" when "2. <Step>" also exists
  if (!/(?:^|\n)\s*(?:#+\s*)?(?:Method\s+Instructions|Method|Instructions|Steps|Preparation):?/i.test(text)) {
    if (/(?:^|\n)\s*1[\.\)]\s+[A-Z][\s\S]*?(?:^|\n)\s*2[\.\)]\s+[A-Z]/.test(text)) {
      text = text.replace(/((?:^|\n)\s*)(1[\.\)]\s+[A-Z])/, '$1Method:\n$2');
    }
  }

  return text.trim();
}

/**
 * Unpacks collapsed method instructions into individual steps.
 * Handles numbered lines, inline numbered steps (1. ... 2. ...), step prefixes (Step 1: ...),
 * bullet points, and paragraph breaks.
 * @param {string} rawMethodText
 * @returns {string[]}
 */
export function unpackCollapsedSteps(rawMethodText) {
  if (!rawMethodText || typeof rawMethodText !== 'string') return [];
  let text = rawMethodText.replace(/\r\n/g, '\n').trim();

  // Strip trailing social sign-offs ("ENJOY!") and hashtags
  text = text.replace(/\s*(?:ENJOY!?\s*)?(?:\s*(?:\[#[^\]]+\]\([^)]*\)|#[a-zA-Z0-9_]+))+\s*$/i, '').trim();
  text = text.replace(/(?<=[.!?])\s*ENJOY!?\s*$/i, '').trim();

  // 1. Separate "Step 1:", "Step 1.", "Step 1 -" with newlines
  text = text.replace(/(\bStep\s*\d+[:\.\-]?\s*)/gi, '\n\n$1\n');

  // 2. Separate inline numbered steps (e.g. "... 2. Add onions ..." or "...fan.2. In a...")
  text = text.replace(/([\.!?])\s*(?=(?:[1-9]\d?[\.\)])\s+[A-Za-z])/g, '$1\n\n');
  text = text.replace(/(?:^|\n|\s+)(?=(?:[1-9]\d?[\.\)])\s+[A-Za-z])/g, '\n\n');

  // 3. Separate bulleted items: •, -, * followed by space and letter
  text = text.replace(/([\.!?])\s*(?=[•\*\-]\s+[A-Za-z])/g, '$1\n\n');
  text = text.replace(/(?:^|\n|\s+)(?=[•\*\-]\s+[A-Za-z])/g, '\n\n');

  // 4. Split on newlines and clean step prefixes
  const rawList = text.split(/(?:\n\s*\n|\n)/).map(s => s.trim()).filter(Boolean);

  const cleanSteps = [];
  rawList.forEach(line => {
    // Strip leading numbering, bullets, or Step prefixes: e.g. "1. ", "1) ", "Step 1: ", "• ", "- "
    const cleaned = line
      .replace(/^(?:Step\s*\d+[:\.\-]?\s*|[0-9]+[\.\)]\s*|[•\*\-]\s*)/i, '')
      .trim();
    if (cleaned.length > 0) {
      cleanSteps.push(cleaned);
    }
  });

  return cleanSteps.length > 0 ? cleanSteps : [rawMethodText.trim()];
}

/**
 * Detects if a line looks like an ingredient or ingredient section start.
 * @param {string} line
 * @returns {boolean}
 */
export function isIngredientOrSectionLine(line) {
  if (!line || typeof line !== 'string') return false;
  const trimmed = line.trim();
  if (!trimmed) return false;

  // 1. Explicit bullet or leading emoji
  if (/^[\s*\-–—~•●◦▪▫▫️▪️+\p{Extended_Pictographic}\uFE0F\u200D]+\s*/u.test(trimmed)) return true;

  const stripped = trimmed.replace(/^[\s*\-–—~•●◦▪▫▫️▪️+\p{Extended_Pictographic}\uFE0F\u200D]+\s*/u, '');
  if (!stripped) return false;

  // 2. Ingredient Section header e.g. "Wet coating:", "Korean glaze:", "For the sauce:", "To serve:"
  if (/^(?:for\s+the\s+[a-zA-Z\s]+:?|to\s+serve:?|[a-zA-Z\s]{2,35}:)$/i.test(stripped) &&
      !/^(?:serves|makes|prep|cook|method|instructions|step|steps|notes?|tips?|equipment):/i.test(stripped)) {
    return true;
  }

  // 3. Starts with quantity/unit/article count
  if (/^\s*(?:\d+[¼½¾⅓⅔⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞]?|[¼½¾⅓⅔⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞]|half\b|a\s+pinch\b|pinch\b|(?:(?:small|large|generous|big)\s+)?handfuls?\b|(?:(?:small|large)\s+)?bunch(?:es)?\b|dash\b|drizzle\b|squeeze\b|sprinkle\b|few\b|several\b|one\b|two\b|three\b|four\b|five\b|six\b|seven\b|eight\b|nine\b|ten\b|\d+\s*x\b)/i.test(stripped)) {
    return true;
  }

  // 4. Contains measurement units
  if (/\b(?:g|kg|ml|l|tbsp|tsp|cup|cups|oz|lb|cloves?|cans?|tins?|bunches?|slices?|packs?|packets?|pots?)\b/i.test(stripped)) {
    return true;
  }

  return false;
}

/**
 * Detects if a line is metadata that should stay in the recipe header.
 * @param {string} line
 * @returns {boolean}
 */
export function isHeaderMetadataLine(line) {
  if (!line) return false;
  const trimmed = line.trim();
  return /^(?:(?:Dish|Recipe)\s*#?\s*\d+|(?:Recipe\s*)?(?:Title|Name):|(?:Makes|Serves|Yield|Servings|Total\s+Servings)\b|(?:Prep|Cook)\s+Time\b|(?:Source(?:\s+URL|\s+Book|\s+Type|\s+Name)?|URL|Link|Book|Cookbook|Page(?:\s+number)?):|https?:\/\/\S+$|Difficulty|Calories|Author|Course|Cuisine)/i.test(trimmed);
}

/**
 * Detects if a line represents the start of method/instruction steps.
 * @param {string} line
 * @returns {boolean}
 */
export function isMethodStepLine(line) {
  if (!line || typeof line !== 'string') return false;
  const trimmed = line.trim();
  if (!trimmed) return false;

  // Numbered step: "1. ", "1) ", "Step 1: "
  if (/^(?:Step\s*\d+|[1-9]\d?[\.\)])\s+[A-Za-z]/i.test(trimmed)) {
    return true;
  }

  // Action verbs and sequence adverbs typical of recipe instructions
  const startsWithInstructionWord = /^(?:Preheat|Heat|Cook|Bake|Boil|Simmer|Fry|Air fry|Roast|Sauté|Tear|Chop|Cut|Dice|Slice|Mix|Stir|Whisk|Blend|Combine|Toss|Place|Put|Add|Pour|Season|Serve|Spread|Divide|Garnish|Drizzle|Transfer|Cover|Remove|Drain|Rinse|Dip|Press|Spray|Warm|Assemble|Meanwhile|In a |To make |Using a |Once |When |While |After |For the [a-zA-Z\s]+,\s*(?:toss|mix|heat|cook|fry|stir|combine|bake|place|add|put|whisk|simmer))\b/i.test(trimmed);

  if (!startsWithInstructionWord) return false;

  // Must NOT look like a pure ingredient quantity specification e.g. "200g tempeh...", "2 tbsp cornflour..."
  const isIngredientQuantity = /^\s*(?:\d+[¼½¾⅓⅔⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞]?|[¼½¾⅓⅔⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞]|half\b|a\s+pinch\b|pinch\b|handful\b|small\s+handful\b|dash\b|drizzle\b|squeeze\b|sprinkle\b|few\b|several\b|one\b|two\b|three\b|four\b|five\b|six\b|seven\b|eight\b|nine\b|ten\b|\d+\s*x\b)\s+(?:g|kg|ml|l|tbsp|tsp|cup|cups|oz|lb|cloves?|cans?|tins?|bunches?|slices?|packs?|packets?|pots?|large|small|medium)\b/i.test(trimmed);
  if (isIngredientQuantity) return false;

  // Has sentence structure: length > 35, or contains sentence terminal punctuation (. or !), or has clause commas with >= 6 words
  const hasSentenceStructure = trimmed.length > 35 || /[.!]/.test(trimmed) || (trimmed.includes(',') && trimmed.split(/\s+/).length >= 6);
  return hasSentenceStructure;
}

/**
 * Partitions raw recipe text into headerText, rawIngText, and rawMethodText.
 * Gracefully handles missing Ingredients/Method headings by identifying ingredient
 * quantity lines and sentence-structured cooking instruction steps.
 * @param {string} block
 * @returns {{ headerText: string, rawIngText: string, rawMethodText: string }}
 */
export function partitionRecipeBlock(block) {
  if (!block || typeof block !== 'string') {
    return { headerText: '', rawIngText: '', rawMethodText: '' };
  }

  const ingMatch = block.match(/(?:^|\n)\s*(?:#+\s*)?(?:main\s+)?ingredients?:?\s*/i);
  const methodMatch = block.match(/(?:^|\n)\s*(?:#+\s*)?(?:Method\s+Instructions|Method|Instructions|Steps|Preparation):?\s*/i);

  let headerText = '', rawIngText = '', rawMethodText = '';

  if (ingMatch && methodMatch && methodMatch.index > ingMatch.index) {
    headerText = block.slice(0, ingMatch.index);
    rawIngText = block.slice(ingMatch.index + ingMatch[0].length, methodMatch.index);
    rawMethodText = block.slice(methodMatch.index + methodMatch[0].length);
  } else if (ingMatch && (!methodMatch || methodMatch.index < ingMatch.index)) {
    headerText = block.slice(0, ingMatch.index);
    const remainder = block.slice(ingMatch.index + ingMatch[0].length);
    const lines = remainder.split('\n');
    let methodIdx = -1;
    for (let i = 0; i < lines.length; i++) {
      if (isMethodStepLine(lines[i])) {
        methodIdx = i;
        break;
      }
    }
    if (methodIdx !== -1) {
      rawIngText = lines.slice(0, methodIdx).join('\n');
      rawMethodText = lines.slice(methodIdx).join('\n');
    } else {
      rawIngText = remainder;
    }
  } else if (!ingMatch && methodMatch) {
    rawMethodText = block.slice(methodMatch.index + methodMatch[0].length);
    const beforeMethod = block.slice(0, methodMatch.index);
    const lines = beforeMethod.split('\n');
    let ingIdx = -1;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;
      if (i === 0 && !/^[-•*▫️▪️]/.test(line)) continue;
      if (isHeaderMetadataLine(line)) continue;
      if (isIngredientOrSectionLine(line)) {
        ingIdx = i;
        break;
      }
    }
    if (ingIdx !== -1) {
      headerText = lines.slice(0, ingIdx).join('\n');
      rawIngText = lines.slice(ingIdx).join('\n');
    } else {
      headerText = beforeMethod;
    }
  } else {
    // Neither explicit header exists
    const lines = block.split('\n');
    let ingIdx = -1;
    let methodIdx = -1;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;

      if (ingIdx === -1) {
        if (i === 0 && !/^[-•*▫️▪️]/.test(line)) continue;
        if (isHeaderMetadataLine(line)) continue;
        if (isIngredientOrSectionLine(line)) {
          ingIdx = i;
        }
      } else if (methodIdx === -1) {
        if (isMethodStepLine(line)) {
          methodIdx = i;
          break;
        }
      }
    }

    if (ingIdx !== -1) {
      headerText = lines.slice(0, ingIdx).join('\n');
      if (methodIdx !== -1) {
        rawIngText = lines.slice(ingIdx, methodIdx).join('\n');
        rawMethodText = lines.slice(methodIdx).join('\n');
      } else {
        rawIngText = lines.slice(ingIdx).join('\n');
      }
    } else if (methodIdx !== -1) {
      headerText = lines.slice(0, methodIdx).join('\n');
      rawMethodText = lines.slice(methodIdx).join('\n');
    } else {
      headerText = block;
    }
  }

  return { headerText, rawIngText, rawMethodText };
}

/**
 * Parses a single recipe text block into a complete recipe object.
 * @param {string} block
 * @param {Array} ingredientsBank
 * @returns {Object|null}
 */
export function parseSingleRecipeText(block, ingredientsBank = []) {
  if (!block || typeof block !== 'string') return null;
  block = normalizeSocialCaptionText(block);

  let { headerText, rawIngText, rawMethodText } = partitionRecipeBlock(block);

  // Prevent greedy method ingestion if boundary marker or secondary ingredients header exists
  if (rawMethodText) {
    const boundary = rawMethodText.match(/(?:\n\s*\n|\n)(?=(?:(?:Recipe|Dish)\s*(?:#?\s*\d+[:\.\-\s]?|[:\-])|(?:Recipe\s*)?(?:Title|Name):|[#]+\s+|(?:main\s+)?ingredients?:))/i);
    if (boundary) rawMethodText = rawMethodText.slice(0, boundary.index);
  }

  let title = 'Imported Recipe', servings = null, prepMinutes = null, cookMinutes = null;
  let sourceType = '', sourceUrl = '', sourceBook = '', sourcePage = '';

  const applySourceLine = (line) => {
    const trimmed = String(line || '').trim();
    if (!trimmed) return false;

    const urlPrefixMatch = trimmed.match(/^(?:Source(?:\s+URL)?|URL|Link|Recipe\s+URL):\s*(https?:\/\/\S+)/i);
    if (urlPrefixMatch) {
      sourceType = 'online';
      sourceUrl = urlPrefixMatch[1].trim();
      return true;
    }

    if (/^https?:\/\/\S+$/i.test(trimmed)) {
      sourceType = 'online';
      sourceUrl = trimmed;
      return true;
    }

    const pageMatch = trimmed.match(/^(?:Page(?:\s+number)?|p\.):\s*(.+)$/i);
    if (pageMatch) {
      if (!sourceType) sourceType = 'book';
      sourcePage = pageMatch[1].trim();
      return true;
    }

    const bookMatch = trimmed.match(/^(?:(?:Source\s+)?Book|Cookbook):\s*(.+)$/i);
    if (bookMatch) {
      sourceType = 'book';
      let bookVal = bookMatch[1].trim();
      const inlinePage = bookVal.match(/,?\s*(?:pages?|pp?\.?)\s*([0-9]+(?:\s*[-–]\s*[0-9]+)?)$/i);
      if (inlinePage) {
        sourcePage = sourcePage || inlinePage[1].trim();
        bookVal = bookVal.slice(0, inlinePage.index).replace(/[,\s]+$/, '').trim();
      }
      sourceBook = bookVal;
      return true;
    }

    const sourceTypeMatch = trimmed.match(/^Source\s+Type:\s*(.+)$/i);
    if (sourceTypeMatch) {
      const val = sourceTypeMatch[1].trim().toLowerCase();
      if (/online|web|url|blog|site/.test(val)) {
        sourceType = 'online';
      } else if (/book|cookbook|magazine|print/.test(val)) {
        sourceType = 'book';
      }
      return true;
    }

    const sourceNameMatch = trimmed.match(/^Source\s+Name:\s*(.+)$/i);
    if (sourceNameMatch) {
      const val = sourceNameMatch[1].trim();
      const urlInVal = val.match(/(https?:\/\/\S+)/i);
      if (urlInVal) {
        sourceType = 'online';
        sourceUrl = urlInVal[1].trim();
      } else if (val) {
        if (!sourceType) sourceType = 'book';
        const inlinePage = val.match(/,?\s*(?:pages?|pp?\.?)\s*([0-9]+(?:\s*[-–]\s*[0-9]+)?)$/i);
        if (inlinePage) {
          sourcePage = sourcePage || inlinePage[1].trim();
          sourceBook = val.slice(0, inlinePage.index).replace(/[,\s]+$/, '').trim();
        } else {
          sourceBook = val;
        }
      }
      return true;
    }

    const genericSourceMatch = trimmed.match(/^Source:\s*(.+)$/i);
    if (genericSourceMatch) {
      const val = genericSourceMatch[1].trim();
      const urlInVal = val.match(/(https?:\/\/\S+)/i);
      if (urlInVal) {
        sourceType = 'online';
        sourceUrl = urlInVal[1].trim();
      } else if (val) {
        sourceType = 'book';
        const inlinePage = val.match(/,?\s*(?:pages?|pp?\.?)\s*([0-9]+(?:\s*[-–]\s*[0-9]+)?)$/i);
        if (inlinePage) {
          sourcePage = sourcePage || inlinePage[1].trim();
          sourceBook = val.slice(0, inlinePage.index).replace(/[,\s]+$/, '').trim();
        } else {
          sourceBook = val;
        }
      }
      return true;
    }

    return false;
  };

  const stripTrailingSourceLines = (rawSectionText) => {
    if (!rawSectionText) return '';
    const lines = rawSectionText.split('\n');
    while (lines.length > 0) {
      const last = lines[lines.length - 1].trim();
      if (!last) {
        lines.pop();
        continue;
      }
      if (applySourceLine(last)) {
        lines.pop();
        continue;
      }
      break;
    }
    return lines.join('\n').trim();
  };

  const headerLines = headerText.split('\n').map(l => l.trim()).filter(Boolean);
  let titleAssigned = false;

  headerLines.forEach((line) => {
    if (applySourceLine(line)) return;
    if (/^(?:Recipe\s*)?(?:Title|Name):/i.test(line)) {
      const ext = cleanRecipeTitle(line.replace(/^(?:Recipe\s*)?(?:Title|Name):/i, ''));
      if (ext) { title = ext; titleAssigned = true; }
      return;
    }
    if (/^(?:Dish|Recipe)\s+#?\s*\d+[:\.\-]?\s*(.*)/i.test(line)) {
      const match = line.match(/^(?:Dish|Recipe)\s+#?\s*\d+[:\.\-]?\s*(.*)/i);
      const ext = cleanRecipeTitle(match[1]);
      if (ext) { title = ext; titleAssigned = true; }
      return;
    }
    if (/^(?:Makes|Serves|Yield|Servings|Total\s+Servings)\b/i.test(line)) {
      const match = line.match(/\d+/);
      if (match) servings = parseInt(match[0], 10);
      return;
    }
    if (/^Prep\s+Time(?:\s*\([^)]*\))?:/i.test(line)) {
      prepMinutes = parseDurationMinutes(line, null);
      return;
    }
    if (/^Cook\s+Time(?:\s*\([^)]*\))?:/i.test(line)) {
      cookMinutes = parseDurationMinutes(line, null);
      return;
    }
    if (!titleAssigned && !isHeaderMetadataLine(line)) {
      const rawTitle = cleanRecipeTitle(line);
      if (rawTitle) { title = toTitleCase(rawTitle); titleAssigned = true; }
    }
  });

  rawMethodText = stripTrailingSourceLines(rawMethodText);
  if (!rawMethodText) {
    rawIngText = stripTrailingSourceLines(rawIngText);
  }

  const sectionsMap = { 'Main Ingredients': [] };
  let currentSectionTitle = 'Main Ingredients';
  let notes = '';

  if (rawIngText) {
    // Separate non-ingredient callout/tip blocks and in-ingredients "Serves N" lines before unpacking
    const isStrictQtyUnitIng = (l) =>
      /^(?:[\*\-•●◦▪▫▫️▪️]\s*)?(?:\d+(?:\s+\d+\/\d+|\.\d+)?|\d+\/\d+|[½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞])\s*(?:[xX×]\s*\d+(?:\.\d+)?\s*)?(?:g|kg|ml|l|tbsp|tablespoons?|tsp|teaspoons?|cups?|oz|lbs?|cloves?|cans?|tins?|packs?|packets?|pinch(?:es)?|slices?|handfuls?|bunches?|stalks?)\b/i.test(l);
    const isExplicitIngSection = (l) =>
      /^(?:for\s+the\s+[a-zA-Z\s]+:?|to\s+serve:?)$/i.test(l);

    const preLines = rawIngText.replace(/\r\n/g, '\n').split('\n');
    const keptIngLines = [];
    const capturedNoteLines = [];
    let inCallout = false;

    for (const rawLine of preLines) {
      const trimmed = rawLine.trim();
      if (!trimmed) {
        if (inCallout) {
          capturedNoteLines.push('');
        } else {
          keptIngLines.push('');
        }
        continue;
      }

      if (inCallout) {
        if (isExplicitIngSection(trimmed) || isStrictQtyUnitIng(trimmed)) {
          inCallout = false;
          keptIngLines.push(rawLine);
        } else {
          capturedNoteLines.push(trimmed);
        }
        continue;
      }

      if (isCalloutHeader(trimmed)) {
        inCallout = true;
        if (capturedNoteLines.length > 0 && capturedNoteLines[capturedNoteLines.length - 1] !== '') {
          capturedNoteLines.push('');
        }
        capturedNoteLines.push(trimmed);
        continue;
      }

      if (/^(?:Makes|Serves|Yield|Servings|Total\s+Servings)\b/i.test(trimmed)) {
        const srvMatch = trimmed.match(/\d+/);
        if (srvMatch && servings === null) {
          servings = parseInt(srvMatch[0], 10);
        }
        continue;
      }

      keptIngLines.push(rawLine);
    }

    notes = capturedNoteLines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
    const cleanedRawIngText = keptIngLines.join('\n').trim();

    if (cleanedRawIngText) {
      const unpackedIngText = unpackCollapsedIngredients(cleanedRawIngText);
      const rawIngLines = unpackedIngText.split('\n').map(l => l.trim()).filter(Boolean);
      const ingLines = [];
      for (let i = 0; i < rawIngLines.length; i++) {
        let line = rawIngLines[i];
        if (/^\d+\s*x$/i.test(line) && i + 1 < rawIngLines.length) {
          line = `${line} ${rawIngLines[i + 1]}`;
          i++;
        }
        ingLines.push(line);
      }

      const zestedCitrus = detectZestedCitrus(ingLines);

      ingLines.forEach(line => {
        if (/^(?:Makes|Serves|Yield|Servings|Total\s+Servings)\b/i.test(line)) {
          const srvMatch = line.match(/\d+/);
          if (srvMatch && servings === null) servings = parseInt(srvMatch[0], 10);
          return;
        }
        if (/^(?:for\s+the\s+[a-zA-Z\s]+:?|to\s+serve:?|[a-zA-Z\s]+:)$/i.test(line) && !/^\d+\b|serves|yield|prep|cook/i.test(line)) {
          let cleanSec = line.replace(':', '').trim();
          cleanSec = cleanSec.replace(/^for\s+the\s+to\s+serve/i, 'To Serve').replace(/^for\s+the\s+/i, '');
          currentSectionTitle = toTitleCase(cleanSec);
          if (!sectionsMap[currentSectionTitle]) sectionsMap[currentSectionTitle] = [];
          return;
        }
        parseIngredientLine(line, currentSectionTitle, sectionsMap, ingredientsBank, { zestedCitrus });
      });
    }
  }

  const ingredientSections = Object.entries(sectionsMap)
    .filter(([_, list]) => list.length > 0)
    .map(([sec, list]) => ({ sectionTitle: toTitleCase(sec), ingredients: list }));

  if (ingredientSections.length === 0) {
    ingredientSections.push({ sectionTitle: 'Main Ingredients', ingredients: [] });
  }

  const { cleanedMethodText, extractedNotes: methodNotes } = extractMethodCalloutNotes(rawMethodText);
  if (methodNotes) {
    notes = notes ? `${notes}\n\n${methodNotes}` : methodNotes;
  }

  const rawSteps = unpackCollapsedSteps(cleanedMethodText);
  const methodSteps = combineVerboseMethodSteps(
    rawSteps.map(s => s.replace(/^\d+[\.\)]\s*/, '').trim()).filter(Boolean),
    { triggerThreshold: 10, targetMax: 7 }
  );

  const cleanTitle = toTitleCase(title);
  let inferredMeal = 'Dinner';
  if (/breakfast|oat|pancake|porridge|waffle|granola|scramble|cereal|brunch/i.test(cleanTitle)) {
    inferredMeal = 'Breakfast';
  } else if (/wrap|sandwich|salad|toast|lunch|soup|panini|bagel/i.test(cleanTitle)) {
    inferredMeal = 'Lunch';
  } else if (/snack|bite|bar|cookie|muffin|smoothie|shake|protein ball/i.test(cleanTitle)) {
    inferredMeal = 'Snacking';
  }

  return {
    title: cleanTitle,
    servings,
    prepTime: prepMinutes === null ? { hours: '', minutes: '' } : { hours: Math.floor(prepMinutes / 60), minutes: prepMinutes % 60 },
    cookTime: cookMinutes === null ? { hours: '', minutes: '' } : { hours: Math.floor(cookMinutes / 60), minutes: cookMinutes % 60 },
    sourceType,
    sourceUrl,
    sourceBook,
    sourcePage,
    notes,
    mealSuitability: [inferredMeal],
    types: [inferredMeal.toLowerCase()],
    mealType: inferredMeal.toLowerCase(),
    ingredientSections,
    ingredients: ingredientSections.flatMap(s => s.ingredients),
    instructions: methodSteps,
    methodSteps,
    macros: null
  };
}

/**
 * Parses multi-recipe raw text into an array of parsed recipe objects.
 * Reallocates instructions if recipes and methods were listed in separate grouped sections.
 * @param {string} text
 * @param {Array} ingredientsBank
 * @returns {Array}
 */
export function parseBulkRecipeText(text, ingredientsBank = []) {
  if (!text || typeof text !== 'string') return [];
  const blocks = unpackAndSplitRecipeBlocks(text);
  const parsed = blocks
    .map(b => parseSingleRecipeText(b, ingredientsBank))
    .filter(r => r && (r.title || (r.ingredientSections && r.ingredientSections.some(s => s.ingredients.length))));

  reallocateGroupedInstructions(text, parsed);
  return parsed;
}

/**
 * Detects grouped layouts (all ingredients at top, methods grouped at bottom)
 * and allocates instruction blocks to their respective recipes by title matching.
 */
function reallocateGroupedInstructions(rawText, parsedRecipes) {
  if (!parsedRecipes || parsedRecipes.length <= 1) return;
  const methodMatch = rawText.match(/(?:^|\n)\s*(?:Instructions|Methods|Method Instructions|Directions):\s*\n([\s\S]+)$/i);
  if (!methodMatch) return;
  const methodsBlock = methodMatch[1];

  const matchingRecipes = parsedRecipes.filter(r => {
    const clean = r.title.trim().toLowerCase();
    return clean.length > 3 && new RegExp(`(?:^|\\n)\\s*(?:\\d+[\\.\\)]\\s*)?(?:Dish|Recipe\\s*\\d*[:\\.\\-\\s]*)?${escapeRegex(clean)}[:\\s]`, 'i').test(methodsBlock);
  });

  if (matchingRecipes.length >= 1) {
    matchingRecipes.forEach(recipe => {
      const cleanTitle = recipe.title.trim().toLowerCase();
      const lines = methodsBlock.split('\n');
      let capturing = false;
      const captured = [];

      for (const line of lines) {
        const norm = line.trim().toLowerCase().replace(/^(?:recipe|dish)?\s*\d*[:\.\-\s]*/i, '').replace(/[:#]+$/, '').trim();
        if (norm === cleanTitle || (cleanTitle.length > 4 && norm.startsWith(cleanTitle))) {
          capturing = true;
          continue;
        }
        if (capturing) {
          const isOther = parsedRecipes.some(o => o !== recipe && (norm === o.title.trim().toLowerCase() || (o.title.length > 4 && norm.startsWith(o.title.trim().toLowerCase()))));
          if (isOther) break;
          captured.push(line);
        }
      }

      if (captured.length > 0) {
        const rawSteps = captured.join('\n').trim().split(/(?:\n\s*\n|\n(?=\d+[\.\)]\s+))/g).map(s => s.replace(/^\d+[\.\)]\s*/, '').trim()).filter(Boolean);
        const steps = combineVerboseMethodSteps(rawSteps);
        if (steps.length > 0) {
          recipe.instructions = steps;
          recipe.methodSteps = steps;
        }
      }
    });
  }
}

function cleanRecipeTitle(raw) {
  if (!raw) return '';
  let str = String(raw)
    .replace(/^__RECIPE_SPLIT__\s*[-–—]?\s*/i, '')
    .replace(/^#+\s*/, '')
    .replace(/^\d+[\.\)]\s*/, '')
    .replace(/^(?:Dish|Recipe)\s*\d*:?\s*/i, '')
    .replace(/^Title:\s*/i, '')
    .trim();
  if (str.includes(' - ')) {
    const parts = str.split(' - ');
    if (parts.length === 2 && parts[0].trim().toLowerCase() === parts[1].trim().toLowerCase()) str = parts[0].trim();
  }
  return str.trim();
}

function parseDurationMinutes(line, fallback = 15) {
  let mins = 0;
  const hrMatch = line.match(/(\d+)\s*(?:h|hr|hrs|hours?)\b/i);
  const minMatch = line.match(/(\d+)\s*(?:m|min|mins|minutes?)\b/i);
  if (hrMatch) mins += parseInt(hrMatch[1], 10) * 60;
  if (minMatch) mins += parseInt(minMatch[1], 10);
  if (hrMatch || minMatch) return mins;
  const raw = line.match(/\d+/);
  if (raw) return parseInt(raw[0], 10);
  return fallback;
}

function parseIngredientLine(line, currentSectionTitle, sectionsMap, ingredientsBank, parseOptions = {}) {
  if (!line || /^[:\-\*•\s]+$/.test(line.trim())) return;
  if (!sectionsMap[currentSectionTitle]) sectionsMap[currentSectionTitle] = [];

  // Protect parentheticals and compound split-quantity tails ("4 tsp olive oil, plus 4 tbsp")
  const parens = [];
  let safeLine = line.replace(/\([^)]*\)/g, m => { parens.push(m); return `###PAREN_${parens.length - 1}###`; });

  const compoundTails = [];
  safeLine = safeLine.replace(
    /(?:,\s*|\s+)(?:plus|\+)\s+(?:(?:\d+\s+)?\d+\/\d+|\d+(?:\.\d+)?|[½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞])\s*(?:g|kg|ml|l|tbsp|tablespoons?|tsp|teaspoons?|cups?|oz|lbs?|cloves?|cans?|tins?|packs?|pinches?|slices?|handfuls?|bunches?|stalks?)\b[^,\n]*/gi,
    m => { compoundTails.push(m); return `###COMPOUND_${compoundTails.length - 1}###`; }
  );

  const rawSubLines = safeLine.split(/(?<=[^\n])\s+(?=\d+(?:\.\d+)?\s*(?:g|kg|ml|l|tbsp|tsp|cup|cloves?|cans?|packs?|pinches?|slices?|handfuls?|bunches?|stalks?)\b)/gi);
  rawSubLines.forEach(subLine => {
    const unmasked = subLine
      .replace(/###COMPOUND_(\d+)###/g, (_, i) => compoundTails[Number(i)])
      .replace(/###PAREN_(\d+)###/g, (_, i) => parens[Number(i)])
      .trim();
    if (!unmasked || /^[:\-\*•\s]+$/.test(unmasked)) return;
    const parsed = parseIngredientString(unmasked, parseOptions);
    if (parsed) {
      const matched = matchIngredientTaxonomy(parsed, ingredientsBank);
      if (matched) {
        const destSection = (parsed.isToServe && currentSectionTitle.toLowerCase() !== 'to serve') ? 'To Serve' : currentSectionTitle;
        if (!sectionsMap[destSection]) sectionsMap[destSection] = [];
        sectionsMap[destSection].push(matched);
      }
    }
  });
}
