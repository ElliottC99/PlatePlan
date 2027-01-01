---
title: Parser UK Units, Citrus Juice Conversion, Root-Item Priority, Notes Routing, and Best Meal-Type Fit Score
date: 2027-01-01
type: fix
artifact_contract: ce-unified-plan/v1
product_contract_source: ce-brainstorm
---

# Parser UK Units, Citrus Juice Conversion, Root-Item Priority, Notes Routing, and Best Meal-Type Fit Score

## Goal Capsule

- **Objective:** Eliminate six recurring recipe-import and scoring friction points so pasted UK/US recipes parse cleanly into preferred metric UK ingredients, map accurately to Pantry taxonomy, route inline `Notes:` into Recipe Notes & Tips, and display the highest-scoring meal type when multiple meal types are selected.
- **Product Authority:** Requirements settled interactively in `/ce-brainstorm` (2027-01-01).
- **Open Blockers:** None.

## Product Contract

### Problem Frame

Pasted recipes from UK and international sources currently lose accuracy across six specific steps:
1. Citrus juice phrases (e.g., `"Juice of half of lemon"`) parse as `1 qty` of a non-discrete liquid instead of `ml` of citrus juice, triggering invalid-qty warnings and whole-fruit gram weights.
2. When a Pantry root item and a sub-type share the same name (or stem), the taxonomy matcher prefers the sub-type over the root item.
3. Unmeasured pinch seasoning with two leading modifiers (e.g., `"A good pinch of sea salt"`) slips past the implied salt/pepper filter and becomes `1 qty Good Pinch Of Sea Salt`.
4. Dual metric/imperial slash units and US/UK slash names (e.g., `"5g/⅛oz fresh coriander/cilantro"`) leak imperial units and US synonyms into the cleaned ingredient name.
5. Inline `Notes:` / tip blocks appearing inside the method section (e.g., `"Notes: *BE CAREFUL NOT TO RUSH THIS BTW, I don't want you grating your fingers."`) are treated as method steps instead of being routed to Recipe Notes & Tips.
6. When multiple meal types are selected on a recipe (e.g., Breakfast + Lunch), the Recipe Wizard and single-person modal scaling default to the first meal type (`types[0]`) instead of the highest-scoring meal type and its associated metrics.

### Requirements

- **R1 — Zest-aware citrus juice conversion:** When a recipe line specifies `"juice of [fraction/qty] [citrus]"` (lemon, lime, orange, grapefruit — including phrasing like `"juice of half of lemon"`, `"juice of ½ a lemon"`, `"juice of 1 lime"`) and **no zest** of that same citrus fruit appears anywhere in the recipe's ingredients, convert the line to `ml` of `[Citrus] Juice` (e.g., `Lemon Juice`, `Lime Juice`, `Orange Juice`, `Grapefruit Juice`) using standard UK culinary yields (Lemon `45ml`, Lime `30ml`, Orange `75ml`, Grapefruit `120ml`, rounded cleanly to the nearest integer or `5ml`). When zest of that same citrus fruit **is** used in the recipe (same line or another line), keep the line as whole-fruit `qty` (e.g., `1 qty Lemon`) so the household buys whole fruit rather than bottled juice.
- **R2 — Root-item priority on identical-name sub-type ties:** When matching an ingredient phrase against Pantry taxonomy, if a root item and a sub-type share the same normalized or stemmed name, the matcher must favour the **root item** over the sub-type across both exact and scored fallback passes (while preserving explicit user-learned aliases at whichever level the user chose).
- **R3 — Multi-modifier unmeasured salt/pepper pinch filtering:** Unmeasured salt and pepper lines with stacked informal modifiers — such as `"A good pinch of sea salt"`, `"a generous pinch of flaky sea salt"`, or `"a small dash of black pepper"` — must be dropped automatically as implied seasoning (matching existing `"a pinch of salt"` / `"salt to taste"` behavior), while explicit measured lines (e.g., `"1 tsp sea salt"`, `"5g salt"`) remain parsed and kept.
- **R4 — Preferred metric units & British English ingredient normalization:** Strip imperial slash counterparts from dual-unit measures (e.g., `"5g/⅛oz"`, `"100ml/3½fl oz"`, `"200g/7oz"`) so only the preferred metric unit (`g` / `ml`) and quantity remain, with no unit remnants left in the ingredient name. Normalize US/UK slash pairs and common US culinary terms to British English (e.g., `"5g/⅛oz fresh coriander/cilantro"` → `5g Fresh Coriander`; `courgette/zucchini` → `Courgette`; `aubergine/eggplant` → `Aubergine`; `rocket/arugula` → `Rocket`; `spring onion/scallion` → `Spring Onion`; `cornflour/cornstarch` → `Cornflour`; `prawns/shrimp` → `Prawns`, etc.).
- **R5 — Method-section `Notes:` extraction into Recipe Notes & Tips:** Detect callout/note lines (such as `Notes:`, `Recipe Notes:`, `Chef's Tips:`, `Top Tips:`, `Tips:`, `Serving Suggestions:`, `Storage:`, etc.) in **both** the ingredients section and the method section of pasted recipes, stripping them out of method steps and appending them cleanly to `recipe.notes` (Recipe Notes & Tips).
- **R6 — Best-scoring meal type across multi-meal-type UI surfaces:** Whenever a recipe has multiple meal types selected and no single meal-type filter or planner slot overrides it, the Fit Score badge, Elliott/Chloe calorie & protein breakdown metrics, and single-person scaling must all evaluate every selected meal type and display the **highest-scoring** meal type (and its matching metrics/label) consistently across Recipe Wizard Step 2, Recipe Wizard Review (Step 3/4), Recipe Detail Modal (including single-person ingredient scaling), and Recipe Vault cards.

