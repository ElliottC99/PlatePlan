---
artifact_contract: ce-unified-plan/v1
product_contract_source: ce-brainstorm
title: "Verbose Method Step Combiner, Recipe Needs-Fixing Flag & Weight/Volume Product Swaps"
type: feat
date: 2026-12-10
---

# Verbose Method Step Combiner, Recipe Needs-Fixing Flag & Weight/Volume Product Swaps

## Goal Capsule
- **Objective:** Automatically combine overly fragmented recipe method steps (> 10 steps → ~6–8 steps verbatim without losing any text), add a "Needs Fixing / Update" recipe flag with Data Quality + Vault queues and automatic meal-plan exclusion, and convert count-based ingredients to weight/volume (`g` / `ml`) during Shopping List product swaps so swapped products receive accurate weight, packs, price, macros, and Fit Score deltas across the active plan.
- **Product Authority:** Elliott (decisions settled in brainstorm dialogue on 2026-12-10).
- **Open Blockers:** None.

---

## Product Contract

### Problem Frame
1. **Fragmented method steps:** Recipes like *Chimichurri Seitan Fajitas* have > 10 short steps, making cooking view noisy and hard to scan on a phone.
2. **No way to quarantine broken/WIP recipes:** When Elliott spots a recipe that needs editing, there is no one-tap way to flag it, collect it into a fix-it queue, and keep it out of auto-generated meal plans in the meantime.
3. **Count-based swaps lose weight context:** When a recipe calls for `2 qty tomatoes` and Elliott swaps the product in the Shopping List to `Cherry Tomatoes`, `2 qty` is applied directly to cherry tomatoes instead of converting `2 qty` via the original tomato's weight (`200g`) and applying `200g` of cherry tomatoes across the Shopping List and temporary plan-specific recipe views.

### Key Decisions
- **D1 (`session-settled: user-choice`):** Only combine recipes with **> 10 steps** (leaving ≤ 10-step recipes untouched), merging consecutive short steps **verbatim** (zero text dropped) into **~6–8 balanced steps**. Run automatically via a one-time boot migration for existing recipes (both `original` and `enhanced`) and on newly parsed recipes.
- **D2 (`session-settled: user-choice`):** Add a **"Flag for Update"** toggle in both the **Recipe Detail modal** and the **Vault card "More" menu** (with an optional short note). Collect flagged recipes in a **"Needs Fixing"** card in **Data Quality** (`Edit in Wizard` + `Clear Flag`) AND a **"Needs Fixing"** filter pill in the **Recipe Vault**, and automatically exclude flagged recipes from `generateMealPlan` while flagged.
- **D3 (`session-settled: user-choice`):** Apply weight/volume swap conversion specifically in the **Shopping List Swap Product modal** (`ProductSwapModal`) and propagate the converted weight/volume into the active plan's temporary recipe instances (Shopping List, Today, Planner, and planned Recipe Detail views via `plan.substitutions`). Do **not** alter Recipe Enhancement custom swaps.

### Requirements
- **R1 — Verbatim Method Step Combiner (> 10 steps → ~6–8 steps):**
  - Implement a pure `combineVerboseMethodSteps(steps, { triggerThreshold: 10, targetMin: 6, targetMax: 8 })` helper that leaves `steps.length <= 10` untouched and greedily merges consecutive shortest/balanced adjacent steps joined by a single space so 100% of the original text is preserved verbatim in 6–8 steps.
  - Apply it in `RecipeParserService` when parsing new recipes.
  - Add an idempotent one-time startup migration in `MaintenanceService` (run during `CacheMaintenanceService.runDeferredMaintenance`, gated by a flag or naturally idempotent since any > 10-step recipe becomes ≤ 8 steps) that automatically updates existing recipes in Firestore (both `original` and `enhanced` variants) and syncs the store.
- **R2 — Recipe "Needs Fixing" Flag, Queue & Plan Exclusion:**
  - Persist `needsFixing: boolean`, `needsFixingNote: string` (optional), and `needsFixingAt: string` on recipe records (surviving `prepareRecipeForFirestore` and `normalizeRecipeRecord`).
  - Add **"Flag for Update" / "Clear Flag"** toggle actions to the **Recipe Detail modal** header/actions and the **Vault card "More" menu** (prompting optionally for a short note via `DialogHelpers.js` `showPrompt` — never native `prompt()`).
  - Show a subtle amber `🚩 Needs Fixing` badge on flagged Vault recipe cards and add a **`🚩 Needs Fixing (N)`** filter pill in the Recipe Vault toolbar.
  - Add a **"Flagged Recipes (Needs Fixing)"** card in **Data Quality** (`DataQualityTableRenderService.js`) showing each flagged recipe + optional note with **"Edit in Wizard"** (`openRecipeWizard('review', recipeId)`) and **"Clear Flag"** buttons.
  - Exclude recipes with `needsFixing === true` from `generateMealPlan` candidate pools (both meal-type pools and fallback pool).
- **R3 — Weight/Volume Conversion on Shopping List Product Swaps:**
  - Add a shared conversion helper `resolveSwapConvertedQuantity({ qty, unit, ingredientName, originalProduct, targetProduct })`:
    - When a recipe line uses a discrete/count unit (`qty`, `whole`, `unit`, `item`, `piece`, `clove`, `slice`, `tin`, `can`, `pack`, etc.) — i.e., not already `g`/`kg`/`ml`/`l` — compute the weight in `g` (or volume in `ml` for liquid products) using the **original** baseline product's `itemWeight` (falling back to `UnitConversionService.toGrams` / `inferIngredientWeightByName`, e.g. `2 qty tomatoes` × `100g` = `200g`).
    - Return `{ convertedQty, convertedUnit }` (e.g. `{ convertedQty: 200, convertedUnit: 'g' }`) when swapping to a different product.
  - Use this converted weight/volume in `ProductSwapModal`:
    - For the Fit Score delta preview, macro comparison, and price/pack estimate inside the modal.
    - Persisted on the `plan.substitutions[key]` payload (`swappedQty`, `swappedUnit` — whitelisted in `MealPlannerModel.sanitizeSubstitutions`!).
  - Propagate `swappedQty` / `swappedUnit` (or compute from baseline product) across all active-plan consumers: `ShoppingCalculationService`, `RecipeProductSolver` / `fitScoreCalculator` (when solving with `productOverrides`), `TodayView`, and `RecipeDetailModalService` (when inspecting a planned meal instance).

### Acceptance Criteria
- **AC1:** `combineVerboseMethodSteps` leaves a 10-step recipe untouched, combines a 16-step recipe (like *Chimichurri Seitan Fajitas*) into 6–8 steps with 100% of words preserved in exact order, and the boot migration automatically updates > 10-step recipes in Firestore & store.
- **AC2:** Flagging a recipe via Recipe Detail or Vault card "More" menu saves `needsFixing: true` (and optional note), displays it under the Vault **"Needs Fixing"** filter and Data Quality **"Flagged Recipes"** card, and excludes it from `generateMealPlan`; clearing the flag restores it to plan generation.
- **AC3:** Swapping `2 qty tomatoes` (original `itemWeight: 100g` or inferred `100g`) to `Cherry Tomatoes` (250g pack, `15g` each or sold in `g`) in `ProductSwapModal` converts the swap to `200g` cherry tomatoes — reflected accurately in the Swap Modal Fit Score delta, `plan.substitutions` (surviving `stripPlanPayload`), Shopping List breakdown/pack count/price, and planned meal nutrition.
