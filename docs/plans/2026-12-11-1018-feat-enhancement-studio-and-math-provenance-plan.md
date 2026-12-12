---
artifact_contract: ce-unified-plan/v1
product_contract_source: ce-brainstorm
execution: code
date: 2026-12-11
topic: enhancement-studio-and-math-provenance
status: ready-for-work
---

# Plan: Honest Meal Enhancement Studio & Math Provenance Receipts (Track B)

## Goal Capsule

- **Objective:** Make PlatePlan's Meal Enhancement workflow genuinely useful, trustworthy, and consistent with the live Pantry solver, while making macro and Fit Score calculations inspectable and repairable in one tap across every meal screen.
- **Means:** Unify `RecipeEnhancementService` and `RecipeEnhancementModalUI` onto `RecipeProductSolver`, surface the 3-route Hybrid Workspace (*Swap Only*, *Lean & Boost*, *Goal-Seek*) with abstract-taxonomy learned swap preferences and safe default-pinned culinary goal-seek, suppress parser alias learning on `enhanced` variants, and add a shared tap-to-inspect **Math Provenance** receipt with 1-tap coverage repair across Vault, Recipe Detail, Enhancement, Planner, and Today.
- **Product Authority:** Scoped strictly to Track B (Honest Meal Enhancement Studio, Safe Pin & Float Goal-Seek, and Math Provenance Receipts) from `docs/ideation/2026-12-11-meal-planner-enhancement-and-multi-format-parsing-ideation.html`. Track A (Multi-Format Capture, PR #99) and Track C (Whole-Day Planner & Cook Mode) are separate work and not active scope.
- **Open Blockers:** None.

---

## Product Contract

### Summary

Opening **Enhance Recipe** launches a unified **Hybrid Workspace** backed directly by `RecipeProductSolver` and the household's live Pantry bank toward an 85+ Fit Score. Three rendered route tabs (*Swap Only*, *Lean & Boost*, *Goal-Seek*) let users accept or reject bespoke Pantry suggestions, pin/unpin individual ingredients for safe culinary quantity adjustments, layer custom swaps via searchable autocomplete (replacing all native `<select>` dropdowns), or clear suggestions to go purely custom — with every custom swap remembered as an abstract-taxonomy *enhancement preference* (never a pinned `productId`). Saving an enhanced variant suppresses parser alias prompts/auto-learning so intentional swaps (e.g., *crème fraîche → light cream cheese*) never poison future recipe parsing. Across Vault, Recipe Detail, Enhancement, Planner, and Today, tapping any macro or Fit Score pill opens a shared **Math Provenance** receipt showing each ingredient's chosen Pantry product, gram/ml conversion, Fit Score band, and 1-tap inline repair for unmapped items or missing weights.

### Problem Frame

Meal Enhancement currently locks users to a single hidden route (`.enh-route-tab` listeners exist with no rendered tabs), never calls `runSwaps()`, falls back to synthetic macros (`+140 kcal / +24g` tofu, `620 kcal / 42g`, `Math.max(100, ...)` floors, and a broken `solvedEnh?.macros?.perServing` check), drops learned swap preferences because the writer and reader disagree on schema, uses native `<select>` dropdowns, and triggers parser alias learning on enhanced ingredient swaps. Separately, macro and Fit Score badges across all screens are opaque aggregates with no way to verify which Pantry product or missing weight produced the number.

### Requirements

- **R1 — Solver-Native Enhancement Engine & Zero Synthetic Fallbacks:** Unify `RecipeEnhancementService` and `RecipeEnhancementModalUI` onto `RecipeProductSolver` + `calculateMealFitScore` (fixing `solvedEnh?.macros?.cal` / `prot` instead of non-existent `perServing`), and remove all synthetic macro fallbacks (`+140 kcal / +24g` tofu booster, `620 kcal / 42g` default, `Math.max(100, ...)` floors, and `Math.max(beforeScore, ...)` clamping).
- **R2 — Hybrid Workspace with 3 Rendered Route Tabs (A/B/C Modes):** Render the 3 route tabs (*Swap Only*, *Lean & Boost*, *Goal-Seek*) in `RecipeEnhancementModalUI` alongside a 1-tap **"Clear All (Custom Only)"** action and **"Original vs. Enhanced"** A/B compare strip so users can work in Mode A (custom), Mode B (smart Pantry suggestions), or Mode C (hybrid) inside one view.
- **R3 — Live Pantry Swap Graph, Abstract Learned Swap Preferences & Searchable Autocomplete:** Replace static `SWAP_OPPORTUNITIES` fallbacks and both native `<select>` dropdowns (`.enh-swap-select` and `#enh-custom-source-ing`) with live Pantry-sibling swap discovery and searchable autocomplete inputs. Persist custom swaps to `preferences.swapPreferences` using abstract taxonomy (`preferredIngredientId`, `preferredSubtypeId`, `preferredName` — never `preferredProductId`) and read that same schema at top priority in `findCulinarySwapCandidates`.
- **R4 — Safe Pin & Float Culinary Goal-Seek:** In the *Goal-Seek* route, default spices, herbs, sauces, aromatics, and baking staples to **Pinned** (untouched); allow primary proteins, carb bases, and cooking fats to float within tight, cookable bounds (oil ≥ 50% or 1 tsp, carbs ±25%, protein +0% to +40%, rounded to 5g / 10g / ½-unit steps). Provide a 1-tap Pin/Float lock icon per ingredient row so users can pin or unpin any ingredient and re-solve toward 85+ with clear before/after gram diffs.
- **R5 — Suppress Parser Alias Learning on Enhanced Variants:** Skip `promptRecipeWizardAliases` in Step 2 whenever `wizardState.activeVariant === 'enhanced'`, and exclude `recipeToSave.enhanced?.ingredients` from Step 3 auto-alias learning (`learnIngredientAlias`) so intentional swaps never corrupt future recipe parsing.
- **R6 — Tap-to-Inspect Math Provenance Receipt & 1-Tap Coverage Repair:** Expose a shared `openMathProvenanceModal(recipe, context)` triggered by tapping any Fit Score or macro badge across Vault, Recipe Detail, Enhancement, Planner, and Today. Display per-ingredient abstract taxonomy binding, solver-chosen Pantry product (and `+3pt` churn-gate lift), `UnitConversionService` gram/ml conversion, asymmetric Fit Score band (`Optimal` / `Grace` / `Deficit` / `Surplus`), and an explicit coverage warning (`X/Y mapped · ⚠ N missing weight`) with 1-tap inline repair (taxonomy autocomplete or `ProductRepository` `itemWeight` edit).

### Scope Boundaries (Out of Scope)

- Track A (Multi-Format Recipe Capture, PR #99) and Track C (Whole-Day Planner & Today Cook Mode).
- Replacing `recipe.enhanced` storage schema with runtime-only lenses (rejected during ideation due to 253 `.enhanced` consumers).
- Live fridge inventory tracking.

### Key Decisions

- **Hybrid Workspace in one view** over separate 3-mode wizard tabs — lets users fluidly mix smart Pantry suggestions with custom tweaks and learned swaps without restarting.
- **Abstract taxonomy learned swaps (`preferredIngredientId` + `preferredSubtypeId`)** over `preferredProductId` — stays consistent with PlatePlan's dynamic product solver and survives supermarket brand switches.
- **Default-pinned culinary guardrails with 1-tap per-row locks** — keeps Goal-Seek edits genuinely cookable while giving users effortless override control.
- **All 5 meal screens wired to one shared Math Provenance modal** — guarantees 1:1 calculation transparency everywhere without duplicating modal markup.

### Success Criteria

- Opening Enhance Recipe renders all 3 route tabs (*Swap Only*, *Lean & Boost*, *Goal-Seek*), zero native `<select>` controls, and zero synthetic tofu or floor macros; live Fit Score matches Vault/Planner 1:1.
- Applying a custom swap (e.g., *crème fraîche → light cream cheese*) persists to `preferences.swapPreferences` and surfaces as the `#1 ⭐ Learned Swap` on the next recipe containing crème fraîche.
- Saving an enhanced recipe variant triggers zero alias prompts and calls `learnIngredientAlias` zero times for enhanced ingredients.
- Tapping a macro/Fit Score pill on Vault, Recipe Detail, Enhancement, Planner, or Today opens the Math Provenance receipt showing exact solver product picks, conversions, and 1-tap coverage repair.

---

## Planning Contract

- **Branch & Workflow:** Create `dev/enhancement-studio-and-provenance` from latest `origin/development` via `git checkout -b dev/enhancement-studio-and-provenance origin/development`. Target PR to `development` only (never `main`, never bump `package.json`).
- **Architecture Constraints:** Pure browser ES modules (no bundler), custom `DialogHelpers.js` dialogs only, searchable autocomplete over `<select>`, `ProductRepository` as single writer for `itemWeight` updates during inline repair, `node --check` clean on every module in `src/`.

---

## Implementation Units

### U1 — Solver-Native Enhancement Engine, Abstract Learned Swaps & Safe Pin/Float Goal-Seek (`src/services/RecipeEnhancementSwaps.js`, `src/services/RecipeEnhancementService.js`, `src/services/RecipeProductSolver.js`)
- **Goal:** Eliminate all synthetic fallbacks, unify route evaluation on `RecipeProductSolver` + `calculateMealFitScore`, upgrade `findCulinarySwapCandidates` to read abstract taxonomy `swapPreferences`, and implement the 3 real route modes (`swaps`, `balanced`, `goal_seek`).
- **Files:** Edit `src/services/RecipeEnhancementSwaps.js`, `src/services/RecipeEnhancementService.js`, and `src/services/RecipeProductSolver.js`.
- **Key Mechanics:**
  - In `RecipeProductSolver.js`: extend `buildSolverOutput` to also return `carbs` and `fat` inside `macros` (`{ cal, prot, carbs, fat }`) and compact `lineTrace[]` entries (`lineKey`, `ingredientName`, `qty`, `unit`, `grams`, `chosenProductId`, `chosenProductName`, `kcal`, `prot`, `isChurnGateSwitch`, `missingReason`) so Enhancement and Math Provenance both read 100% solver-verified totals.
  - In `RecipeEnhancementSwaps.js`: update `findCulinarySwapCandidates` to resolve learned `swapPreferences[key]` by `preferredIngredientId` / `preferredSubtypeId` (with backward-compat fallback if legacy `preferredProductId` exists) via live `products` matching, scan same-category/same-role Pantry siblings ranked by `ΔProt / ΔKcal` efficiency, and preserve `SWAP_OPPORTUNITIES` regex matching only when it resolves to a real live Pantry product (dropping `productId: null` placeholders).
  - In `RecipeEnhancementService.js`:
    - Preserve Stage A (`stageAOptimal === true`) short-circuit when `usedCombo && score >= 85`.
    - Remove hardcoded `+140 kcal / +24g` tofu booster (`:331-354`), default `{ calories: 620, protein: 42, carbs: 60, fat: 18 }` (`:690-697`), `Math.max(100, ...)` floors (`:394-402`), and `Math.max(beforeScore, ...)` clamping (`:418`).
    - Wire `runSwaps()` cleanly into the `swaps` (*Swap Only*) and `balanced` (*Lean & Boost*) routes using `toGrams` from `UnitConversionService.js` (no dependency on unmerged PR #98).
    - Add `classifyCulinaryLockDefault(ing)` (defaults spices, herbs, sauces, aromatics, baking staples to `'pinned'`; proteins, carb bases, cooking fats to `'float'`) and `runPinAndFloatGoalSeek(workingIngredients, { pinnedIndices, targetScore: 85, ... })` with strict bounds (oil ≥ 50% / 1 tsp, carbs ±25%, protein +0%..+40% or discrete `+1` step when `origQty <= 2`, rounded to cookable 5g/10g/0.5-qty increments) evaluated strictly via `solveOptimalRecipeProducts` + `calculateMealFitScore`.
    - Return 3 distinct routes (`swaps`, `balanced`, `goal_seek`) with solver-verified `macros: { cal, prot, carbs, fat }` and `predictedScore`.

### U2 — Hybrid Enhancement Workspace UI (`src/components/recipe/RecipeEnhancementModalUI.js`)
- **Goal:** Render the 3-route switcher, A/B Original vs. Enhanced compare strip, per-row Pin/Float lock toggles, Clear-All Custom Only button, and replace both native `<select>` controls with searchable autocomplete.
- **Files:** Edit `src/components/recipe/RecipeEnhancementModalUI.js`.
- **Key Mechanics:**
  - Fix `buildLiveEnhancedRecipe` (`:154-167`) to read `solvedEnh?.macros?.cal`, `prot`, `carbs`, `fat` directly (handling `solvedEnh === null` cleanly with zeroed totals rather than `calculateBatchMacros` or `620/42`).
  - Render `.enh-route-tab` buttons (*Swap Only*, *Lean & Boost*, *Goal-Seek*) + **Clear All (Custom Only)** button + live **Original vs. Enhanced** A/B delta header.
  - Replace `.enh-swap-select` (`:319`) and `#enh-custom-source-ing` (`:498`) native `<select>` elements with lightweight dedicated searchable autocomplete inputs scoped to each row's `swapCandidates` and the recipe's own `origIngredients` (keeping `createTaxonomySearchInput` for the target Pantry picker `#enh-custom-search-product`).
  - Add 1-tap `🔒 Pinned` / `🔓 Float` toggle pills on each ingredient row in the *Goal-Seek* tab that re-run `runPinAndFloatGoalSeek` live.
  - On `btnApply`, save custom swaps to `preferences.swapPreferences` with `{ preferredIngredientId, preferredSubtypeId, preferredName, updatedAt }` (no `preferredProductId`) via `savePreferences`.

### U3 — Suppress Parser Alias Learning on Enhanced Variants (`src/components/recipe/RecipeWizardStep2Handlers.js`, `src/components/recipe/RecipeWizardStep3Handlers.js`)
- **Goal:** Prevent intentional enhanced swaps from triggering alias prompts or auto-learning polluted parser aliases.
- **Files:** Edit `src/components/recipe/RecipeWizardStep2Handlers.js` and `src/components/recipe/RecipeWizardStep3Handlers.js`.
- **Key Mechanics:**
  - In `RecipeWizardStep2Handlers.js`: guard inline `learnIngredientAlias(...)` at `:588` with `wizardState.activeVariant !== 'enhanced'`, and in `btnNext2.onclick` (`:650`) bypass `promptRecipeWizardAliases` when `wizardState.activeVariant === 'enhanced'`.
  - In `RecipeWizardStep3Handlers.js` (`onSaveRecipe`, `:525-536`): restrict auto-alias learning (`resolvedForLearning`) strictly to `recipeToSave.ingredients` (never `recipeToSave.enhanced?.ingredients`).

### U4 — Shared Math Provenance Receipt Modal & 1-Tap Coverage Repair (`src/components/recipe/MathProvenanceModal.js`, `src/services/ActionBridge.js`, 5 meal surfaces)
- **Goal:** Build one compact, reusable provenance modal showing exact solver product picks, conversions, Fit Score band, and inline 1-tap repair for unmapped ingredients or missing product `itemWeight`.
- **Files:** Create `src/components/recipe/MathProvenanceModal.js`; edit `src/services/ActionBridge.js`, `src/components/componentRegistry.js`, `src/components/vault/VaultRecipeCardRenderService.js`, `src/components/recipe/RecipeDetailModalUI.js`, `src/components/recipe/RecipeEnhancementModalUI.js`, `src/components/planner/PlannerMealSlot.js`, and `src/views/TodayView.js`.
- **Key Mechanics:**
  - `openMathProvenanceModal({ recipeId, variant, mealType, activeProfile, dayKey, instanceId, productOverrides })`: runs `solveOptimalRecipeProducts` + `calculateMealFitScore`, displays summary band (`Optimal` / `Grace` / `Deficit` / `Surplus`), per-ingredient table (binding → chosen Pantry product → converted `g`/`ml` → kcal/P), and highlights any unmapped ingredient or missing `itemWeight` with a 1-tap inline repair control (using local listeners, zero inline `onclick=`).
  - After 1-tap repair, persist via `saveRecipe` / `ProductRepository.saveProduct`, update Store (`updateRecipeInStore` / `setProducts`), call `invalidateSolverCache()`, re-render the provenance modal, and refresh the active view.
  - Attach `data-action="open-math-provenance"` explicitly on the 5 target meal surfaces (never inside `FitScoreBadge.js` so `PlannerSwapModal` candidate rows are unaffected) and route `normalizedAction === 'open-math-provenance'` in `ActionBridge.js` so `test_dead_controls.js` stays green.

### U5 — Standalone Verification Suite (`scripts/test_enhancement_studio_and_provenance.js`)
- **Goal:** Verify solver-native enhancement, zero synthetic fallbacks, abstract learned swaps, Pin & Float Goal-Seek bounds, enhanced alias suppression, and Math Provenance trace/coverage detection under Node.
- **Files:** Create `scripts/test_enhancement_studio_and_provenance.js`.

---

## Verification Contract

- `node scripts/test_enhancement_studio_and_provenance.js` passes all assertions.
- All existing standalone Node tests (`scripts/test_*.js` excluding the 3 known pre-existing ones + `test_vault_fit_score.js`, plus `test_dead_controls.js` and `test_pwa_build.js`) pass with 0 regressions.
- `find src -name "*.js" -exec node --check {} +` passes with 0 syntax errors.
- `npm run build` succeeds (then delete `dist/`).
- Independent code review checks zero native `<select>` controls added, zero synthetic fallbacks remaining, zero `preferredProductId` written to `swapPreferences`, and clean `ActionBridge` routing.

---

## Definition of Done

1. All 5 implementation units (U1–U5) implemented on `dev/enhancement-studio-and-provenance` branched from latest `origin/development`.
2. Verification Contract green.
3. Independent code review findings resolved and re-verified.
4. Branch synced with `origin/development`, pushed, and PR opened targeting `development`.