### Key Decisions

- **KD1 (session-settled: user chose via blocking question):** Unmeasured pinch/dash salt and pepper lines with multiple modifiers (e.g., `"A good pinch of sea salt"`) are dropped automatically as implied seasoning, while explicit measurements (`"1 tsp sea salt"`) are kept.
- **KD2 (session-settled: user chose via blocking question):** Citrus juice yields default to standard UK culinary values (`Lemon = 45ml`, `Lime = 30ml`, `Orange = 75ml`, `Grapefruit = 120ml`), and conversion to bottled `[Citrus] Juice (ml)` only runs when zest of that same citrus fruit is absent from the recipe.
- **KD3 (session-settled: user specified in request):** On equal normalized/stemmed names between a Pantry root item and a sub-type, the root item wins.
- **KD4 (session-settled: user specified in request):** Ingredient cleaning keeps metric units and British English spelling, stripping imperial slash equivalents and US slash synonyms.
- **KD5 (session-settled: user specified in request):** Multi-meal-type Fit Score surfaces always pick the highest-scoring eligible meal type and display that meal type's label and metrics.

### Scope Boundaries

- **In Scope:** Recipe text/ingredient parser (`RecipeParserService.js`, `RecipeIngredientParser.js`), taxonomy matching priority, implied salt/pepper filter, method-section `Notes:` extraction, and multi-meal-type Fit Score selection across Recipe Wizard, Recipe Detail Modal, and Vault cards.
- **Out of Scope:** Retroactive Firestore migration of already-saved Vault recipes, changes to Pantry schema or Firestore rules, or planner slot-specific Fit Scores (where a slot explicitly specifies `breakfast`, `lunch`, or `dinner`).

### Success Criteria

1. `"Juice of half of lemon"` in a recipe without lemon zest parses as `23ml` (or `25ml`) `Lemon Juice` (valid `ml` unit, no invalid-qty warning); in a recipe that also uses lemon zest, it stays whole-fruit `Lemon` (`qty`).
2. When a root item and sub-type share the same name/stem (e.g., root `Tomato` and sub-type `Tomato`), auto-mapping selects the root item.
3. `"A good pinch of sea salt"` is omitted by `isImpliedSaltOrPepperLine`, while `"1 tsp sea salt"` is preserved.
4. `"5g/⅛oz fresh coriander/cilantro"` parses as `qty: 5, unit: 'g', name: 'Fresh Coriander'`, with no `1/8oz` or `Cilantro` left in the name or alias phrase.
5. Pasting a recipe containing `"Notes: *BE CAREFUL NOT TO RUSH THIS BTW, I don't want you grating your fingers."` inside the method section removes it from `method` and populates `notes`.
6. A recipe tagged `['breakfast', 'lunch']` where Breakfast scores `30%` and Lunch scores `1%` displays Breakfast (`30%`) and Breakfast's metrics across Recipe Wizard, Recipe Detail Modal, and Vault cards (when Vault filter is All).

