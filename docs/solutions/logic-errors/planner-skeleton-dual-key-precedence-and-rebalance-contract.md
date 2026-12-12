---
title: Planner skeletonGrid dual-key precedence and rebalanceUnlockedPlanSlots contract
date: 2026-12-11
category: logic-errors
module: meal-plan-generator-and-rebalance
problem_type: logic_error
component: service_layer
symptoms:
  - "Rebalancing unlocked slots in Step 2 silently reverted user-swapped meals back to their Step 1 pinned recipe"
  - "Writing per-person keys (`dinnerE`, `dinnerC`) into a synthetic `skeletonGrid` was silently ignored by `generateMealPlan`"
  - "Multi-day `mealPrepGroups` lost their `instanceId` after `stripPlanPayload`, breaking batch-banner lookup in Recipe Detail"
root_cause: logic_error
resolution_type: code_fix
severity: high
related_components:
  - data_model
  - frontend
tags:
  - skeleton-grid
  - meal-plan-generator
  - rebalance
  - strip-plan-payload
  - meal-prep-groups
  - dual-key-precedence
---

# Planner `skeletonGrid` Dual-Key Precedence and Rebalance Contract

## Problem

`MealPlanGeneratorService.generateMealPlan` accepts `skeletonGrid` in two different key shapes and gives flat string keys precedence over nested day/meal keys. When `rebalanceUnlockedPlanSlots` cloned `currentPlan.skeletonGrid` and wrote Step 2 slot locks into nested keys (or per-person `dinnerE`/`dinnerC` keys), `generateMealPlan` silently ignored the Step 2 locks or let stale Step 1 flat keys override them.

## Symptoms

- Swapping a Step 1 pinned meal in Step 2 and clicking **Rebalance Unlocked** reverted the slot back to the old Step 1 recipe.
- Passing `skeletonGrid[d].dinnerE` / `skeletonGrid[d].dinnerC` into `generateMealPlan` produced no anchor at all — both slots were overwritten as unlocked.
- Passing `fitScoreMin` / `fitScoreMax` from `PlannerView.rebalanceCurrentDraftPlan` silently fell back to the default `minFitScore: 0` because `generateMealPlan` reads `options.minFitScore` / `options.maxFitScore`.
- `mealPrepGroups[].instanceId` disappeared after `stripPlanPayload`, preventing `findActivePrepGroup` from matching batches by `instanceId`.

## What Didn't Work

1. **Writing per-person slot keys (`${mt}E`, `${mt}C`) into `tempSkeleton[d]`**: `generateMealPlan` (`src/services/MealPlanGeneratorService.js:378-402`) iterates `['breakfast', 'lunch', 'dinner']` and reads `skeletonGrid[`${d}_${mealType}`] || skeletonGrid[d]?.[mealType]`. Per-person keys directly under `tempSkeleton[d]` are never read.
2. **Cloning `currentPlan.skeletonGrid` as the base of `tempSkeleton`**: `PlannerSkeletonGridUI.js:69,80,125` stores Step 1 anchors under flat keys (`slotKey = "${dayIndex}_${mealType}"`). Because `generateMealPlan` checks the flat key first (`src/services/MealPlanGeneratorService.js:379`), any stale Step 1 flat key shadowed the updated Step 2 lock written under `tempSkeleton[d][mt]`.

## Solution

1. **Build `tempSkeleton` from `{}` using canonical nested `tempSkeleton[d][mt]` entries** in `rebalanceUnlockedPlanSlots` (`src/services/MealPlanGeneratorService.js:615-667`):
   - Start with `const tempSkeleton = {};` so no stale Step 1 flat keys (`"${d}_${mealType}"`) can shadow Step 2 swaps.
   - Translate locked `currentPlan.slots[d][`${mt}E`]` and `currentPlan.slots[d][`${mt}C`]` into either a shared entry (`{ recipeId, variant, isPinned: true }` or `{ isSkipped: true, status: 'skipped' }`) or a split entry (`{ isSplit: true, elliott: ..., chloe: ... }`).
   - Restore the original `currentPlan.skeletonGrid`, `eatenMeals`, `shoppingAtHome`, and `substitutions` on the returned plan object so Step 1's layout grid and user ticks survive intact.
2. **Forward canonical Fit Score option names** (`minFitScore`, `maxFitScore`) from `rebalanceCurrentDraftPlan` (`src/views/PlannerView.js:119-124`) to match `generateMealPlan` (`src/services/MealPlanGeneratorService.js:260-269`).
3. **Preserve `instanceId` in `stripPlanPayload`** (`src/models/MealPlannerModel.js:202-210`) inside `cleanPrepGroups` so multi-day batch identity survives Firestore persistence.

Fix opened in PR #101 (`dev/guardrailed-planner-and-cook-mode` → `development`, unmerged as of this writing).

## Why This Works

- `currentPlan.slots` is the live source of truth during Step 2 (per-person `breakfastE`/`breakfastC`, `lunchE`/`lunchC`, `dinnerE`/`dinnerC`), whereas `skeletonGrid` is the Step 1 template keyed by meal type (`"${d}_${mealType}"` flat or `[d][mealType]` nested).
- Starting `tempSkeleton` empty guarantees that `generateMealPlan`'s flat-key-first lookup (`skeletonGrid[`${d}_${mealType}`] || skeletonGrid[d]?.[mealType]`) cannot resurrect an overwritten Step 1 anchor, while keeping `currentPlan.skeletonGrid` untouched on the returned plan preserves Step 1 if the user navigates back.

## Prevention

- **Never write `${mt}E` / `${mt}C` keys into `skeletonGrid`**: always represent split household anchors as `{ isSplit: true, elliott: ..., chloe: ... }` under `skeletonGrid[d][mealType]`.
- **Never seed a synthetic `skeletonGrid` from `currentPlan.skeletonGrid` when translating Step 2 `slots`**: start from `{}` and restore `currentPlan.skeletonGrid` after generation.
- **Check `stripPlanPayload` whenever adding a field to `plans/current` or `mealPrepGroups[]`**: `src/models/MealPlannerModel.js` is a strict allowlist (see also `docs/solutions/database-issues/plan-whole-document-save-erases-unlisted-fields.md` and `docs/solutions/ui-bugs/plan-is-in-currentplan-with-per-person-slots.md`).
- **Regression test**: `scripts/test_guardrailed_planner_and_cook_mode.js` asserts that a Step 1 flat-key anchor (`'2_dinner'`) swapped in Step 2 stays swapped after `rebalanceUnlockedPlanSlots`, and that `mealPrepGroups[].instanceId` survives `stripPlanPayload`.
- **Future owner consolidation**: Unifying `PlannerSkeletonGridUI.js` and `MealPlanGeneratorService.js` onto a single `skeletonGrid` key format (dropping dual flat/nested lookup) would eliminate this precedence hazard permanently.
