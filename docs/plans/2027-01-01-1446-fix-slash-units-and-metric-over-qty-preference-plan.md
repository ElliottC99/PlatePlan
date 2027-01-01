---
title: Complete Slash-Unit Cleanup and Metric (g/ml) Preference Over Qty
date: 2027-01-01
type: fix
artifact_contract: ce-unified-plan/v1
product_contract_source: ce-brainstorm
---

# Complete Slash-Unit Cleanup, Metric (`g`/`ml`) Over `qty`, and Root-Item Alias Priority

## Goal Capsule

- **Objective:** Stop secondary slash/parenthetical volumes and weights from leaking into parsed ingredient names, prefer explicit metric weights/volumes (`g` / `ml`) over discrete counts (`qty`) (e.g., `"1 Block (280g) tofu"` → `280g Tofu`), and ensure identical-name sub-types (like `Fresh Basil` under root `Fresh Basil`) never hijack root-item mapping via old `sub.aliases`.
- **Product Authority:** Requirements settled interactively in `/ce-brainstorm` (2027-01-01).
- **Open Blockers:** None.

## Product Contract

### Problem Frame

Two related parser gaps still corrupt ingredient names and units when pasting recipes:
1. **Secondary volumes/weights leak into ingredient names around slashes:** `stripDualMetricImperialUnits` only handles two-way `metric / imperial` pairs for `oz / fl oz / lb / cup / pint`. It misses `tbsp / tsp / tablespoon / teaspoon` (e.g., `"15ml/1 tbsp soy sauce"`, `"1 tbsp/15ml oil"`), 3-way chains (`"120ml / 4 fl oz / ½ cup milk"`), comma-formatted numbers (`"1,000ml / 1¾ pints"`), and ranges (`"200-250g/7-9oz"`). When any secondary `/ <measure>` survives, it lands at the front of the ingredient name.
2. **Parenthetical metric weights stay as `qty` instead of `g`/`ml`:** Lines like `"1 Block (280g) tofu"`, `"2 tins (400g) chopped tomatoes"`, `"1 can (400ml) coconut milk"`, or `"2 onions (about 200g)"` currently miss the strict `1 x pack ... (160g)` regex, falling through as `1 qty Block Tofu` with `(280g)` demoted to notes.

### Requirements

- **R1 — Complete slash & chained dual/triple-unit cleanup:**
  - Strip secondary slash-separated and parenthetical unit conversions in **any order** across metric (`g`, `kg`, `ml`, `l`), imperial (`oz`, `fl oz`, `lb`, `cup`, `pint`), and spoon measures (`tbsp`, `tablespoon`, `tsp`, `teaspoon`), always keeping the preferred metric `g` / `kg` / `ml` / `l` amount and unit.
  - Handle 3-way chains (`"120ml / 4 fl oz / ½ cup milk"` → `120ml Milk`), comma-formatted numbers (`"1,000ml / 1¾ pints"` → `1000ml`), and numeric ranges (`"200-250g / 7-9oz"` → `200-250g`, taking the existing range policy).
  - Add a defence-in-depth post-unit pass in `parseIngredientString` so if `rawName` still starts with a leading slash measure (e.g., `/ 1 tbsp ...`, `/ 1/2 cup ...`, `/ 17 fl oz ...`, `or 15ml ...`), that secondary measure is stripped before cleaning the ingredient name.
