/**
 * src/components/recipe/RecipeWizardViews.js (v3.35.2)
 * Template view rendering functions for Choice and Ingestion steps of the Recipe Ingestion Wizard.
 */

import { wizardState, MEAL_TAGS, getWizardStepDisplayInfo } from './RecipeWizardState.js';

function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[ch]));
}

function escapeAttr(str) {
  return escapeHtml(str).replace(/`/g, '&#96;');
}

export { renderState2Mapping } from './RecipeWizardStep2View.js';
export { renderState3Review, renderMacroBreakdownCrossbar } from './RecipeWizardStep3View.js';

export function renderStepBadge() {
  const step = wizardState.currentStep;
  const info = getWizardStepDisplayInfo(wizardState);
  if (step === 0) return `<span class="badge" style="background:var(--badge-neutral-bg);color:var(--badge-neutral-text);border:1px solid var(--badge-neutral-border);">${escapeHtml(info.label)}</span>`;
  if (step === 1) return `<span class="badge badge-purple" style="background:var(--purple-bg);color:var(--purple);">${escapeHtml(info.label)}</span>`;
  if (step === 1.5) return `<span class="badge badge-amber" style="background:var(--badge-yellow-bg);color:var(--badge-yellow-text);font-weight:600;">${escapeHtml(info.label)}</span>`;
  if (step === 2) return `<span class="badge badge-green" style="background:var(--badge-green-bg);color:var(--badge-green-text);">${escapeHtml(info.label)}</span>`;
  if (step === 3) return `<span class="badge badge-coral" style="background:var(--badge-red-bg);color:var(--badge-red-text);">${escapeHtml(info.label)}</span>`;
  return '';
}

export function renderState0Choice() {
  return `
    <div style="text-align: center; padding: 20px 10px;">
      <h3 style="font-size: 18px; margin-bottom: 8px;">How would you like to add your recipe?</h3>
      <p style="color: var(--text2, #666); font-size: 14px; margin-bottom: 24px;">Select an option below to start creating or importing recipes.</p>
      
      <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 16px; margin-bottom: 20px;">
        <button type="button" id="btn-choice-manual" class="btn" style="display: flex; flex-direction: column; align-items: flex-start; gap: 8px; padding: 20px; border: 2px solid var(--border, #ddd); border-radius: 12px; background: var(--surface2, #f9f8f6); text-align: left; cursor: pointer; transition: all 0.2s;">
          <span style="font-size: 24px;">✍️</span>
          <strong style="font-size: 16px; color: var(--text, #111);">1) Add Recipe (Manual)</strong>
          <span style="font-size: 13px; color: var(--text2, #666);">Enter details, meal tags, timings, ingredients, and method manually.</span>
        </button>

        <button type="button" id="btn-choice-bulk" class="btn" style="display: flex; flex-direction: column; align-items: flex-start; gap: 8px; padding: 20px; border: 2px solid var(--border, #ddd); border-radius: 12px; background: var(--surface2, #f9f8f6); text-align: left; cursor: pointer; transition: all 0.2s;">
          <span style="font-size: 24px;">📋</span>
          <strong style="font-size: 16px; color: var(--text, #111);">2) Parse Recipe(s) (Raw Text)</strong>
          <span style="font-size: 13px; color: var(--text2, #666);">Paste unstructured text, HTML markup, or multiple recipe blocks.</span>
        </button>
      </div>
    </div>
  `;
}

export function renderState1AManual() {
  const recipe = wizardState.activeRecipe;
  const queueInfo = wizardState.initialQueueTotal > 1
    ? `<div style="background: var(--badge-green-bg); border: 1px solid var(--badge-green-border); color: var(--badge-green-text); padding: 10px 14px; border-radius: 8px; font-size: 13px; font-weight: 600; margin-bottom: 16px;">
        📌 Batch Queue: Recipe ${wizardState.currentQueueIndex || 1} of ${wizardState.initialQueueTotal} (${wizardState.processingQueue.length} remaining)
       </div>`
    : '';

  const mealTagsHtml = MEAL_TAGS.map(tag => {
    const isSelected = recipe.mealSuitability.includes(tag);
    return `<label style="display: inline-flex; align-items: center; gap: 6px; font-size: 12px; padding: 4px 10px; border: 1px solid var(--border, #ccc); border-radius: 999px; background: ${isSelected ? 'var(--purple-bg, #eef2ff)' : 'var(--surface, #fff)'}; color: ${isSelected ? 'var(--purple, #4f46e5)' : 'var(--text, #333)'}; cursor: pointer;">
      <input type="checkbox" id="wiz-meal-tag-${tag.toLowerCase()}" name="wiz_meal_tag_${tag.toLowerCase()}" aria-label="Meal tag ${tag}" class="wiz-meal-tag" value="${tag}" ${isSelected ? 'checked' : ''} style="display:none;" />
      ${tag}
    </label>`;
  }).join(' ');

  return `
    <div>
      ${queueInfo}
      <div style="display: flex; flex-direction: column; gap: 14px;">
        <div>
          <label for="wiz-title" style="display: block; font-size: 13px; font-weight: 600; margin-bottom: 4px;">Recipe Title</label>
          <input type="text" id="wiz-title" name="title" value="${escapeAttr(recipe.title)}" placeholder="e.g. High-Protein Crispy Tofu Curry" style="width: 100%; padding: 10px; border: 1px solid var(--border, #ccc); border-radius: 8px; font-size: 14px; background: var(--surface, #fff); color: var(--text, #111);" />
        </div>

        <div>
          <label for="wiz-servings" style="display: block; font-size: 13px; font-weight: 600; margin-bottom: 4px;">Recipe Yield (Servings)</label>
          <input type="number" id="wiz-servings" name="servings" value="${recipe.servings || 4}" min="1" max="50" style="width: 100%; padding: 10px; border: 1px solid var(--border, #ccc); border-radius: 8px; font-size: 14px; background: var(--surface, #fff);" />
        </div>

        <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 12px;">
          <div>
            <label for="wiz-prep-hours" style="display: block; font-size: 13px; font-weight: 600; margin-bottom: 4px;">Prep Time (Hours & Mins)</label>
            <div style="display: flex; gap: 6px;">
              <input type="number" id="wiz-prep-hours" name="prep_hours" aria-label="Prep hours" placeholder="0 hr" value="${recipe.prepTime?.hours ?? ''}" min="0" style="width: 50%; padding: 8px; border: 1px solid var(--border, #ccc); border-radius: 6px; font-size: 13px;" />
              <input type="number" id="wiz-prep-mins" name="prep_minutes" aria-label="Prep minutes" placeholder="15 min" value="${recipe.prepTime?.minutes ?? ''}" min="0" max="59" style="width: 50%; padding: 8px; border: 1px solid var(--border, #ccc); border-radius: 6px; font-size: 13px;" />
            </div>
          </div>
          <div>
            <label for="wiz-cook-hours" style="display: block; font-size: 13px; font-weight: 600; margin-bottom: 4px;">Cook Time (Hours & Mins)</label>
            <div style="display: flex; gap: 6px;">
              <input type="number" id="wiz-cook-hours" name="cook_hours" aria-label="Cook hours" placeholder="0 hr" value="${recipe.cookTime?.hours ?? ''}" min="0" style="width: 50%; padding: 8px; border: 1px solid var(--border, #ccc); border-radius: 6px; font-size: 13px;" />
              <input type="number" id="wiz-cook-mins" name="cook_minutes" aria-label="Cook minutes" placeholder="30 min" value="${recipe.cookTime?.minutes ?? ''}" min="0" max="59" style="width: 50%; padding: 8px; border: 1px solid var(--border, #ccc); border-radius: 6px; font-size: 13px;" />
            </div>
          </div>
        </div>

        <div>
          <label style="display: block; font-size: 13px; font-weight: 600; margin-bottom: 6px;">Meal Suitability <span style="color:var(--danger,#ef4444);">*</span></label>
          <div style="display: flex; flex-wrap: wrap; gap: 8px;" id="wiz-meal-tags-container">
            ${mealTagsHtml}
          </div>
        </div>

        <div>
          <label style="display: block; font-size: 13px; font-weight: 600; margin-bottom: 6px;">Recipe Source</label>
          <div style="display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 8px;" id="wiz-source-type-container">
            ${[
              { val: '', label: 'None' },
              { val: 'online', label: '🌐 Online (URL)' },
              { val: 'book', label: '📖 Book' }
            ].map(opt => {
              const isSel = (recipe.sourceType || '') === opt.val;
              const radioId = `wiz-source-type-${opt.val || 'none'}`;
              return `<label for="${radioId}" class="wiz-source-type-pill" style="display: inline-flex; align-items: center; gap: 6px; font-size: 12px; padding: 5px 12px; border: 1px solid var(--border, #ccc); border-radius: 999px; background: ${isSel ? 'var(--purple-bg, #eef2ff)' : 'var(--surface, #fff)'}; color: ${isSel ? 'var(--purple, #4f46e5)' : 'var(--text, #333)'}; font-weight: ${isSel ? '600' : '500'}; cursor: pointer;">
                <input type="radio" id="${radioId}" name="wiz_source_type" class="wiz-source-type-radio" value="${opt.val}" ${isSel ? 'checked' : ''} style="display:none;" />
                ${opt.label}
              </label>`;
            }).join(' ')}
          </div>
          <div id="wiz-source-online-fields" style="display: ${(recipe.sourceType || '') === 'online' ? 'block' : 'none'};">
            <input type="url" id="wiz-source-url" name="source_url" aria-label="Recipe URL" value="${escapeAttr(recipe.sourceUrl || '')}" placeholder="https://example.com/recipe..." style="width: 100%; padding: 8px 10px; border: 1px solid var(--border, #ccc); border-radius: 6px; font-size: 13px; background: var(--surface, #fff);" />
          </div>
          <div id="wiz-source-book-fields" style="display: ${(recipe.sourceType || '') === 'book' ? 'grid' : 'none'}; grid-template-columns: 2fr 1fr; gap: 8px;">
            <input type="text" id="wiz-source-book" name="source_book" aria-label="Book name" value="${escapeAttr(recipe.sourceBook || '')}" placeholder="Book Name (e.g. Ottolenghi Simple)" style="width: 100%; padding: 8px 10px; border: 1px solid var(--border, #ccc); border-radius: 6px; font-size: 13px; background: var(--surface, #fff);" />
            <input type="text" id="wiz-source-page" name="source_page" aria-label="Book page number" value="${escapeAttr(recipe.sourcePage || '')}" placeholder="Page (e.g. 142)" style="width: 100%; padding: 8px 10px; border: 1px solid var(--border, #ccc); border-radius: 6px; font-size: 13px; background: var(--surface, #fff);" />
          </div>
        </div>

        <div>
          <label for="wiz-ingredients-raw" style="display: block; font-size: 13px; font-weight: 600; margin-bottom: 4px;">Ingredients (1 per line or sections with headers e.g. "For the sauce:")</label>
          <textarea id="wiz-ingredients-raw" name="wiz_ingredients_raw" rows="6" placeholder="Main Ingredients:&#10;2 x 400g block firm tofu, pressed&#10;1 tsp smoked paprika&#10;&#10;For the dressing:&#10;2 tbsp tahini&#10;1 clove garlic, minced" style="width: 100%; padding: 10px; border: 1px solid var(--border, #ccc); border-radius: 8px; font-size: 13px; font-family: monospace; resize: vertical;">${escapeHtml(recipe.ingredientsRaw)}</textarea>
        </div>

        <div>
          <label for="wiz-method-raw" style="display: block; font-size: 13px; font-weight: 600; margin-bottom: 4px;">Method Instructions (1 step per line)</label>
          <textarea id="wiz-method-raw" name="method_raw" rows="4" placeholder="1. Press the tofu block and cube.&#10;2. Sauté garlic in olive oil.&#10;3. Add tomatoes and simmer." style="width: 100%; padding: 10px; border: 1px solid var(--border, #ccc); border-radius: 8px; font-size: 13px; font-family: monospace; resize: vertical;">${escapeHtml(recipe.methodRaw)}</textarea>
        </div>

        <div>
          <label for="wiz-notes" style="display: block; font-size: 13px; font-weight: 600; margin-bottom: 4px;">Recipe Notes & Tips (optional)</label>
          <textarea id="wiz-notes" name="recipe_notes" rows="3" placeholder="Cooking hacks, vegetarian swaps, storage notes..." style="width: 100%; padding: 10px; border: 1px solid var(--border, #ccc); border-radius: 8px; font-size: 13px; resize: vertical;">${escapeHtml(recipe.notes || '')}</textarea>
        </div>
      </div>

      <div style="display: flex; justify-content: space-between; gap: 12px; margin-top: 20px; border-top: 1px solid var(--border, #eee); padding-top: 14px;">
        <button type="button" class="btn ghost" data-action="go-to-wizard-step" data-step="0">← Choice</button>
        <button type="button" class="btn primary" id="btn-next-step1a">Next: Parse & Map →</button>
      </div>
    </div>
  `;
}

export function renderState1BBulk() {
  const images = Array.isArray(wizardState.pendingImages) ? wizardState.pendingImages : [];
  const hasHtml = Boolean(wizardState.pastedHtml && wizardState.pastedHtml.trim().length > 20);

  const previewsHtml = images.length > 0
    ? `<div id="wiz-photo-previews" style="display:flex;gap:10px;flex-wrap:wrap;margin-top:8px;">
        ${images.map((img, idx) => `
          <div style="position:relative;width:82px;height:82px;border-radius:8px;overflow:hidden;border:1px solid var(--border,#ccc);background:var(--surface,#fff);">
            <img src="${escapeAttr(img.previewUrl || '')}" alt="Recipe photo ${idx + 1}" style="width:100%;height:100%;object-fit:cover;" />
            <button type="button" class="wiz-remove-photo-btn" data-pidx="${idx}" aria-label="Remove photo ${idx + 1}" style="position:absolute;top:2px;right:2px;width:20px;height:20px;border-radius:50%;border:none;background:rgba(0,0,0,0.72);color:#fff;font-size:12px;line-height:1;cursor:pointer;">&times;</button>
          </div>
        `).join('')}
      </div>`
    : '';

  return `
    <div>
      <p style="color: var(--text2, #666); font-size: 13px; margin: 0 0 10px 0; line-height: 1.45;">
        Paste from a website, TikTok/Instagram caption, or bulk text — or upload 1–2 cookbook page photos / screenshots. Clean web recipes parse locally for free; photos and messy pastes auto-escalate to free Gemini AI when configured in Settings.
      </p>

      <div style="margin-bottom: 12px; padding: 10px 12px; border: 1px dashed var(--border, #cbd5e1); border-radius: 10px; background: var(--surface2, #f8fafc);">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
          <div style="font-size:12.5px;font-weight:600;color:var(--text,#333);">
            📸 Cookbook Photo or Screenshot <span style="font-weight:400;color:var(--text2,#666);">(up to 2 pages)</span>
          </div>
          <label for="wiz-photo-input" class="btn sm ghost" style="margin:0;cursor:pointer;font-size:12px;padding:5px 10px;">
            ${images.length > 0 ? '+ Add / Replace Photo' : 'Choose or Take Photo'}
          </label>
          <input type="file" id="wiz-photo-input" name="wiz-photo-input" accept="image/*" multiple style="display:none;" />
        </div>
        ${previewsHtml}
      </div>

      ${hasHtml ? `<div id="wiz-html-badge" style="display:inline-flex;align-items:center;gap:6px;font-size:11.5px;font-weight:600;padding:3px 9px;border-radius:999px;background:var(--badge-green-bg,#dcfce7);color:var(--badge-green-text,#166534);margin-bottom:8px;">🌐 Rich webpage HTML detected (will extract structured recipe locally)</div>` : ''}

      <textarea id="wiz-bulk-text" name="bulk_text" aria-label="Paste recipe text, webpage copy, or TikTok caption" rows="10" placeholder="Paste a website recipe, TikTok/Instagram caption, or multiple recipes separated by blank lines..." style="width: 100%; padding: 12px; border: 1px solid var(--border, #ccc); border-radius: 8px; font-size: 13px; font-family: monospace; background: var(--surface2, #fbfbf9); resize: vertical; margin-bottom: 10px;">${escapeHtml(wizardState.bulkText)}</textarea>

      <div id="wiz-parse-progress" style="display:none;font-size:12.5px;font-weight:600;color:var(--tint-color,#0f766e);padding:8px 10px;border-radius:8px;background:var(--surface2,#f0fdfa);border:1px solid var(--border,#ccfbf1);margin-bottom:12px;"></div>

      <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; border-top: 1px solid var(--border, #eee); padding-top: 14px;">
        <button type="button" class="btn ghost" data-action="go-to-wizard-step" data-step="0">← Choice</button>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="btn ghost" id="btn-parse-ai-step1b" style="font-weight:600;">✨ Parse with AI</button>
          <button type="button" class="btn primary" id="btn-next-step1b">Smart Parse & Next →</button>
        </div>
      </div>
    </div>
  `;
}
