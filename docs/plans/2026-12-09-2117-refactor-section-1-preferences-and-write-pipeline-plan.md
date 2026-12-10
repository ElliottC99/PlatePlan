---
title: "Section 1: Preferences Unification & Sanitized Collection Write Pipeline"
date: 2026-12-09
type: refactor
artifact_contract: ce-unified-plan/v1
product_contract_source: ce-brainstorm
execution: code
---

# Section 1: Preferences Unification & Sanitized Collection Write Pipeline

## Goal Capsule

- **Objective:** Consolidate PlatePlan's fragmented preference state (`preferences`, `userPrefs`, `prefs`, `settings`) into one canonical `state.preferences` persisted solely on `households/{id}/settings/preferences` (fixing silent data loss on favourites, dietary flags, exclusions, and planner cadence/Fit Score bounds), and route every `recipes` and `ingredients` Firestore write through a single sanitized gateway per collection.
- **Product authority:** Section 1 of 4 from the 2026-12-08 dynamic simplification ideation roadmap (covering Idea 2 + Idea 8).
- **Open blockers:** None.

---

## Product Contract

### Summary

Today, PlatePlan stores preferences across four overlapping state bags (`state.preferences`, `state.userPrefs`, `state.prefs`, `state.settings`), writes two asymmetric Firestore copies (`settings/preferences` and the household root document), and runs a restrictive whitelist that silently strips `favouriteVariantIds`, `exclusions`, and dietary flags on save while never persisting `state.prefs` (`minFitScore`, `maxFitScore`, `mealRepeatCadence`). Separately, batch write paths for `recipes` and `ingredients` bypass sanitization and store updates. This section establishes one canonical preference model and one sanitized write pipeline per collection before subsequent dynamic-purge and cleanup sections build on top.

### Problem Frame

- Changing Planner `minFitScore`, `maxFitScore`, or `mealRepeatCadence` writes to `state.prefs`, which is never saved to IndexedDB or Firestore and resets on every reload.
- Toggling a recipe favourite (`favouriteVariantIds`) or saving dietary flags/exclusions in Settings calls `savePreferencesWithAutoPrune`, whose `whitelistPreferences` strips those keys from Firestore and overwrites in-memory state.
- Every preference save writes two different document shapes (`prefRef` flat, `rootRef.preferences` nested), while realtime listeners only watch `prefRef`.
- Several `recipes` and `ingredients` batch write paths skip `sanitizeForFirestore`, `cleanLegacyMacros`, `stripProductIdsFromIngredients`, or `enforceCategorySSOT`, and some callers mutate `state.recipes` directly without updating the store cache.

### Requirements

- R1. **Canonical preference state**: Treat `state.preferences` as the single source of truth for household preferences in memory and IndexedDB cache (keeping backwards-compatible read aliases only where needed during transition, with `state.prefs` eliminated so Planner controls read and write `state.preferences.mealPlanSettings`).
- R2. **Complete, non-destructive preference persistence**: Preserve and sync all household preferences via `households/{id}/settings/preferences` — including `profiles`, `nutritionTargets`, `fitScoreParams`, `mealPlanSettings` (`minFitScore`, `maxFitScore`, `mealRepeatCadence`), `favouriteVariantIds`, `exclusions`, `diet`, `glutenFree`, `dairyFree`, `nutFree`, `reviewedRecipeMetadata`, `dismissedQualityAdvisories`, `swapPreferences`, `autoDefaultStrategy`, `autoDefaultCriterion`, `productPriority`, `autoMappingStrategy`, `gridTemplates`, and `fallbackProducts`.
- R3. **Device-local theme**: Keep dark/light `theme` stored per-device in `localStorage` so Elliott and Chloe can use different themes on their own phones without overwriting each other via Firestore.
- R4. **Single Firestore preference document**: Persist preferences solely to `households/{id}/settings/preferences` (stop dual-writing preferences to the root household document `households/{id}`), while still reading legacy root-doc fields as a one-way fallback during cold boot hydration if `settings/preferences` lacks them.
- R5. **Single sanitized `recipes` write gateway**: Route every `recipes` Firestore write (single-doc and batch, including `saveRecipe`, `batchUpdateRecipesInDb`, `batchRecalibrateRecipesInDb`, `recalibrateRecipeMacrosAndDismissAdvisoriesInDb`, and `addRecipeToBatch`) through one shared `prepareRecipeForFirestore` sanitizer (`cleanLegacyMacros` + `stripProductIdsFromIngredients` + `sanitizeForFirestore`), and ensure UI callers update in-memory state via Store actions (`updateRecipeInStore` / `setRecipes`) rather than raw array mutation.
- R6. **Single sanitized `ingredients` write gateway**: Route every `ingredients` Firestore write (including `saveRootItem` and guided-delete/reorganisation batch writes in `PantryTaxonomyService.js`) through one shared `prepareIngredientForFirestore` sanitizer (`enforceCategorySSOT` + `sanitizeForFirestore`).

