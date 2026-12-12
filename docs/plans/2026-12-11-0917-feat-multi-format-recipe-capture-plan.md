---
artifact_contract: ce-unified-plan/v1
product_contract_source: ce-brainstorm
execution: code
date: 2026-12-11
topic: multi-format-recipe-capture
status: ready-for-work
---

# Plan: Free-Tier Multi-Format Recipe Capture (Track A)

## Goal Capsule

- **Objective:** Enable Elliott and Chloe to import recipes reliably from websites, cookbooks, and TikTok/Instagram captions into PlatePlan's Step 2 review flow without manual re-typing, paid APIs, or a backend server.
- **Means:** Upgrade Step 1B and Settings with a 3-tier client-side capture waterfall: rich clipboard HTML/JSON-LD/Microdata extraction, a CORS-free 1-tap browser clipper bookmarklet, a cookbook photo/screenshot picker (1–2 pages), and automatic rate-paced escalation to Google AI Studio's free-tier Gemini Flash API using a single shared household API key.
- **Product Authority:** Scoped strictly to Track A (Multi-Format Recipe Capture) from `docs/ideation/2026-12-11-meal-planner-enhancement-and-multi-format-parsing-ideation.html`. Tracks B (Honest Enhancement Studio & Provenance Receipts) and C (Guardrailed Weekly Planner & Cook Mode) are separate future work and not active scope.
- **Open Blockers:** None.

---

## Product Contract

### Summary

Step 1B ("Smart Import") becomes a multi-format capture hub supporting rich webpage paste, cookbook/TikTok photo uploads (1–2 pages), and a 1-tap browser clipper bookmarklet. Clean structured web data and well-formatted text parse locally for free; photos and low-confidence pastes automatically escalate to Google AI Studio's free-tier Gemini Flash using one shared household key in Settings, with a manual "Parse with AI" option always available and graceful local fallback if no key is configured or quota is hit. Every imported recipe lands in Step 2 (or Step 1.5 queue for bulk pastes) for Pantry taxonomy review rather than auto-saving straight to the Vault.

### Problem Frame

Importing recipes currently forces every paste through plain-text regex heuristics, bypassing HTML/JSON-LD extraction and failing on real-world cookbook spreads, website copy, and TikTok/Instagram captions. Users end up re-typing ingredients and steps by hand.

### Requirements

- **R1 — Rich Clipboard HTML & Structured Web Extraction:** Pasting copied webpage content into Step 1B intercepts `text/html` (and pasted images) and runs an upgraded deterministic extractor supporting Schema.org JSON-LD, HTML Microdata, and common recipe-card DOM layouts before falling back to plain-text parsing.
- **R2 — Cookbook Photo & Screenshot Capture:** Step 1B provides a camera/photo-library picker accepting 1–2 images (supporting two-page cookbook spreads and TikTok/Instagram screenshots) with thumbnail previews, client-side image downscaling for fast mobile uploads, and automatic free-tier Gemini Vision extraction.
- **R3 — Auto-Escalating Free-Tier Gemini Rescue & Manual Override:** Clean HTML/JSON-LD and high-confidence text parses complete locally with zero API calls; photos and low-confidence text parses automatically escalate to Google AI Studio's free-tier Gemini Flash structured JSON output, and users can always tap a manual **"Parse with AI"** button.
- **R4 — Shared Household AI Settings & Model Flexibility:** Settings provides a **"Smart Recipe Import (Free Gemini AI)"** card storing a masked Gemini API key and editable free-tier model name (defaulting to `gemini-2.5-flash`) in household Firestore preferences (`households/elliott-chloe`) so both phones share one setup, plus a **Test Key** button.
- **R5 — 1-Tap Browser Clipper Bookmarklet:** Settings provides a copyable/draggable 1-tap bookmarklet that runs inside any open recipe webpage tab (bypassing CORS on static GitHub Pages), extracts Schema.org JSON-LD or cleaned page text + URL, and opens PlatePlan with the recipe pre-loaded straight into the capture waterfall and Step 2.
- **R6 — Free-Tier Rate Pacing & Graceful Fallback:** Bulk pastes needing AI rescue run sequentially (one recipe at a time with a visible progress label) to stay inside free-tier RPM limits; if no API key is configured, the device is offline, or free-tier quota (`429`) is hit, PlatePlan falls back cleanly to local deterministic parsing with a non-blocking notice.
- **R7 — Canonical Recipe Integrity & Step 2 Review:** All capture paths preserve unscaled author quantities, empty/null prep & cook times when omitted (never hardcoded 15/30), verbatim step combining for >10-step methods, abstract Pantry taxonomy bindings (never pinned `productId`), and always route to Step 1.5 / Step 2 for user review before saving.

