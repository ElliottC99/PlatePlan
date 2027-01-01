---
title: Universal Ingredient Name Finalizer, Explicit Parenthetical Measures, and UK Loose Quantifiers
date: 2027-01-01
type: fix
artifact_contract: ce-unified-plan/v1
product_contract_source: ce-brainstorm
---

# Universal Ingredient Name Finalizer, Explicit Parenthetical Measures, and UK Loose Quantifiers

## Goal Capsule

- **Objective:** Make it structurally impossible for parenthetical measures (`(1 tbsp)`, `(about 15g)`), exposed leading prepositions (`Of ...`), container/piece words (`Piece Of`, `Knob Of`), or comma prep notes (`, peeled and finely grated`) to leak into parsed ingredient names from any parser branch, and always prefer an explicit parenthetical measure over a vague word's estimate.
- **Product Authority:** Requirements settled interactively in `/ce-brainstorm` (2027-01-01).
- **Open Blockers:** None.

## Product Contract

### Problem Frame

`RecipeIngredientParser.parseIngredientString` has multiple early-return branches (`looseMatch`, `containerMatch`, `compMatch`, `dimMatch`/`thumbMatch`, `citrusJuice`, and Step 4). Only Step 4 stripped parentheticals `(...)`, comma notes, and leading articles, so lines like:
- `"A drizzle (1 tbsp) of olive oil"` → `name: "(1 Tbsp) Of Olive Oil"` (and guessed drizzle ml instead of `1 tbsp` = `15ml`)
- `"A thumb-sized piece (2.5cm) of fresh ginger, peeled and finely grated"` → `name: "(2.5cm) Of Fresh Ginger, Peeled And Finely Grated"`
- `"A knob (20g) of fresh ginger"` / `"A small handful (15g) of fresh coriander"` / `"2 x 400g tins chopped tomatoes (drained), organic"` → leaked parentheticals, `Of`, or prep notes into `name`.

### Requirements

- **R1 — Single universal name finalizer across ALL parser branches:**
  - Every return path in `parseIngredientString` (`looseMatch`, `containerMatch`, `compMatch`, `dimMatch`/`thumbMatch`, `citrusJuice`, and Step 4) must pass its raw ingredient name through one shared `finalizeIngredientName(rawName, extraNotes)` helper that:
    1. Extracts serving qualifiers (`to serve`, `for garnish`, etc.).
    2. Extracts **all** `(...)` parentheticals cleanly into `extractedParens` (so `(...)` never appears in `name`).
    3. Strips exposed leading prepositions/articles (`of`, `a`, `an`, `the`), stray punctuation (`/`, `-`, `:`, `*`), and exposed leading piece/chunk/container words (`piece of`, `chunk of`, `knob of`, `slice of`, `block of`, `tin of`, `can of`, `pack of`) left at the start after removing parens.
    4. Splits comma preparation notes (`, peeled and grated`, `, finely chopped`) into `notes`.
    5. Applies `normalizeBritishEnglishIngredient` and `toTitleCase`.
- **R2 — Prefer explicit parenthetical measures over vague/loose words:**
  - Add a general `extractExplicitMeasureFromParenthetical(parenText)` helper supporting metric (`g`, `kg`, `ml`, `l`), spoon/cup (`tbsp`, `tsp`, `cup`, `oz`, `fl oz`), and dimension (`cm`, `inch`) measures inside `(...)`.
  - On vague/loose lines (`drizzle`, `splash`, `glug`, `slug`, `dash`, `pinch`, `squeeze`, `dollop`, `knob`, `handful`, `bunch`, `thumb-sized piece`, `piece`, `chunk`): if a parenthetical contains an explicit measure (e.g., `"A drizzle (1 tbsp) of olive oil"`, `"A thumb-sized piece (20g) of fresh ginger"`, `"A thumb-sized piece (3cm) of fresh ginger"`, `"A small handful (15g) of fresh coriander"`), use that explicit measure via `convertToStrictUnit` (or `5g/cm` for ginger/turmeric) instead of the vague word's default estimate.
- **R3 — Expand UK loose/chunk quantifiers:**
  - Support common UK recipe phrasing in `looseMatch` / `thumbMatch`: `glug`, `slug`, `squeeze`, `dollop`, `knob`, `lump`, `chunk`, `piece` (with optional `a` / `an` + `small|large|generous|big|good|thumb-sized|heaped` modifiers), mapping safely to `UnitConversionService` (`glug`/`slug` → `drizzle`/`tbsp`, `dollop` → `tbsp`, `squeeze` → `tsp`, `knob`/`chunk`/`piece` of ginger/turmeric → `12.5g` or explicit parenthetical measure, `knob` of butter → `15g`).

