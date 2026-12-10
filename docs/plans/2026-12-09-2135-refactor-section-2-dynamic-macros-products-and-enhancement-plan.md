---
artifact_contract: ce-unified-plan/v1
product_contract_source: ce-brainstorm
title: "Section 2: Full Dynamic Macro, Product & Enhancement Purge"
type: refactor
date: 2026-12-09
---

# Section 2: Full Dynamic Macro, Product & Enhancement Purge

## Goal Capsule
- **Objective:** Remove every remaining static macro snapshot, fake placeholder macro, vestigial plan-level product freeze, static product default flag, and non-solver enhancement preview so live dynamic solving (`RecipeProductSolver` + `compareProductsByStrategy`) is the single source of truth across Vault, Planner, Today, Shopping, Data Quality, and Recipe Enhancement.
- **Product Authority:** Elliott (decisions settled in brainstorm dialogue on 2026-12-09).
- **Open Blockers:** None.

---

## Product Contract

### Problem Frame
Every live screen already calculates recipe macros and product picks dynamically via `solveOptimalRecipeProducts`, yet older layers still maintain competing static state:
1. `macroDrift` / `MacroDriftPreviewModal` and `planDesync` / `MealPlanSyncWarningModal` audit and overwrite stale stored `recipe.macros` and plan-slot macros against non-solver defaults.
2. Seven creation/import paths stamp synthetic `450 kcal / 28g P` dummy macros onto recipes with unmapped ingredients, hiding missing-mapping problems.
3. Seven planner/swap modules still write hundreds of unread `plan.productSelections` keys onto `plans/current`, while `isAutoDefault` / `defaultProductId` sweeps rewrite Firestore on strategy changes.
4. Recipe Enhancement previews macros via single-default `calculateBatchMacros` (disagreeing with its own Fit Score badge) and saves custom swaps as `productId`, which `saveRecipe()` immediately strips.

### Key Decisions
- **D1 (`session-settled: user-choice`):** Pantry baselines and recipe macros are **purely dynamic**. Remove manual `"Default"` pinning (`make-auto-default`) from Product Bank cards and remove both Settings `"Recalibrate Pantry Defaults"` and `"Recalibrate Recipe Macros"` buttons. Changing the auto-default strategy updates baselines live via `compareProductsByStrategy` with zero Firestore rewrites.
- **D2 (`session-settled: user-choice`):** Users must be able to custom-make their own enhanced version of a recipe, and custom swaps in the Recipe Enhancement modal must bind to a **Category, Root Item, or Sub-type** (never a hardcoded `productId`), so `RecipeProductSolver` dynamically picks the best product for that taxonomy bucket.
- **D3 (`session-settled: user-choice`):** Recipes with unmapped/unsolvable ingredients must never receive synthetic `450 kcal / 28g P` macros. Until mapped, they display `"— kcal · Needs mapping"` on Vault/Planner cards and are excluded from auto-generated meal plans.

### Requirements
- **R1 — Retire static macro drift & plan desync wizards:** Remove `macroDrift`, `MacroDriftPreviewModal`, `planDesync`, and `MealPlanSyncWarningModal` from `DataQualityScanner`, Data Quality UI, and action routing.
- **R2 — Remove synthetic `450 kcal / 28g P` dummy macros:** Replace all synthetic fallback macro assignments (`RecipeWizardState`, `RecipeParserService`, `RecipeImporter`, `RecipeWizardStep1Handlers`, `RecipeWizardModal`, `RecipeWizardStep3Handlers`, `planSlice`) with `null` / unsolved state. Render `"— kcal · Needs mapping"` on cards when macros cannot be solved, and exclude unmapped recipes from `generateMealPlan` candidate pools.
- **R3 — Delete vestigial `plan.productSelections` freezing:** Remove `freezeProductSelectionsForPlan`, `lockProductSelectionsForSlots`, and all writes to `plan.productSelections` across planner, generator, and swap flows. Keep `plan.substitutions` strictly for explicit user manual swaps.
- **R4 — Dynamicize product baselines & retire static `isAutoDefault` / `defaultProductId` sweeps:** Remove `make-auto-default` UI button, `sweepAndRecalibrateIngredientDefaults`, `recalculateAllRecipeMacros`, and both Settings recalibration buttons. Resolve baseline products dynamically via `compareProductsByStrategy(a, b, criterion)` everywhere without persisting `isAutoDefault` / `defaultProductId` flags.
- **R5 — Unify Recipe Enhancement (`recipe.enhanced`) with `RecipeProductSolver`:** Route Recipe Enhancement macro and Fit Score previews through `solveOptimalRecipeProducts` so macros and Fit Score never disagree; stop treating stored `enhanced.macros` / `enhanced.fitScore` as authoritative; and allow custom swaps in `RecipeEnhancementModalUI` to select and persist a Category, Root Item (`ingredientId`), or Sub-type (`subtypeId`) that survives `saveRecipe()`.

### Scope Boundaries (Out of Scope for Section 2)
- Data Quality mapping-wizard consolidation (`UnlinkedSweeperUI` / `RecipeAuditModal` / `ResolveUnlinkedModalUI` / Card #6 fix) — **Section 3**.
- Canonical profile targets, `state.rootItems` removal, hierarchy-derived `prod.category`, and recipe field alias normalization — **Section 3**.
- Dead `index.html` modals, `#view-search`, `openVaultFitDetails`, dead registry components, and `attic/` purge — **Section 4**.

### Acceptance Criteria
- **AC1:** Data Quality no longer shows `macroDrift` or `planDesync` cards, and Settings no longer shows `"Recalibrate Pantry Defaults"` or `"Recalibrate Recipe Macros"` buttons.
- **AC2:** A newly parsed or imported recipe with unmapped ingredients stores no synthetic `450 kcal / 28g P` macros, displays `"— kcal · Needs mapping"` in the Vault, and is skipped by `generateMealPlan`.
- **AC3:** Generating, editing, or swapping meals in a plan writes zero `plan.productSelections` keys to `plans/current`, while manual swaps in `plan.substitutions` continue to persist and render across Today, Planner, and Shopping List.
- **AC4:** Changing the strategy dropdown in Settings updates baseline product selection immediately across Pantry, Vault, and Planner with zero Firestore writes to `products` or `ingredients`.
- **AC5:** In the Recipe Enhancement modal, previewed macros match `solveOptimalRecipeProducts` output, and a custom swap bound to a Category, Root Item, or Sub-type persists through `saveRecipe()` and resolves dynamically on reload.
