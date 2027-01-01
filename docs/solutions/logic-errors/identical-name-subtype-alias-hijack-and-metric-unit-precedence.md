---
title: Identical-name sub-type alias hijacking and container/slash metric unit precedence
date: 2027-01-01
category: logic-errors
module: recipe-ingredient-parser-and-taxonomy-matching
problem_type: logic_error
component: service_layer
symptoms:
  - "\"Fresh Basil\" mapped to the redundant sub-type `Fresh Basil (Fresh Basil)` even after Pass 2a gave root items priority over identical-name sub-types"
  - "Slash-separated measures such as `15ml/1 tbsp soy sauce` and `120ml / 4 fl oz / ½ cup oat milk` leaked secondary units into the parsed ingredient name"
  - "\"1 Block (280g) tofu\" and \"1 can (full fat) coconut milk (400ml)\" parsed as `1 qty` instead of `280g` / `400ml`"
root_cause: logic_error
resolution_type: code_fix
severity: high
related_components:
  - data_model
tags:
  - recipe-ingredient-parser
  - taxonomy-matching
  - subtype-aliases
  - metric-precedence
  - slash-units
  - container-weights
---

# Identical-Name Sub-Type Alias Hijacking and Container/Slash Metric Unit Precedence

## Problem

Three subtle precedence bugs in `src/services/RecipeIngredientParser.js` caused valid Pantry root items and metric weights/volumes to be overridden during recipe ingestion:
1. In `matchIngredientTaxonomy`, Pass 1 checked `sub.aliases` **before** Pass 2a checked exact root-item names (`normParsed === normIng`). Any redundant sub-type sharing the exact same name as its parent root item (e.g., `Fresh Basil` under root `Fresh Basil`) that had accumulated old aliases (`"fresh basil"`, `"basil"`) hijacked matching before Pass 2a ever ran.
2. `stripDualMetricImperialUnits` only stripped a single pass of `oz / fl oz / lb / cup / pint` pairs, missing `tbsp / tsp` pairs, 3-way unit chains (`120ml / 4 fl oz / ½ cup`), thousands commas, and numeric ranges.
3. Step 4's parenthetical metric fallback only ran when `effectiveUnit === 'qty'`, so container lines whose first parenthetical wasn't a weight (e.g., `"1 can (full fat) coconut milk (400ml)"`) entered Step 4 with `parsedUnit = 'can'`, skipped the parenthetical upgrade, and collapsed to `1 qty` inside `convertToStrictUnit`.

## Symptoms

- Pasting `"Fresh Basil"` or `"Basil"` resolved to `subtypeId: sub_fresh_basil` instead of the root item `Fresh Basil` (`subtypeId: null`).
- Pasting `"15ml/1 tbsp soy sauce"` or `"120ml / 4 fl oz / ½ cup oat milk"` left `"/1 Tbsp"` or `"/ ½ Cup"` at the front of the ingredient name.
- Pasting `"1 Block (280g) tofu"` parsed as `1 qty Block Tofu` with `(280g)` demoted to notes, and `"1 can (full fat) coconut milk (400ml)"` flagged `isInvalidQtyUnit: true`.

## What Didn't Work

1. **Fixing only Pass 2a (`normParsed === normIng`) and local parent comparison (`normSub === normIng`):** In PR #103, Pass 2a checked all root items before sub-types and penalized `isSameAsRoot` in the scored loop, yet live Pantry data still mapped `"Fresh Basil"` to the sub-type because Pass 1 (`sub.aliases`) returned early before Pass 2a. Additionally, checking only `normSub === normIng` missed cross-root shadowing when a sub-type under an *earlier* root item matched a *later* root item's name.
2. **Single-pass `metric / imperial` regex without `tbsp/tsp`:** Leaving `tbsp`/`tsp` out of `SECONDARY_UNIT_TOKEN` and running one pass left secondary measures in 3-way chains (`120ml / 4 fl oz / ½ cup`) and metric/spoon pairs (`15ml/1 tbsp`).
3. **Restricting Step 2 container weights to `1 x pack ... (160g)`:** Requiring an explicit `x` and trailing `(weight)` missed `"1 Block (280g) tofu"`, `"1 (280g) block tofu"`, and multi-parenthetical lines like `"1 can (full fat) coconut milk (400ml)"`.