### Key Decisions

- **KD1 (session-settled: user chose via blocking question):** Explicit measurements inside parentheses always override vague loose-word estimates (`"A drizzle (1 tbsp) of olive oil"` → `15ml Olive Oil`, `"A thumb-sized piece (20g) of fresh ginger"` → `20g Fresh Ginger`).
- **KD2 (session-settled: user specified in request):** Solve this structurally across all parser branches (not just a one-off patch for drizzle/ginger) so parentheticals, `Of ...`, and comma notes never leak into the ingredient name box.

---

## Technical Plan

### Implementation Units

- **U1 — `src/services/RecipeIngredientParser.js` (Universal `finalizeIngredientName`, `extractExplicitMeasureFromParenthetical`, length `cm/in` slash stripping, & UK loose quantifiers):**
  - Add metric/imperial length pairs (`cm|centimet(?:er|re)s?|mm` vs `in\.?|inch(?:es)?`) to `stripDualMetricImperialUnits` so `"4cm/1½in piece of fresh ginger"` becomes `"4cm piece of fresh ginger"` → `20g Fresh Ginger`.
  - Implement `extractExplicitMeasureFromParenthetical(parenText)` (metric `g/kg/ml/l` → drained-aware, spoon/imperial `tbsp/tsp/cup/oz/fl oz`, or dimension `cm/inch`).
  - Implement `finalizeIngredientName(rawName, existingNotes = [])` returning `{ name, cleanedRawName, extractedParens, notes, isToServe }` and route `looseMatch`, `containerMatch`, `compMatch`, `dimMatch`/`thumbMatch`, `citrusJuice`, and Step 4 through it.
  - Upgrade `looseMatch` and `dimMatch`/`thumbMatch` to accept `glug`, `slug`, `squeeze`, `dollop`, `knob`, `chunk`, `piece`, and prefer `extractExplicitMeasureFromParenthetical` whenever an explicit measure appears inside `(...)`.
  - Keep `cleanIngredientPhraseForAlias` aligned so leading `of`, `piece of`, `knob of`, `drizzle`, `glug`, `dollop`, `squeeze`, etc. are stripped from alias phrases too.
- **U2 — `src/services/UnitConversionService.js` (Safe estimates for new UK loose words):**
  - Ensure `glug`, `slug`, `dollop`, `squeeze`, `knob` have sensible `ESTIMATED_GRAMS_PER_UNIT` / `ESTIMATED_ML_PER_UNIT` entries so lines *without* parenthetical measures (e.g., `"A glug of olive oil"`, `"A knob of butter"`, `"A dollop of Greek yogurt"`) convert cleanly to `ml`/`g` instead of falling back to `1 qty`.
- **U3 — Verification & Full Regression Suite:**
  - Add `scripts/test_universal_name_finalizer_and_paren_measures.js` covering:
    - `"A drizzle (1 tbsp) of olive oil"` → `15 ml Olive Oil`
    - `"A pinch (5g/⅛oz) of fresh basil"` → `5 g Fresh Basil`
    - `"4cm/1½in piece of fresh ginger"` → `20 g Fresh Ginger`
    - `"A thumb-sized piece (2.5cm) of fresh ginger, peeled and finely grated"` → `12.5 g Fresh Ginger`
    - `"A thumb-sized piece (20g) of fresh ginger, grated"` → `20 g Fresh Ginger`
    - `"A knob (15g) of fresh ginger"` → `15 g Fresh Ginger`
    - `"A small handful (15g) of fresh coriander/cilantro, roughly chopped"` → `15 g Fresh Coriander`
    - `"A splash (1 tbsp) of soy sauce"` → `15 ml Soy Sauce`
    - `"A glug of olive oil"` → `ml Olive Oil` (not `qty`)
    - `"A dollop of Greek yogurt"` → `g Greek Yogurt` (not `qty`)
    - `"2 x 400g tins chopped tomatoes (drained), organic"` → `800 g Chopped Tomatoes` (no parens or comma notes in `name`)
    - `"2.5cm piece of fresh ginger (about 15g), finely grated"` → `15 g Fresh Ginger`
  - Run `npm run lint`, `npm run build && node scripts/test_pwa_build.js && rm -rf dist`, `find src -name "*.js" -exec node --check {} +`, and all 68 standalone Node tests.
