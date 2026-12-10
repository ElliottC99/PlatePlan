---
artifact_contract: ce-unified-plan/v1
product_contract_source: ce-brainstorm
title: "Section 4: Dead Code, Legacy HTML & Attic Cleanup"
type: refactor
date: 2026-12-09
---

# Section 4: Dead Code, Legacy HTML & Attic Cleanup

## Goal Capsule
- **Objective:** Remove dead legacy HTML modals and the empty `#view-search` route from `index.html`, fix broken `openVaultFitDetails` pills on Vault recipe cards, prune unreferenced dead registry components and legacy services, purge all 53 overdue/undated `attic/` files, and regenerate `LEDGER.md`.
- **Product Authority:** Elliott (decisions settled in brainstorm dialogue on 2026-12-09).
- **Open Blockers:** None.

---

## Product Contract

### Problem Frame
1. `index.html` carries a blank `#view-search` desktop sidebar route (`:219,305-316`) and hundreds of lines of legacy dead modals (`#view-add`, `#modal-wrap`, `#tesco-modal-wrap`, etc.) whose buttons point to removed handlers.
2. `VaultRecipeCardRenderService.js` wires Elliott/Chloe macro pills to `window.openVaultFitDetails`, which is undefined anywhere in `src/`.
3. `componentRegistry.js` keeps unreferenced dead modules alive, and unused legacy services (`ShoppingListService.js`, `FirestoreUtils.js`, etc.) remain in `src/`.
4. `attic/` holds 53 dead files (23 past their delete-after dates + 30 undated legacy files).

### Key Decisions
- **D1 (`session-settled: user-choice`):** Wire Elliott's and Chloe's macro pills on Recipe Vault cards to open the Recipe Detail preview modal (`openRecipePreview(recipeId, variant)`) instead of the undefined `openVaultFitDetails`.
- **D2 (`session-settled: user-choice`):** Purge all 53 overdue and undated dead files from `attic/` and reset `attic/README.md` (git history preserves everything).

### Requirements
- **R1 — Fix `openVaultFitDetails` on Vault cards:** Replace `openVaultFitDetails` in `VaultRecipeCardRenderService.js` with `openRecipePreview(recipeId, variant)` (and route cleanly through `ActionBridge` / existing preview handler).
- **R2 — Prune dead HTML in `index.html`:** Remove the blank `#view-search` desktop sidebar item and `#view-search` container, plus verified dead legacy modals (`#view-add`, `#tesco-modal-wrap`, and any other unreferenced legacy modals whose IDs are never opened by live `src/` code). Keep `#view-modal-wrap` and all live app-shell containers intact.
- **R3 — Prune verified dead registry components & legacy services:** Remove unreferenced dead entries from `componentRegistry.js` and delete verified zero-importer legacy services/components (checked against `npm run ledger` and live `src/` + `index.html` + `scripts/`).
- **R4 — Purge `attic/` & regenerate `LEDGER.md`:** Delete all 53 dead files under `attic/`, reset `attic/README.md`, and run `npm run ledger` so `LEDGER.md` reflects the clean post-refactor codebase.

### Acceptance Criteria
- **AC1:** Tapping Elliott's or Chloe's macro pill on a Vault recipe card opens `openRecipePreview(recipeId, variant)` (no references to `openVaultFitDetails` remain).
- **AC2:** `index.html` has no `#view-search` sidebar item/container and no unreferenced dead legacy modals; all live views and modals (`#view-today`, `#view-plan`, `#view-recipes`, `#view-pantry`, `#view-bank`, `#view-shopping`, `#view-dq`, `#view-prefs`, `#view-modal-wrap`) remain intact.
- **AC3:** `attic/` contains only `attic/README.md` (0 leftover dead JS/HTML files).
- **AC4:** `npm run ledger`, `npm run lint`, `npm test`, `npm run build`, and `node --check` on all `src/**/*.js` pass with 0 errors.