### Key Decisions

- Sync Planner defaults (`minFitScore`, `maxFitScore`, `mealRepeatCadence`), `favouriteVariantIds`, `exclusions`, and dietary flags across both phones via Firestore `settings/preferences`, while keeping `theme` device-local in `localStorage` (`session-settled: user-selected`). Governs R1, R2, R3.
- Stop dual-writing preferences to the household root document; keep `settings/preferences` as the sole Firestore preference document with one-way cold-boot fallback (`session-settled: architectural`). Governs R4.
- Fix Section 1 (Preferences & Write Foundation) before Section 2 (Dynamic Macro & Product Purge), Section 3 (Data Quality Consolidation & Schema), and Section 4 (Dead Code & Attic Cleanup) (`session-settled: user-selected`).

### Scope Boundaries

- Does not retire `macroDrift`, `planDesync`, `plan.productSelections`, or `isAutoDefault` yet (those belong to Section 2).
- Does not consolidate Data Quality wizards or remove `state.rootItems` yet (those belong to Section 3).
- Does not delete dead `index.html` modals or `attic/` files yet (those belong to Section 4).

<!-- ce-section: work-relationships -->
### How This Work Fits Together

This is **Section 1 of 4** from the dynamic simplification roadmap:
1. **Section 1 (this plan)**: Preferences Unification & Sanitized Collection Write Pipeline (Ideas 2 + 8).
2. **Section 2 (next)**: Full Dynamic Macro, Product & Enhancement Purge (Ideas 1 + 3 + 5).
3. **Section 3**: Data Quality Consolidation & Canonical Schema (Ideas 4 + 6).
4. **Section 4**: Dead Code, Legacy HTML & Attic Cleanup (Idea 7).

### Acceptance Examples

- AE1. Planner repeat cadence and Fit Score bounds persist across reloads
  - **Covers:** R1, R2
  - **Given:** The user sets `minFitScore = 85`, `maxFitScore = 100`, and `mealRepeatCadence = { breakfast: 4, lunch: 2, dinner: 1 }` in Planner Step 1.
  - **When:** Preferences are saved through `savePreferences` / `sanitizePreferences` / `whitelistPreferences` and rehydrated into a fresh state.
  - **Then:** `state.preferences.mealPlanSettings` retains `{ minFitScore: 85, maxFitScore: 100, mealRepeatCadence: { breakfast: 4, lunch: 2, dinner: 1 } }`.

- AE2. Favourites, exclusions, and dietary flags survive preference saves while theme stays device-local
  - **Covers:** R2, R3, R4
  - **Given:** Household preferences include `favouriteVariantIds: ['rec_1_original']`, `exclusions: ['peanuts']`, `glutenFree: true`, and device theme `'dark'`.
  - **When:** `savePreferencesWithAutoPrune` runs.
  - **Then:** `favouriteVariantIds`, `exclusions`, and `glutenFree` are preserved in the saved `settings/preferences` payload and in-memory store, `rootRef` is NOT written, and `theme` is persisted in `localStorage` rather than overwriting the other phone's theme in Firestore.

- AE3. Batch recipe and ingredient writers sanitize payloads consistently
  - **Covers:** R5, R6
  - **Given:** A recipe containing `undefined` fields, top-level legacy `cal: 500`, and an ingredient `productId: 'prod_1'`, and an ingredient containing an `undefined` field.
  - **When:** Written through any `RecipeFirestoreRepository` or `PantryTaxonomyService` single or batch write helper.
  - **Then:** `undefined` values, top-level legacy macro keys, and ingredient `productId` are stripped before Firestore write, and store cache stays synchronized.

### Outstanding Questions

- None.