- **R2 — Prefer `g`/`ml` over `qty` when parenthetical/container weights exist:**
  - Whenever an ingredient line has a leading count + parenthetical metric weight/volume — in any position (`"1 Block (280g) tofu"`, `"1 (280g) block tofu"`, `"1 block tofu (280g)"`, `"2 tins (400g) chopped tomatoes"`, `"1 can (400ml) coconut milk"`, `"1 pack (160g) halloumi"`, `"2 onions (about 200g)"`):
    - **Containers** (`block`, `tin`, `can`, `pack`, `packet`, `package`, `jar`, `pot`, `tub`, `bag`, `box`, `bottle`, `carton`, `pouch`, `sachet`, `bar`, `loaf`, `roll`, `tub`): multiply `count × innerMetricWeight` (e.g., `"1 Block (280g) tofu"` → `280g Tofu`, `"2 tins (400g) chopped tomatoes"` → `800g Chopped Tomatoes`), **unless** the parenthetical explicitly says `total` / `in total` / `altogether` (in which case use the stated total directly). Strip the container noun from the ingredient name and record the original container info in `notes` (e.g., `1 block (280g)`).
    - **Plain produce / non-containers** (e.g., `"2 onions (about 200g)"`, `"3 carrots (approx 250g)"`): use the parenthetical metric weight as the **total** (`200g Onions`, `250g Carrots`) unless the parenthetical explicitly says `each` (e.g., `"2 sweet potatoes (200g each)"` → `400g Sweet Potatoes`).
    - **Drained weight in parentheticals** (e.g., `"1 tin (400g, 240g drained) chickpeas"` or `"1 can (240g drained) black beans"`): prefer the drained metric weight when explicitly labelled `drained`.

- **R3 — Root-item priority over identical-name sub-type aliases (`Fresh Basil` fix):**
  - In `matchIngredientTaxonomy`, when a sub-type has the exact same normalized name as a root item (`normalizeTaxonomyName(sub.name) === normalizeTaxonomyName(ing.name)` — e.g., sub-type `Fresh Basil` under root `Fresh Basil`), old learned aliases on `sub.aliases` must NOT hijack matching away from the root item:
    - In Pass 1 (exact normalized alias lookup), if a `sub.aliases` hit belongs to an identical-name sub-type, map it to the **root item** (`subtypeId: null`) instead of the redundant sub-type.
    - In the scored fallback loop, when `isSameAsRoot` is true, cap `sub.aliases` scores below root-item exact/stemmed/alias scores (or promote the match to the root item) so `"Fresh Basil"` / `"Basil"` / `"Fresh Basil Leaves"` always resolve to the root item `Fresh Basil`.
    - Preserve distinct sub-types (`Cherry Tomatoes` under `Tomatoes`) and distinct plural sub-types (`Lemons` under `Lemon`).

### Key Decisions

- **KD1 (session-settled: user chose via blocking question):** For containers (`block`, `tin`, `can`, `pack`, etc.), multiply `count × parenthetical g/ml` unless `total` is specified; for plain produce (`2 onions (about 200g)`), treat parenthetical `g/ml` as total unless `each` is specified.
- **KD2 (session-settled: user specified in request):** Always prefer `g` / `ml` over `qty` when both are present, and never let slash-separated secondary volumes/weights leak into parsed ingredient names.

### Scope Boundaries

- **In Scope:** `src/services/RecipeIngredientParser.js` (`stripDualMetricImperialUnits`, parenthetical metric extraction, post-unit slash cleanup, and `cleanIngredientPhraseForAlias`) plus standalone regression tests.
- **Out of Scope:** Stock-cube + water compound rules (already handled by Step 0/0a), citrus juice conversion (shipped in v3.60.1), or retroactive edits to saved Vault recipes.

---

## Technical Plan

### Implementation Units

- **U1 — `src/services/RecipeIngredientParser.js` (`stripDualMetricImperialUnits` & post-unit slash guard, R1):**
  - Normalize thousands commas (`1,000` → `1000`) at the start of `stripDualMetricImperialUnits`.
  - Expand `SECONDARY_UNIT_TOKEN` to include `tbsp|tablespoons?|tbl|tbs|tb|tsp|teaspoons?` alongside `fl oz|oz|lbs|cups|pints`.
  - Support numeric ranges (`NUM_RANGE_TOKEN`: e.g. `200-250`, `1–2`) in both metric and secondary tokens.
  - Run the slash/parenthetical stripping loop up to 3 passes (until stable) so 3-way chains like `"120ml / 4 fl oz / ½ cup milk"` collapse completely to `"120ml milk"`.
  - Add a defence-in-depth leading-slash measure stripper right after `unitMatch` in `parseIngredientString` (e.g., strips `/\s*\/\s*(?:about\s+)?${NUM_RANGE_TOKEN}\s*(?:${METRIC_UNIT_TOKEN}|${SECONDARY_UNIT_TOKEN})\b/i` repeated while at the start of `rawName`).
  - Ensure `cleanIngredientPhraseForAlias` runs the updated `stripDualMetricImperialUnits` so aliases never retain slash volumes either.
