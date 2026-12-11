---
artifact_contract: ce-unified-plan/v1
product_contract_source: ce-brainstorm
execution: code
date: 2026-12-11
topic: guardrailed-planner-and-cook-mode
status: ready-for-work
---

# Plan: Guardrailed Weekly Planner & Context-Aware Cook Mode (Track C)

## Goal Capsule

- **Objective:** Make generated weekly meal plans feel varied and daily-balanced without sacrificing realistic meal-time portion sizes, and make opening a meal from Today reflect the true cooking batch (2-portion single cook vs. Meal Prep batch) with stove-side Cook Mode ergonomics.
- **Means:** Upgrade `generateMealPlan` with a per-meal guardrail brake, whole-day `(BF + LU + DI)` tie-breaker scoring, soft consecutive-day primary-protein rotation, true batch-portion accounting in `mealPrepGroups`, and a Step 2 **"⚖️ Rebalance Unlocked Slots"** action; enhance Recipe Detail when opened from Today with a **Meal Prep Batch Banner** vs. 2-portion single-cook display, a **🍳 Cook Mode** toggle (Screen Wake Lock + tappable step checkoffs), and an inline **"Used something else?"** searchable Pantry swap that updates Today's slot macros without mutating the Vault template.
- **Product Authority:** Scoped strictly to Track C (Guardrailed Weekly Planner & Context-Aware Cook Mode) from `docs/ideation/2026-12-11-meal-planner-enhancement-and-multi-format-parsing-ideation.html`. Tracks A (PR #99) and B (PR #100) are separate open PRs and not active scope.
- **Open Blockers:** None.

---

## Product Contract

### Summary

Weekly plan generation upgrades from flat round-robin slot filling to a guardrailed scheduler: every meal still obeys its individual meal-time Fit Score floor and calorie/protein range (the **per-meal brake**), while candidates within that balanced pool are chosen using whole-day `(Breakfast + Lunch + Dinner)` macro proximity as a tie-breaker and a **soft consecutive-day primary-protein cooldown** (relaxing cleanly if the filtered pool is small). Every slot stays individually selectable, lockable, and swappable, and Planner Step 2 adds a 1-tap **"⚖️ Rebalance Unlocked Slots"** button. On Today, tapping **View** on a meal opens Recipe Detail scaled cleanly to **2 portions** for a single shared meal (even if the Vault recipe yields 6), or scaled to the true planned batch size with a clear **Meal Prep Batch Banner** (e.g., *"Meal Prep Batch: cooking 4 portions — covers Day 1 Dinner + Day 2 Dinner"*) whenever tonight is part of a multi-day meal-prep run. Inside Recipe Detail, a **🍳 Cook Mode** toggle activates Screen Wake Lock (where supported) and tappable step checkoffs, and an inline **"Used something else?"** searchable Pantry swap logs one-off stove-side substitutions onto the active plan slot (`plan.substitutions`) so Today's calorie/protein bars update immediately without editing the Vault recipe.

### Problem Frame

`generateMealPlan` currently assigns breakfast, lunch, and dinner via independent `pool[poolIdx % pool.length]` round-robin with no daily macro awareness and no protein-keyword rotation (leaving `detectPrimaryProteinKeyword` unused outside legacy `generateWeeklyPlan`), and hardcodes `mealPrepGroups` servings to `assignedDays.length * 2` even when only one person eats a slot. On Today, opening a planned meal gives no visual distinction between a normal 2-portion dinner and a multi-day meal-prep cook, no Cook Mode wake-lock/step checkoffs, and no stove-side swap without mutating the Vault recipe.

### Requirements

- **R1 — Per-Meal Brake + Whole-Day Tie-Breaker + Soft Protein Rotation:** In `generateMealPlan`, keep every meal candidate inside the user's configured Fit Score range (`fitScoreMin`–`fitScoreMax`) and meal-time calorie/protein sanity band (never pairing extreme unbalanced meals). When picking the next recipe run for a day span, score eligible candidates by: (a) soft primary-protein cooldown against the immediately preceding cooking run (strongly penalizing back-to-back identical protein keywords, relaxing cleanly if no distinct protein exists in the pool), and (b) whole-day `(BF + LU + DI)` calorie + protein target proximity across the span's days.
- **R2 — Accurate `mealPrepGroups` Serving Accounting & Step 2 "Rebalance Unlocked Slots":** Compute `mealPrepGroups[].servings` from the actual planned eater-slots assigned to that cooking run (e.g., `1` per unanchored person-slot per day rather than hardcoded `assignedDays.length * 2`), preserving `instanceId`, `days`, `mealType`, and `recipeId`. Add a **"⚖️ Rebalance Unlocked Slots"** button in Planner Step 2 (`PlannerRenderService.js`) that re-runs guardrailed selection over all non-pinned/non-skipped slots while preserving pinned/swapped anchors.
- **R3 — Context-Aware 2-Portion Single Cook vs. Meal Prep Batch Banner:** When opening a recipe from Today (`TodayRenderService.js` → `RecipeDetailModalService.js`), detect whether the slot belongs to a multi-day `mealPrepGroups` entry:
  - **Single meal (not meal-prepped):** Scale cleanly to `2` portions (shared) or `1` portion (single person), even when the Vault recipe is written for 6 portions, with no batch banner.
  - **Meal-prep batch (`days.length > 1`):** Scale to the batch's true planned portions (e.g., `4` portions for 2 shared days) and display a prominent **Meal Prep Batch Banner** in `servingModeBannerHtml` naming the batch size and covered days/meals (with a 1-tap toggle to view single-meal 2-portion quantities instead if desired).
- **R4 — Built-In Cook Mode (Screen Wake Lock + Tappable Step Checkoffs):** Add a **🍳 Cook Mode** toggle button inside Recipe Detail (`RecipeDetailModalUI.js` / `RecipeDetailModalService.js`). When active, request `navigator.wakeLock?.request('screen')` (gracefully degrading when unsupported, releasing cleanly on toggle-off or modal close) and make each method step card tappable to toggle a checked/completed state during the cooking session.
- **R5 — Inline "Used Something Else?" Stove-Side Fridge Swap:** When viewing a planned meal (`instanceId` / `dayKey` present) in Recipe Detail, provide a compact **"Used something else?"** swap button on ingredient rows that opens a searchable Pantry product picker (no native `<select>`), writes the override strictly to `plan.substitutions[eventId:lineKey]` via `saveCurrentPlan`, invalidates solver cache, and immediately refreshes Recipe Detail and Today's daily macro bars without mutating the canonical Vault recipe.

### Scope Boundaries (Out of Scope)

- Separate standalone full-screen Cook Mode modal (built into Recipe Detail modal per user choice).
- Automatic leftover creation across different meal types (e.g., Dinner → next-day Lunch auto-routing) beyond existing cadence-based `mealPrepGroups`.
- Tracks A (PR #99) and B (PR #100).

### Key Decisions

- **Soft protein cooldown over hard rule** — avoids back-to-back chicken/beef/tofu runs while never forcing low-Fit-Score meals when a filtered pool is small.
- **Per-meal brake + whole-day tie-breaker** — keeps every meal realistic for its meal-time target while gently pairing lighter lunches with heartier dinners.
- **Cook Mode inside Recipe Detail** — one familiar screen from Today with wake-lock, step checkoffs, batch banner, and stove-side fridge swaps.

### Success Criteria

- `generateMealPlan` avoids back-to-back identical primary proteins when distinct candidates exist in the pool, improves whole-day macro balance over naive round-robin without violating individual meal Fit Score bounds, and calculates exact `mealPrepGroups` servings (including split single-person days).
- Clicking **"⚖️ Rebalance Unlocked Slots"** in Step 2 preserves locked/pinned slots while rebalancing unlocked ones.
- Opening a 6-serving recipe from Today for a single dinner scales to `2` portions; opening a 2-day meal-prep dinner shows the **Meal Prep Batch Banner** and scales to `4` portions.
- Toggling **🍳 Cook Mode** toggles step checkoffs and safely calls/releases `navigator.wakeLock` when available; logging a **"Used something else?"** swap updates `plan.substitutions` and Today's macros without altering `state.recipes`.

---

## Planning Contract

- **Branch & Workflow:** Create `dev/guardrailed-planner-and-cook-mode` from latest `origin/development`. Target PR to `development` only (never `main`, never bump `package.json`).
- **Architecture Constraints:** Pure browser ES modules (no bundler), zero inline `onclick=` (use `data-action` routed in `ActionBridge.js` / `RecipeActionBridge.js` or local event listeners so `test_dead_controls.js` stays green), searchable autocomplete over `<select>`, `node --check` clean on every module in `src/`.

---

## Implementation Units

### U1 — Guardrailed Whole-Day Tie-Breaker, Soft Protein Rotation & Exact Batch Servings (`src/services/MealPlanGeneratorService.js`, `src/models/MealPlannerModel.js`)
- **Goal:** Replace naive `pool[poolIdx % pool.length]` round-robin with guardrailed candidate scoring (soft consecutive-day protein cooldown + whole-day macro tie-breaker), compute exact `mealPrepGroups[].servings`, preserve `mealPrepGroups[].instanceId` through `stripPlanPayload`, and export `rebalanceUnlockedPlanSlots(plan, options)`.
- **Files:** Edit `src/services/MealPlanGeneratorService.js` and `src/models/MealPlannerModel.js`.
- **Key Mechanics:**
  - In `MealPlannerModel.js` (`cleanPrepGroups`): preserve `...(g.instanceId ? { instanceId: String(g.instanceId) } : {})` so `stripPlanPayload` never drops batch `instanceId`.
  - Precompute per-recipe `cal`, `prot`, and `proteinKw = detectPrimaryProteinKeyword(r)` once per pool.
  - Inside `fillMealType(mealType, pool, repeatCount)`:
    - Track `prevProteinKw` from the immediately preceding assigned run (or anchored slot on `d - 1`).
    - Score every candidate in `pool` (all already passed the per-meal Fit Score brake via `getFilteredRecipes`):
      - Soft cooldown penalty (`+25` cost) if `cand.proteinKw && cand.proteinKw === prevProteinKw` (skipped if all candidates share the same keyword).
      - Variety penalty (`+15 * usedCount`) so distinct recipes rotate before repeating.
      - Whole-day macro tie-breaker: compute current assigned daily `(cal, prot)` across the span's days + candidate's `(cal, prot)` vs. household daily target (`resolveHouseholdProfileTargets`), adding normalized distance to score.
    - Pick lowest-cost candidate, assign across `span` unanchored days, and count actual assigned person-slots (`actualServings += (!curEAnchored ? 1 : 0) + (!curCAnchored ? 1 : 0)`) for `mealPrepGroups[].servings` (also storing `instanceId` on the prep group).
  - Export `rebalanceUnlockedPlanSlots(currentPlan, options)`: builds a temporary anchor `skeletonGrid` from all pinned/swapped/skipped slots, re-runs `generateMealPlan`, and carries forward `eatenMeals`, `shoppingAtHome`, `substitutions`, and the original Step 1 `skeletonGrid` from `currentPlan`.

### U2 — Step 2 "Rebalance Unlocked Slots" Control & Swap-Pinning (`src/views/PlannerRenderService.js`, `src/views/PlannerView.js`, `src/services/ActionBridge.js`, `src/components/planner/PlannerMealSlot.js`, `src/components/planner/PlannerSwapModalUI.js`)
- **Goal:** Expose the 1-tap **"⚖️ Rebalance Unlocked"** action in Planner Step 2 header, mark inline-swapped slots as `pinned: true, isPinned: true` (keeping `makePlanSlot` default `pinned: false`), and route cleanly through `ActionBridge.js`.
- **Files:** Edit `src/views/PlannerRenderService.js`, `src/views/PlannerView.js`, `src/services/ActionBridge.js`, `src/components/planner/PlannerMealSlot.js`, and `src/components/planner/PlannerSwapModalUI.js`.
- **Key Mechanics:**
  - In `PlannerMealSlot.js` (`selectAndSwapRecipe`) and `PlannerSwapModalUI.js` (`swapSlot`), mark user-swapped slots with `pinned: true, isPinned: true` so Rebalance respects manual swaps.
  - Add `<button type="button" class="btn ghost sm" data-action="rebalance-unlocked-plan">⚖️ Rebalance Unlocked</button>` in `renderWizardStep2` (`PlannerRenderService.js`).
  - Route `normalizedAction === 'rebalance-unlocked-plan'` in `ActionBridge.js` to `PlannerView.rebalanceCurrentDraftPlan()`, which calls `rebalanceUnlockedPlanSlots`, updates `currentPlan` via `setCurrentPlan` + `saveCurrentPlan`, and re-renders Planner Step 2 with a confirmation toast.

### U3 — Context-Aware Batch Banner, Cook Mode & Stove-Side Fridge Swap (`src/views/TodayRenderService.js`, `src/services/RecipeDetailModalService.js`, `src/components/recipe/RecipeDetailModalUI.js`, `src/services/RecipeActionBridge.js`)
- **Goal:** Detect meal-prep batches vs. 2-portion single meals from Today, add Cook Mode (wake-lock + step checkoffs), and add inline **"Used something else?"** stove-side Pantry swap.
- **Files:** Edit `src/views/TodayRenderService.js`, `src/services/RecipeDetailModalService.js`, `src/components/recipe/RecipeDetailModalUI.js`, `src/services/RecipeActionBridge.js`.
- **Key Mechanics:**
  - Normalize `dayKey` (`'1'`, `'d1'`, or `YYYY-MM-DD` via `plan.dayDates`) to numeric `dayNum` (`1..N`) when matching `mealPrepGroups[].days` in both `TodayRenderService.js` (keeping its 5-arg signature and reading `currentPlan` via `getState()`) and `RecipeDetailModalService.js`.
  - In `TodayRenderService.js`: look up matching `mealPrepGroups` entry for `(slotInfo.instanceId || recipe.id, slot.type, dayNum)` and pass `data-target-serves` (`prepGroup.servings` if batch cook, else `2` for shared / `1` for single person) on the Today `View` button.
  - In `RecipeDetailModalService.js`:
    - Resolve active `prepGroup` from `currentPlan.mealPrepGroups` using `instanceId` or `(recipe.id, mealType, dayNum)`.
    - When `prepGroup` exists (`days.length > 1`), build `servingModeBannerHtml` showing *"🍲 Meal Prep Batch: cooking X portions (covers Day A + Day B)"* with a 1-tap toggle button (`data-action="toggle-batch-vs-single-serves"`) between batch portions and single-meal portions (`2`). When not meal-prepped, scale cleanly to `2` (or `1`) with no batch banner.
    - Add `cookModeActive` and `checkedSteps: new Set()` to `previewState` (reset on `openRecipePreview`, release wake-lock on `closeRecipePreview` and toggle-off).
    - Add `toggleCookMode()` (requests/releases `navigator.wakeLock?.request('screen')` safely inside `try/catch`) and `toggleCookStep(stepIdx)` (toggles checkoff state on `.recipe-method-step-card`).
    - When viewing a planned meal (`instanceId` / `dayKey`), add an inline **"Used something else?"** button (`data-action="open-cook-fridge-swap"`) on ingredient rows that opens a compact searchable Pantry product picker (binding picker select/clear/close via local event listeners, zero inline `onclick=`), saves `plan.substitutions[`${eventId}:${lineKey}`] = { productId, productName, timestamp: Date.now() }` via `saveCurrentPlan`, updates Store, re-renders Recipe Detail AND calls `window.renderToday?.()` without mutating `state.recipes`.
  - Route `toggle-cook-mode`, `toggle-cook-step`, `toggle-batch-vs-single-serves`, and `open-cook-fridge-swap` cleanly in `RecipeActionBridge.js` (zero inline `onclick=`).

### U4 — Standalone Verification Suite (`scripts/test_guardrailed_planner_and_cook_mode.js`)
- **Goal:** Verify soft protein rotation, whole-day tie-breaker balancing within per-meal Fit Score bounds, exact `mealPrepGroups` servings (shared vs. split/anchored days), `rebalanceUnlockedPlanSlots` preserving pinned slots, batch banner vs. 2-portion scaling, and stove-side fridge swap isolation (updating `plan.substitutions` without mutating `state.recipes`).
- **Files:** Create `scripts/test_guardrailed_planner_and_cook_mode.js`.

---

## Verification Contract

- `node scripts/test_guardrailed_planner_and_cook_mode.js` passes all assertions.
- All existing standalone Node tests (including `test_plan_generator.js`, `test_today_view.js`, `test_dead_controls.js`, `test_pwa_build.js`) pass with 0 regressions.
- `find src -name "*.js" -exec node --check {} +` passes with 0 syntax errors.
- `npm run build` succeeds (then delete `dist/`).
- Independent code review verifies zero inline `onclick=`, zero native `<select>`, safe `navigator.wakeLock` release on modal close, and clean `plan.substitutions` scoping.

---

## Definition of Done

1. All 4 implementation units (U1–U4) implemented on `dev/guardrailed-planner-and-cook-mode` branched from latest `origin/development`.
2. Verification Contract green.
3. Independent code review findings resolved and re-verified.
4. Branch synced with `origin/development`, pushed, and PR opened targeting `development`.