### Scope Boundaries (Out of Scope)

- Offline 2-Tap Line-Tagger staging strip (explicitly excluded by user).
- Paid API tiers, backend scraping servers, or automated TikTok/Instagram video downloading & audio transcription.
- Track B (Enhancement Studio, A/B/C enhancement modes, alias suppression on enhanced saves, Math Provenance receipts) and Track C (Whole-Day Planner, Cook Mode).

### Key Decisions

- **Auto-escalate on photos & low-confidence parses** (plus manual "Parse with AI" button) over manual-only or AI-for-everything — maximizes zero-cost speed on clean websites while handling messy captions and books seamlessly.
- **Shared household Firestore preferences** for the free Gemini API key over device-local `localStorage` — both Elliott's and Chloe's phones work immediately after one setup, protected by `firestore.rules` UID restrictions.
- **In-tab browser bookmarklet + `#import=` URL hash** over a backend proxy or PWA `share_target` — works on both desktop and mobile browsers (including iOS Safari) with zero backend infrastructure and zero CORS failures.
- **Pantry-seeded AI normalization + deterministic taxonomy binding** — passing Pantry root names into Gemini's prompt improves ingredient naming accuracy while keeping PlatePlan's own `matchIngredientTaxonomy` as the sole authority for `ingredientId`/`subtypeId` IDs.

### Success Criteria

- Pasting HTML from a Schema.org JSON-LD or Microdata recipe site extracts title, servings, times, ingredients, and steps locally with zero AI calls.
- Uploading 1–2 cookbook page photos or pasting a messy TikTok caption with a free Gemini key set extracts a structured recipe directly into Step 2 with clean quantities and Pantry matches.
- Clicking the browser clipper bookmarklet on a recipe website opens PlatePlan and lands the extracted recipe in Step 2 without CORS errors.
- Importing with no API key configured or when Gemini returns `429` falls back to local parsing with a clear, non-blocking notice and zero crashes.

---

## Planning Contract

- **Branch & Workflow:** Create a fresh feature branch `dev/multi-format-recipe-capture` from latest `origin/development` via `npm run branch:start multi-format-recipe-capture`. Target PR to `development` only (never `main`, never bump `package.json` version).
- **Architecture Constraints:** Pure browser ES modules (no bundler/transpiler, no npm runtime dependencies), static GitHub Pages compatible, custom `DialogHelpers.js` dialogs only (no native `alert`/`confirm`/`prompt`), searchable autocomplete over `<select>` for taxonomy, `node --check` clean on every module in `src/`.
- **Single-Owner Boundaries:** Extend `src/services/RecipeImporter.js` for HTML/Microdata/DOM extraction and clipper encoding; add `src/services/RecipeAiParserService.js` as the single owner of Gemini API calls; add `src/components/settings/SmartImportSettingsCard.js` following the existing `src/components/settings/*Card.js` pattern; persist AI settings through existing `savePreferences()` in `SettingsView.js` and whitelist `'ai'` in `src/services/PreferenceRepository.js`.

---

## Implementation Units

