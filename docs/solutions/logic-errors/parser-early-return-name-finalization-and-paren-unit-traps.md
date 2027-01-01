---
title: Parser early-return name finalization, parenthetical "in" traps, and liquid loose units
date: 2027-01-01
category: logic-errors
module: recipe-ingredient-parser-and-unit-conversion
problem_type: logic_error
component: service_layer
symptoms:
  - "\"A drizzle (1 tbsp) of olive oil\" parsed as name `(1 Tbsp) Of Olive Oil` and \"A pinch (5g/⅛oz) of fresh basil\" parsed as `(5G) Of Fresh Basil`"
  - "\"4cm/1½in piece of fresh ginger\" failed length conversion and leaked `/1 1/2in` into the ingredient name"
  - "Parenthetical phrases like `(1 in total)` falsely matched as `1 inch` (12.7g) when `in` was matched without anchoring"
  - "\"A glug of olive oil\" converted to `g` instead of `ml` when `glug` was placed in `ESTIMATED_GRAMS_PER_UNIT`"
root_cause: logic_error
resolution_type: code_fix
severity: medium
related_components:
  - service_layer
tags:
  - recipe-ingredient-parser
  - unit-conversion
  - name-finalizer
  - parenthetical-measures
  - regex-traps
---

# Parser Early-Return Name Finalization, Parenthetical `"in"` Traps, and Liquid Loose Units

## Problem

`parseIngredientString` in `src/services/RecipeIngredientParser.js` had multiple early-return branches (`looseMatch`, `containerMatch`, `compMatch`, `dimMatch`/`thumbMatch`) that returned raw ingredient names directly without running Step 4's parenthetical, preposition, and comma-note cleanup. Fixing those branches also surfaced two subtle traps: matching bare `in` inside parentheticals misread `(1 in total)` as `1 inch`, and placing liquid pour words (`glug`, `slug`, `squeeze`) in `ESTIMATED_GRAMS_PER_UNIT` forced `g` instead of `ml`.

## Symptoms

- `"A drizzle (1 tbsp) of olive oil"` became `5 g` of `"(1 Tbsp) Of Olive Oil"` instead of `15 ml` of `"Olive Oil"`.
- `"A pinch (5g/⅛oz) of fresh basil"` became `0.5 g` of `"(5G) Of Fresh Basil"` instead of `5 g` of `"Fresh Basil"`.
- `"A knob (1 in total) of butter"` was misparsed as `12.7 g` (`1 inch × 5g/cm`) when `in` matched the English preposition `"in"`.
- `"A glug of olive oil"` returned `15 g` instead of `15 ml`.

## What Didn't Work

1. **Patching parenthetical stripping branch-by-branch:** Early-return branches (`looseMatch`, `containerMatch`, `compMatch`, `dimMatch`/`thumbMatch`) kept drifting out of sync — fixing `containerMatch` still left exposed `"Of "` on `"1 tin (400g) (drained) of chopped tomatoes"` until all branches were routed through one shared finalizer.
2. **Matching `in\.?` anywhere inside a parenthetical:** `extractExplicitMeasureFromParenthetical` initially allowed `in` before any whitespace, which matched English `"in"` in `(1 in total)` and `(2 in a pack)`.
3. **Adding `glug`/`slug`/`squeeze` to `ESTIMATED_GRAMS_PER_UNIT`:** `convertToStrictUnit` (`src/services/UnitConversionService.js:160`) returns `'g'` unconditionally for `ESTIMATED_GRAMS_PER_UNIT`, bypassing the `ML_PER_UNIT` liquid check (`isLiquidIngredient`).

## Solution

Landed in PR #107 (`v3.60.3`):

1. **One shared `finalizeIngredientName(rawInput, extraNotesList)` helper** (`src/services/RecipeIngredientParser.js`) used by every branch (`looseMatch`, `containerMatch`, `compMatch`, `dimMatch`/`thumbMatch`, and Step 4): extracts serving qualifiers and all `(...)` into notes, iteratively strips exposed leading punctuation, `of|a|an|the`, and plural/singular piece & container nouns (`pieces?|chunks?|knobs?|blocks?|tins?|cans?|... of`), splits comma prep notes into `notes`, and applies British English Title Case.
2. **Safe parenthetical `"in"` anchoring in `extractExplicitMeasureFromParenthetical`:** Match `inch(?:es)?`, `in.` (with period), or `in` only at end-of-parenthetical (`in(?=\s*$)`), never bare `in` followed by English words like `"total"` or `"a pack"`.
3. **Liquid pour quantifiers in `ML_PER_UNIT` (`src/services/UnitConversionService.js`):** Place `glug`, `slug`, and `squeeze` in `ML_PER_UNIT` (and `UNIT_MAP`) so liquids convert to `ml` while solid loose measures (`dollop`, `knob`) stay in `ESTIMATED_GRAMS_PER_UNIT` (`g`).

## Why This Works

- Routing all return paths through `finalizeIngredientName` guarantees that removing a mid-phrase parenthetical (`(1 tbsp)`, `(5g)`, `(drained)`) can never leave `(...)`, `Of ...`, or `, finely grated` in `name`.
- Anchoring bare `in` to end-of-parenthetical (or requiring `in.` / `inch`) prevents collisions with English `"in"` while still parsing `(1½ in)` and `(1 inch)`.
- `ML_PER_UNIT` is the only conversion table in `UnitConversionService.js` that routes liquids to `'ml'` and non-liquids to density-converted `'g'`.

## Prevention

- **Never add an early `return` in `parseIngredientString` without passing its raw name through `finalizeIngredientName`.**
- **Never match bare `in` as inches outside a `cm/in` pair or end-of-token anchor** — test against `"(1 in total)"` and `"in sauce"`.
- **Put liquid volume estimates in `ML_PER_UNIT` (not `ESTIMATED_GRAMS_PER_UNIT`)** when they should output `ml` for oils/sauces/juices.
- **Regression tests:** `scripts/test_universal_name_finalizer_and_paren_measures.js` (companion to `docs/solutions/logic-errors/identical-name-subtype-alias-hijack-and-metric-unit-precedence.md`).