## Solution

Landed in PR #103 (`v3.60.1`) and PR #105 (`v3.60.2`) in `src/services/RecipeIngredientParser.js`:

1. **Precompute all root-item names/stems before Pass 1 and promote identical-name sub-type aliases (`matchIngredientTaxonomy`):**
   - Split Pass 1 into **Pass 1a** (exact `ing.aliases` across all root items) followed by **Pass 1b** (`sub.aliases`). When a `sub.aliases` hit belongs to a sub-type with `normSub === normIng`, return the **root item** (`subtypeId: null`) instead of the redundant sub-type.
   - In the scored fallback loop, precompute `allRootNormNames` and `allRootStemNames` across all root items so any sub-type sharing a name/stem with *any* root item yields to the root item, while promoting stale `sub.aliases` on identical-name sub-types to the root item. Distinct sub-types (`Thai Basil`, `Cherry Tomatoes`) and plural sub-types (`Lemons` under `Lemon`) stay untouched.
2. **Multi-pass slash/parenthetical metric normalizer (`stripDualMetricImperialUnits`) + leading-slash guard:**
   - Normalize thousands commas (`1,000` → `1000`), include `tbsp/tablespoon/tsp/teaspoon` in `SECONDARY_UNIT_TOKEN`, support ranges (`NUM_RANGE_TOKEN`), and loop up to 3 passes until stable so 3-way chains collapse cleanly to metric `g`/`ml`.
   - Strip any surviving leading `/ <measure>` on `rawName` right after `unitMatch` as defence-in-depth.
3. **Container & produce parenthetical `g`/`ml` preference over `qty`:**
   - Extract metric weights from parentheticals via `extractMetricFromParenthetical` (preferring explicit `drained` weight without spanning across `/`).
   - Match container weights in all 3 positions (`1 (280g) block tofu`, `1 Block (280g) tofu`, `1 block tofu (280g)`), strip trailing `(...)` before comma-splitting, and in Step 4 allow both `'qty'` and container `parsedUnit` values (`can`, `tin`, `pack`, `block`, etc.) to upgrade to parenthetical `g`/`ml` (multiplying `count × weight` for containers unless `total` is stated, and treating plain produce parentheticals as total unless `each` is stated).

## Why This Works

- Live Firestore Pantry records accumulate historical `sub.aliases` over time. Any root-item preference rule that only lives in Pass 2 is silently bypassed unless Pass 1 and the scored alias loop enforce the same identical-name promotion rule.
- Running `stripDualMetricImperialUnits` iteratively until convergence guarantees that arbitrary-order 2-way and 3-way unit conversions always collapse to the single metric measure before quantity/unit tokenization.
- Checking container `parsedUnit` keys (`can`, `tin`, `pack`, `block`, etc.) alongside `'qty'` in Step 4 closes the gap where `unitMatch` recognizes the container noun before `convertToStrictUnit` turns it into `'qty'`.

## Prevention

- **Always test `matchIngredientTaxonomy` with stale `sub.aliases` populated**, not only empty alias arrays — live Pantry data carries historical learned aliases on redundant sub-types.
- **When adding a new unit or container parser rule in `RecipeIngredientParser.js`, check both Step 2 (early-return patterns) and Step 4 (`unitMatch` + `extractedParens`)**, because multi-parenthetical lines (`1 can (full fat) coconut milk (400ml)`) fall through Step 2 into Step 4 with `parsedUnit = 'can'`.
- **Regression tests:** `scripts/test_slash_units_and_metric_over_qty.js` and `scripts/test_parser_uk_citrus_notes_and_best_fit.js` cover stale `Fresh Basil` `sub.aliases`, 2-way/3-way slash chains, container/produce parenthetical `g`/`ml` precedence, and drained weights alongside `scripts/test_variant_save_and_taxonomy_mapping.js` (Test 6).