### U1 — Free-Tier Gemini AI Client Service (`src/services/RecipeAiParserService.js`)
- **Goal:** Provide a zero-dependency client-side Gemini Flash structured-output parser supporting text and 1–2 cookbook/screenshot images, sequential bulk pacing, and clean fallback errors.
- **Files:** Create `src/services/RecipeAiParserService.js`.
- **Key Mechanics:**
  - Read `apiKey` and `model` from `getState()?.preferences?.ai` (defaulting model to `window.PLATEPLAN_FIREBASE?.aiModel || 'gemini-2.5-flash'`).
  - `parseRecipeWithGemini({ text, images = [], ingredientsBank = [], sourceHint = '', signal })`: calls `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}` with `responseMimeType: 'application/json'` and a strict `responseSchema` returning `{ title, servings, prepMinutes, cookMinutes, sourceType, sourceUrl, sourceBook, sourcePage, notes, mealSuitability, ingredientSections: [{ sectionTitle, ingredients: [{ raw, qty, unit, name }] }], methodSteps: [] }`.
  - Seed the system prompt with a compact comma-separated list of Pantry root names (capped ~300 names) to encourage clean canonical naming without letting Gemini invent IDs.
  - Post-process returned ingredients through `parseIngredientString` + `matchIngredientTaxonomy` (using existing `RecipeIngredientParser.js` / `RecipeParserService.js`) and run `combineVerboseMethodSteps` (>10 steps → ~7). Keep `prepTime` / `cookTime` as `null` when omitted.
  - Export `testGeminiApiKey(apiKey, model)` for the Settings "Test Key" button, and `downscaleImageFileToBase64(file, maxDim = 1600, quality = 0.82)` for mobile photo uploads.
  - Return structured error codes (`NO_API_KEY`, `QUOTA_EXCEEDED` on HTTP 429, `INVALID_KEY` on 400/401/403, `NETWORK_ERROR`) so callers fall back cleanly.

### U2 — Upgraded HTML/Microdata/DOM Extractor, Parse Confidence Scorer & Clipper Codec (`src/services/RecipeImporter.js`)
- **Goal:** Upgrade `extractRecipeFromHtml` beyond JSON-LD and add parse-confidence scoring + `#import=` payload encoding/decoding for the browser clipper.
- **Files:** Edit `src/services/RecipeImporter.js`.
- **Key Mechanics:**
  - Upgrade `extractRecipeFromHtml(html, sourceUrl)`:
    1. **JSON-LD** (`<script type="application/ld+json">`): support nested `@graph`, `HowToSection`, `HowToStep`, and image objects (`{ url }`).
    2. **HTML Microdata fallback**: parse `itemtype*="schema.org/Recipe"` with `itemprop="name"`, `recipeYield`, `prepTime`, `cookTime`, `recipeIngredient`, `recipeInstructions`.
    3. **Common recipe-card DOM fallback** (WPRM `.wprm-recipe-ingredient` / `.wprm-recipe-instruction-text`, Tasty Recipes, Mediavine Create, generic `.recipe-ingredients li` / `.recipe-instructions li`).
    - Implement Microdata and recipe-card extraction using a zero-dependency pure-JS HTML tag/attribute scanner (or fallback when `typeof DOMParser === 'undefined'`) so extraction behaves identically in browsers and Node test scripts.
  - Fix both `extractRecipeFromHtml` (missing `prepTime`/`cookTime` must return `null`, never `{ hours: 0, minutes: 0 }`, and set `sourceType: sourceUrl ? 'online' : ''`) and `importRecipeFromHtml` (lines 173–174: remove hardcoded `15`/`30` defaults so omitted times remain `null`).
  - Apply `combineVerboseMethodSteps` to extracted `instructions`.
  - Export `assessParseConfidence(parsedRecipe, rawText)`: returns `{ score, needsAiRescue, reasons }` flagging recipes with missing/generic title, `< 2` ingredients, `0` method steps, or high unparsed/prose noise.
  - Export `encodeClipperPayload(payload)` / `decodeClipperPayload(hashStr)` (UTF-8 safe base64url) and `buildBookmarkletCode(appOriginUrl)` generating a compact `javascript:(...)()` bookmarklet that prunes JSON-LD `Recipe` to essential fields (`name`, `recipeYield`, `prepTime`, `cookTime`, `recipeIngredient`, `recipeInstructions`, `image`) or caps fallback cleaned page text (~8–10k chars) + `location.href` + `document.title` to stay safely under mobile URL limits, then opens `${appOriginUrl}#import=...`.

