---
artifact_contract: ce-unified-plan/v1
product_contract_source: ce-brainstorm
title: "Section 3: Data Quality Consolidation & Canonical Schema"
type: refactor
date: 2026-12-09
---

# Section 3: Data Quality Consolidation & Canonical Schema

## Goal Capsule
- **Objective:** Consolidate Data Quality's overlapping ingredient-mapping wizards and broken controls into one clean workflow, and eliminate duplicate/conflicting schemas across profile targets, `state.ingredients` vs `state.rootItems`, denormalized `prod.category`, and recipe field aliases.
- **Product Authority:** Elliott (decisions settled in brainstorm dialogue on 2026-12-09).
- **Open Blockers:** None.

---

## Product Contract

### Problem Frame
1. **Fragmented & broken Data Quality controls:** Four separate paths try to fix unlinked/broken recipe ingredients (`RecipeAuditModal`, `UnlinkedSweeperUI`, dormant `ResolveUnlinkedModalUI`, and Card #6's broken `"Edit in Wizard"` button which passes `recipeId` as `initialMode`), `"⚡ Auto-Relink Catalog"` discards its work and saves nothing, and `Taxonomy Elevation` shows permanently even when there are 0 candidates.
2. **Hardcoded & conflicting schema state:**
   - Profile macro fallbacks disagree across 10+ files (`1950/1350`, `2100/1650`, `2200/1800`, `735/578`) instead of requiring saved custom targets.
   - `state.rootItems` duplicates `state.ingredients` and falls out of sync on cache-first boot and deletions.
   - `prod.category` is denormalized onto every product doc, forcing batch rewrites on category renames/merges.
   - Recipe field aliases (`serves`/`servings`/`yield`, `types`/`mealSuitability`/`mealType`/`type`, `ingredients`/`ingredientSections`) are read inconsistently across views and services.

### Key Decisions
- **D1 (`session-settled: user-choice`):** Remove the broken `"⚡ Auto-Relink Catalog"` button from Data Quality; rely on the guided Recipe Mapping Audit and Resolve Orphans wizards so nothing is silently auto-linked without review.
- **D2 (`session-settled: user-choice`):** Merge `UnlinkedSweeperUI`'s grouped-by-phrase workflow into `RecipeAuditModal` as a **"By Recipe / By Phrase"** toggle, remove the separate Unlinked Sweeper button, and retire dormant `ResolveUnlinkedModalUI`.
- **D3 (`session-settled: user-choice`):** Always use saved custom profile targets from Settings (`state.preferences.profiles` / `nutritionTargets`). Remove all hardcoded fallback calorie/protein numbers (`1950/1350`, `2100/1650`, `2200/1800`, `735/578`). When no custom targets are saved for a profile, surface a clear prompt directing the user to set targets in Settings rather than fabricating numbers.

### Requirements
- **R1 — Unified Recipe Mapping Audit (`By Recipe` / `By Phrase`):** Add a "By Phrase" grouped mode to `RecipeAuditModal` (covering unlinked, broken-link, and productless phrases across all recipes, stripping `productId` and syncing both `original` and `enhanced` variants), remove the separate `Unlinked Sweeper` ribbon button, and retire `ResolveUnlinkedModalUI`.
- **R2 — Fix Data Quality controls:** Fix Card #6's `"Edit in Wizard"` action (`openRecipeWizard('review', recipeId)` instead of passing `recipeId` as `initialMode`), remove the no-op `"⚡ Auto-Relink Catalog"` button, and hide the `Taxonomy Elevation` ribbon button when candidate count is 0.
- **R3 — Custom-only centralized profile targets:** Centralize profile target lookup in `coreState.js` (`getProfileMealTargets`, `hasConfiguredProfileTargets`). Remove hardcoded fallback numbers across `RecipeDetailModalService`, `fitScoreCalculator`, `ProfileMacroEditor`, `RecipeWizardStep3View`, and related views; when unconfigured, return `null` / `{ configured: false }` and show a prompt to configure targets in Settings.
- **R4 — Retire `state.rootItems` duplicate:** Use `state.ingredients` as the sole in-memory catalog array across `coreState`, `cacheSlice`, `HydrationService`, `pantryActions`, and all views/services.
- **R5 — Hierarchy-derived product categories & boundary recipe normalization:** Provide a shared helper deriving a product's effective category from its linked Root Item (`ingredient.category`) so `ProductBankView` and enhancement/solver modules never rely on stale denormalized `prod.category`, and normalize incoming recipes at the store/hydration boundary so canonical `{ servings, types, ingredientSections }` are always populated.

### Scope Boundaries (Out of Scope for Section 3)
- Dead `index.html` modals (~750 lines), blank `#view-search`, `openVaultFitDetails`, dead `componentRegistry` entries, unused legacy services (`ShoppingListService`, `generateWeeklyPlan`, `FirestoreUtils`), and overdue `attic/` purge — **Section 4**.

### Acceptance Criteria
- **AC1:** Data Quality shows one **Recipe Mapping Audit** button (with a working **By Recipe / By Phrase** toggle inside the modal), no **Unlinked Sweeper** button, no **Auto-Relink Catalog** button, and hides **Taxonomy Elevation** when candidate count is 0.
- **AC2:** Clicking `"Edit in Wizard"` on a Data Quality recipe card opens the Recipe Wizard populated with that recipe (`openRecipeWizard('review', recipeId)`).
- **AC3:** When no custom profile targets are saved in `state.preferences`, `getProfileMealTargets` / `hasConfiguredProfileTargets` reports unconfigured (no hardcoded `1950/1350`, `2100/1650`, `2200/1800`, or `735/578` fallback), and Settings/Fit views prompt the user to set targets.
- **AC4:** `state.rootItems` is no longer written or read; deleting or hydrating ingredients updates `state.ingredients` everywhere consistently.
- **AC5:** Product category display derives from the linked Root Item's category, and `normalizeRecipeRecord` populates canonical `servings`, `types`, and `ingredientSections` on hydration/save.