- **U2 — `src/services/RecipeIngredientParser.js` (Parenthetical `g`/`ml` over `qty` preference, R2):**
  - Replace the narrow Step 2 `parenMult` regex with a unified container + parenthetical metric extractor that handles:
    1. Leading count + optional `x` + container noun + `(metric)` + ingredient: `"1 Block (280g) tofu"`, `"2 tins (400g) chopped tomatoes"`, `"1 can (400ml) coconut milk"`, `"1 x pack (160g) halloumi"`.
    2. Leading count + optional `x` + `(metric)` + container noun + ingredient: `"1 (280g) block tofu"`, `"2 (400g) tins chickpeas"`.
    3. Leading count + optional `x` + container noun + ingredient + `(metric)`: `"1 block tofu (280g)"`, `"1 x pack plant-based chicken pieces (about 160g)"`.
    4. Plain produce/item count + ingredient + `(metric)` (Step 4 fallback when `parsedUnit === 'qty'` and `extractedParens` contains a metric `g`/`kg`/`ml`/`l` value): `"2 onions (about 200g)"` → `200g Onions` (or multiply if `each` is present).
  - If a parenthetical contains a `drained` weight (`240g drained` / `drained weight 240g`), prefer that weight over the gross weight.
  - Preserve existing container notes (`1 block (280g)`) and `isToServe` flags, and apply `normalizeBritishEnglishIngredient` + `convertToStrictUnit` cleanly.
- **U3 — `src/services/RecipeIngredientParser.js` (`matchIngredientTaxonomy` identical-name sub-type alias fix, R3):**
  - In Pass 1 (`lines 849-860`), check `allRootNormNames` / `normalizeTaxonomyName(sub.name) === normalizeTaxonomyName(ing.name)`: if an identical-name sub-type's alias matches `normParsed`, resolve to the root item (`subtypeId: null`) instead of the redundant sub-type.
  - In the scored fallback (`lines 914-921`), when `isSameAsRoot` is true, score `sub.aliases` below `ing.aliases` / `stemmedIng` (or resolve to the root item) so stale `sub.aliases` on an identical-name sub-type never override the root item.
- **U4 — Verification & Regression Suite:**
  - Add `scripts/test_slash_units_and_metric_over_qty.js` testing all slash forms (2-way, 3-way, tbsp/tsp, commas, ranges, imperial-first), all parenthetical `g`/`ml` forms (`1 Block (280g) tofu`, `2 tins (400g) chopped tomatoes`, `1 (280g) block tofu`, `1 block tofu (280g)`, `2 tins (800g total) tomatoes`, `2 onions (about 200g)`, `2 sweet potatoes (200g each)`, `1 tin (400g, 240g drained) chickpeas`), and `Fresh Basil` with stale `sub.aliases: ['fresh basil', 'basil']` mapping to the root item `Fresh Basil` (`subtypeId: null`).
  - Run `npm run lint`, `npm run build && node scripts/test_pwa_build.js && rm -rf dist`, `find src -name "*.js" -exec node --check {} +`, and all 67 standalone Node tests.

### Success Criteria

1. `"15ml/1 tbsp soy sauce"`, `"1 tbsp/15ml olive oil"`, `"120ml / 4 fl oz / ½ cup milk"`, `"1,000ml / 1¾ pints vegetable stock"`, and `"200-250g/7-9oz tofu"` all parse cleanly into `g` or `ml` with zero volume/unit remnants in `name` or alias phrases.
2. `"1 Block (280g) tofu"` parses as `qty: 280, unit: 'g', name: 'Tofu'`.
3. `"2 tins (400g) chopped tomatoes"` parses as `qty: 800, unit: 'g', name: 'Chopped Tomatoes'`.
4. `"2 onions (about 200g)"` parses as `qty: 200, unit: 'g', name: 'Onions'`.
5. `"1 tin (400g, 240g drained) chickpeas"` parses as `qty: 240, unit: 'g', name: 'Chickpeas'`.
6. All 66 existing standalone Node tests remain green alongside the new test suite.