### U3 — Household AI & Web Clipper Settings Card (`src/components/settings/SmartImportSettingsCard.js`, `src/views/SettingsView.js`, `src/services/PreferenceRepository.js`)
- **Goal:** Let Elliott or Chloe paste their free Google AI Studio key once, adjust the model name if Google rotates models, test the key, and copy/install the 1-tap Web Clipper bookmarklet.
- **Files:** Create `src/components/settings/SmartImportSettingsCard.js`; edit `src/views/SettingsView.js` and `src/services/PreferenceRepository.js`.
- **Key Mechanics:**
  - Add `'ai'` to `allowedKeys` in `whitelistPreferences()` (`src/services/PreferenceRepository.js`) so `preferences.ai` is never stripped on save.
  - Render `SmartImportSettingsCard` inside one of `renderSettingsContainer`'s 4 rendered slots (e.g., composed alongside `systemHtml` in `SettingsView.js`) with: masked password input (`#pp-ai-gemini-key`) with show/hide toggle, model input (`#pp-ai-gemini-model`, placeholder `gemini-2.5-flash`), **"Test Connection"** button calling `testGeminiApiKey`, free-tier note (Google AI Studio link + rate-limit tip), and a **"1-Tap Web Clipper Bookmarklet"** drag link + **"Copy Bookmarklet"** button.
  - Wire `SettingsView.js` save handler to read `#pp-ai-gemini-key` / `#pp-ai-gemini-model` and persist `updatedPrefs.ai = { geminiApiKey, geminiModel }` via existing `savePreferences()`. Never log or expose the API key in console output.

### U4 — Step 1B Rich Paste, Photo Picker & Auto-Escalation Cascade (`src/components/recipe/RecipeWizardViews.js`, `RecipeWizardState.js`, `RecipeWizardStep1Handlers.js`, `RecipeWizardModal.js`)
- **Goal:** Turn Step 1B into the unified multi-format capture surface with zero-friction auto-escalation, manual AI trigger, and safe async cancellation.
- **Files:** Edit `src/components/recipe/RecipeWizardState.js`, `src/components/recipe/RecipeWizardViews.js`, `src/components/recipe/RecipeWizardStep1Handlers.js`, `src/components/recipe/RecipeWizardModal.js`.
- **Key Mechanics:**
  - Add `pastedHtml: ''`, `pendingImages: []` (max 2), and `activeAiAbortController: null` to `wizardState` (reset cleanly and abort any in-flight `AbortController` inside `closeRecipeWizard()` and step transitions).
  - Disable `#btn-next-step1b` and `#btn-parse-ai-step1b` while an async AI parse is running to prevent double-fires or stale modal re-renders after close.
  - In `renderState1BBulk`: add a compact photo/screenshot dropzone & `<input type="file" id="wiz-photo-input" accept="image/*" multiple>` with thumbnail previews and remove buttons, a subtle HTML-detected badge when clipboard HTML is captured, a live progress banner (`#wiz-parse-progress`), a secondary **"✨ Parse with AI"** button (`#btn-parse-ai-step1b`), and the primary **"Smart Parse & Next →"** button (`#btn-next-step1b`).
  - On `paste` inside `#wiz-bulk-text`: capture `e.clipboardData.getData('text/html')` into `wizardState.pastedHtml` (if it contains recipe markup/HTML tags) and any pasted `image/*` items into `wizardState.pendingImages` (up to 2).
  - On **"Smart Parse & Next →"**:
    1. If `pendingImages.length > 0`: downscale and parse via `parseRecipeWithGemini` (auto-setting `sourceType: 'book'` when book metadata or cookbook photo detected).
    2. Else if `pastedHtml` yields a confident `extractRecipeFromHtml` result: use it immediately (0 AI calls).
    3. Else run `unpackAndSplitRecipeBlocks` + `parseSingleRecipeText` + `assessParseConfidence`. For any block with `needsAiRescue === true` (and an API key configured), sequentially call `parseRecipeWithGemini` with progress status (`"Cleaning recipe X of Y with Gemini..."`). On missing key or `QUOTA_EXCEEDED`/`NETWORK_ERROR`, keep the local parse and show a non-blocking notice.
  - On **"✨ Parse with AI"**: run `parseRecipeWithGemini` directly on the pasted text/images (showing a clear notice pointing to Settings if no key is configured).