### Outstanding Questions

- **Resolve Before Planning:** None.
- **Deferred to Planning (Resolved Below):**
  - Fractional citrus yields round to the nearest integer `ml` (e.g., half a lemon = `23ml`, half a lime = `15ml`, half an orange = `38ml`).
  - US→UK culinary synonym table covers common slash pairs and standalone US names (`coriander/cilantro`, `courgette/zucchini`, `aubergine/eggplant`, `rocket/arugula`, `spring onion/scallion`, `prawns/shrimp`, `mangetout/snow peas`, `swede/rutabaga`, `cornflour/cornstarch`, `caster sugar/superfine sugar`, `icing sugar/powdered sugar`, `double cream/heavy cream`, `single cream/light cream`, `bicarbonate of soda/baking soda`, `plain flour/all-purpose flour`).

---

## Technical Plan

### Architecture & Key Technical Decisions

- **Single parsing pipeline:** Keep all ingredient string cleanup, salt/pepper filtering, dual-unit stripping, UK spelling normalization, citrus-juice parsing, `detectZestedCitrus`, and taxonomy matching inside `src/services/RecipeIngredientParser.js`, with method-section `Notes:` extraction in `src/services/RecipeParserService.js`. No new parallel parser module.
- **Recipe-level zest context for citrus juice across all entry paths (R1):** Export `detectZestedCitrus(rawLines)` from `src/services/RecipeIngredientParser.js` and accept `options.zestedCitrus` (`Set` of lowercase citrus names: `'lemon'`, `'lime'`, `'orange'`, `'grapefruit'`) in `parseIngredientString(rawStr, options = {})`. Wire `{ zestedCitrus }` across all 4 recipe-level callers: `RecipeParserService.js`, `RecipeImporter.js` (microdata, DOM cards, JSON-LD), `RecipeWizardStep1Handlers.js` (Step 1A manual entry), and `RecipeAiParserService.js` (preserving converted `'Lemon Juice'` instead of overwriting with Gemini's `item.name`).
  - When a line matches `"juice of [qty/fraction] [citrus]"` (e.g., `"Juice of half of lemon"`, `"juice of ½ a lemon"`, `"juice of 1 lime"`, `"freshly squeezed juice of 2 oranges"`):
    - If `zestedCitrus.has(citrus)` is **false**: convert to `{ qty: Math.round(parsedQty * yieldMl), unit: 'ml', name: '${Citrus} Juice' }` using `{ lemon: 45, lime: 30, orange: 75, grapefruit: 120 }`.
    - If `zestedCitrus.has(citrus)` is **true**: keep `{ qty: parsedQty, unit: 'qty', name: '${Citrus}', notes: 'juice' }` so the shopping list and recipe use whole fruit.
  - Handle combined `"zest and juice of [qty] [citrus]"` directly as whole fruit `{ qty: parsedQty, unit: 'qty', name: '${Citrus}', notes: 'zest and juice' }`.
- **Root-item priority on identical-name sub-type ties (R2):** In `matchIngredientTaxonomy` (`src/services/RecipeIngredientParser.js:638-724`):
  - Keep Pass 1 exact learned alias priority intact so manual user overrides at either level still win.
  - Split Pass 2 exact name matching into two sequential loops: first check **all** root items (`normParsed === normIng`), and only if no root item matched, check **all** sub-types (`normParsed === normSub`). This fixes array-order shadowing while preserving existing singular-root vs plural-subtype exact matches (`scripts/test_variant_save_and_taxonomy_mapping.js` Test 6: root `Lemon` vs sub-type `Lemons` when parsed phrase is `'Lemons'`).
  - In the scored fallback loop, when a sub-type has the same normalized or stemmed name as a root item (`normSub === normIng || stemmedSub === stemmedIng`), break ties in favour of the root item (distinct sub-types like `"Cherry Tomatoes"` under `"Tomatoes"` remain unaffected).
- **Multi-modifier implied salt/pepper filter (R3):** In `isImpliedSaltOrPepperLine` (`src/services/RecipeIngredientParser.js:206-237`), allow repeating informal modifier words (`(?:(?:\d+|a|an|one|two|good|generous|small|big|large|tiny|heaped|little|fresh)\s+)*`) before `pinch|dash|sprinkle|twist|grinding|grind|crack|scattering|handful` so `"A good pinch of sea salt"` and `"a generous pinch of flaky sea salt"` are dropped cleanly, while explicit measurements (`1 tsp sea salt`, `5g salt`) still return `false` and stay kept. Also add `good` to `looseMatch` (`line 378`) as defence-in-depth for non-salt ingredients like `"a good pinch of chilli flakes"`.
- **Preferred metric units (both orders) & British English spelling (R4):**
  - Right after `UNICODE_FRACTIONS` expansion in `parseIngredientString`, strip dual metric/imperial units in **both** orders — `metric / imperial` (`5g/1/8oz` → `5g`, `100ml/3 1/2fl oz` → `100ml`), `metric (imperial)` (`500ml (17fl oz)` → `500ml`), `imperial / metric` (`1/8oz/5g` → `5g`, `1/2 cup / 120ml` → `120ml`), and `imperial (metric)` (`7oz (200g)` → `200g`) — so the preferred metric `g`/`ml` quantity always wins and zero unit remnants leak into `rawName`.
  - Add a focused `normalizeBritishEnglishIngredient(name)` helper in `src/services/RecipeIngredientParser.js` applied before `toTitleCase` (and inside `cleanIngredientPhraseForAlias`):
    - Resolves US/UK slash pairs in either order (`coriander/cilantro`, `courgette/zucchini`, `aubergine/eggplant`, `rocket/arugula`, `spring onion/scallion`, `prawns/shrimp`, `cornflour/cornstarch`, `mangetout/snow peas`, `caster sugar/superfine sugar`, `icing sugar/powdered sugar`, `double cream/heavy cream`, `single cream/light cream`, `bicarbonate of soda/baking soda`, `plain flour/all-purpose flour`).
    - Normalizes standalone US equivalents (`cilantro` → `coriander`, `zucchini` → `courgette`, `eggplant` → `aubergine`, `arugula` → `rocket`, `scallions?` → `spring onion`, `cornstarch` → `cornflour`).
- **Method-section `Notes:` extraction without swallowing steps (R5):** Extract a shared `isCalloutHeader(line)` helper in `src/services/RecipeParserService.js` and run a method-safe callout extraction pass on `rawMethodText` before `unpackCollapsedSteps`:
  - First pre-split inline `Notes:` / `Tips:` callouts that appear mid-paragraph after sentence punctuation (`([.!?])\s+(?=(?:Recipe\s+)?Notes?:|(?:Chef'?s?|Top)\s+Tips?:)`).
  - Exit `inCallout` whenever a subsequent numbered or bulleted method step starts (`^\s*(?:step\s*)?\d+[\.\):]\s+`) so a `Notes:` block above or between steps never swallows later method steps.
  - Trim trailing `#hashtags` / `ENJOY!` noise from captured notes and append cleanly to `notes`.
- **Best-scoring meal type across multi-meal-type UI surfaces (R6):**
  - Update Recipe Wizard call sites (`RecipeWizardStep2View.js:230`, `RecipeWizardStep2Handlers.js:90`, `RecipeWizardStep3View.js:61,145,169`, `RecipeWizardStep3Handlers.js:61-62,150,293,600`) from `types[0]` to `'all'` (including `recalculateWizardMacros` / `solveOptimalRecipeProducts`) when no explicit `options.mealType` override is supplied.
  - Surface the winning `fitResult.mealType` label (e.g., `Breakfast`) explicitly in the Recipe Wizard macro crossbar / review header and multi-type Fit Score badge when a recipe has multiple meal types selected.
  - Store `previewState.resolvedMealType = fitResult?.mealType || ...` in `RecipeDetailModalService.js` `renderRecipePreview` and read it in `computeRecipeScaleMultiplier` (and `updateSinglePersonServes`) so single-person ingredient scaling stays locked to the winning meal type when `previewState.mealType === 'all'`.

### Implementation Units

- **U1 — `src/services/RecipeIngredientParser.js` (R1, R2, R3, R4):**
  - Expand `isImpliedSaltOrPepperLine` for stacked informal modifiers (`a good pinch of sea salt`) and add `good` to `looseMatch`.
  - Add bidirectional dual metric/imperial stripper (`5g/1/8oz`, `1/8oz/5g`, `100ml/3 1/2fl oz`, `7oz (200g)`) and `normalizeBritishEnglishIngredient` (slash pairs + standalone US→UK terms).
  - Export `detectZestedCitrus(rawLines)` and add zest-aware citrus juice parser (`options.zestedCitrus` + `"zest and juice of ..."` + UK ml yields `45/30/75/120`).
  - Fix `matchIngredientTaxonomy` Pass 2 (all root exact matches before any sub-type exact matches; scored fallback breaks identical-name/stem ties in favour of root item while keeping Pass 1 learned aliases and distinct sub-types).
- **U2 — `src/services/RecipeParserService.js`, `RecipeImporter.js`, `RecipeWizardStep1Handlers.js`, `RecipeAiParserService.js` (R1, R5):**
  - Wire `detectZestedCitrus` + `{ zestedCitrus }` across all 4 recipe-level callers of `parseIngredientString`.
  - Share `isCalloutHeader` and run method-safe callout/note extraction (with inline `Notes:` splitting and numbered-step exit) on `rawMethodText` before `unpackCollapsedSteps`, appending extracted lines to `notes`.
- **U3 — Multi-meal-type Best Fit Score UI (`RecipeWizardStep2View.js`, `RecipeWizardStep2Handlers.js`, `RecipeWizardStep3View.js`, `RecipeWizardStep3Handlers.js`, `RecipeDetailModalService.js`) (R6):**
  - Switch Recipe Wizard Step 2 and Step 3/4 Fit Score, `recalculateWizardMacros`, and macro crossbar calls from `types[0]` to `'all'`, displaying the winning `fitResult.mealType` label alongside its score and metrics.
  - Persist `previewState.resolvedMealType` in `RecipeDetailModalService.js` so `computeRecipeScaleMultiplier` and `updateSinglePersonServes` match the winning meal type when `previewState.mealType === 'all'`.
- **U4 — Standalone Verification Suite & Full Regression Sweep:**
  - Add `scripts/test_parser_uk_citrus_notes_and_best_fit.js` asserting all 6 requirements + edge cases (including imperial-first dual units, mid-method `Notes:` not swallowing subsequent steps, citrus with vs without zest, and Test 6 singular/plural preservation).
  - Run `npm run lint`, `npm run build && node scripts/test_pwa_build.js && rm -rf dist`, `find src -name "*.js" -exec node --check {} +`, and all 66+ standalone Node tests.

### Risks & Mitigations

- **Existing parser tests:** Check `scripts/test_multi_recipe_parser.js`, `scripts/test_recipe_parser.js`, and `scripts/test_taxonomy_matching.js` to ensure UK spelling normalization and root-item priority do not regress any existing assertions (e.g., distinct sub-types like `"Cherry Tomatoes"` vs `"Tomatoes"` must still match `"Cherry Tomatoes"`!).
- **Method steps mentioning the word "note":** Only treat lines with an explicit callout header prefix (`Notes:`, `Recipe Notes:`, `Tips:`, etc. at start of line, optionally after a bullet/asterisk) as notes — never strip normal cooking instructions that mention "note that the sauce will thicken" mid-sentence.
- **Planner/Vault explicit meal-type overrides:** When a user filters Vault by `Lunch` or opens a `Lunch` slot from Today/Planner, `options.mealType` / `previewState.mealType` is `'lunch'` (not `'all'`), so explicit slot/filter overrides continue to score against that specific meal type.