### U5 — Launch URL Hash Receiver for Browser Clipper (`src/main.js` & `src/components/recipe/RecipeWizardModal.js`)
- **Goal:** Open the Recipe Wizard automatically into Step 2 when launched from the 1-tap browser clipper bookmarklet, without losing clipped payloads if sign-in is required first.
- **Files:** Edit `src/main.js` (post-hydration hook) and `src/components/recipe/RecipeWizardModal.js` (export `openRecipeWizardWithClippedPayload(payload)`).
- **Key Mechanics:**
  - On boot (and on `hashchange`), check if `window.location.hash` starts with `#import=`.
  - Keep the `#import=` hash intact while unauthenticated; only decode, clear the hash via `history.replaceState(null, '', window.location.pathname + window.location.search)`, and launch `openRecipeWizardWithClippedPayload(payload)` once `hydrateHouseholdData()` succeeds with an authenticated household session so iOS Safari sign-in never loses the clipped recipe.
  - Run the clipped JSON-LD or HTML/text through U2/U4's extractor and land directly in Step 2 ready for Pantry taxonomy review.

### U6 — Standalone Verification Suite (`scripts/test_multi_format_recipe_capture.js`)
- **Goal:** Verify every non-UI extraction, confidence, AI normalization, fallback, and clipper codec path deterministically under Node without live network calls.
- **Files:** Create `scripts/test_multi_format_recipe_capture.js`.
- **Key Scenarios:**
  1. JSON-LD (incl. `@graph` + `HowToSection`), HTML Microdata, and WPRM DOM extraction (verifying `prepTime`/`cookTime` stay `null` when absent and >10 steps combine verbatim).
  2. `assessParseConfidence` passes clean structured text and flags mangled TikTok captions / missing ingredients / missing steps.
  3. `parseRecipeWithGemini` with mocked `global.fetch`: verifies strict `responseSchema` request payload, multimodal 2-image `inline_data` payload, Pantry root-name seeding, taxonomy matching without fake `productId`, and graceful `NO_API_KEY` / `429 QUOTA_EXCEEDED` fallback.
  4. `encodeClipperPayload` / `decodeClipperPayload` Unicode round-trip (fractions `½`, accents `crème`, emojis) and `buildBookmarkletCode` syntax validity.

---

## Verification Contract

- `node scripts/test_multi_format_recipe_capture.js` passes all assertions.
- All existing standalone Node tests (`scripts/test_*.js` excluding the 3 known pre-existing ones + `test_vault_fit_score.js`) pass with 0 regressions.
- `find src -name "*.js" -exec node --check {} +` passes with 0 syntax errors.
- `npm run build` succeeds (then delete `dist/` so `npm run dev` serves live `src/`).
- Independent code review checks for: zero leaked API keys in logs, zero native `alert`/`confirm`/`prompt`, zero hardcoded 15/30 prep/cook defaults, and safe XSS escaping on all clipped/AI-extracted titles and notes.

---

## Definition of Done

1. All 6 implementation units (U1–U6) implemented on `dev/multi-format-recipe-capture` branched from latest `origin/development`.
2. Verification Contract green (all 64+ standalone test suites, `node --check`, `npm run build`).
3. Independent code review findings (P0/P1/P2) resolved and re-verified.
4. Branch synced with `origin/development` (`npm run branch:sync`), pushed, and PR opened targeting `development` using `.github/pull_request_template.md`.
