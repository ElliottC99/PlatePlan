/**
 * src/components/recipe/RecipeDetailModalUI.js (v3.27.1)
 * Modular Presentation Component for Recipe Detail & Scaling Preview Modal.
 * Renders Full-Width Header Crossbar & Two-Column Grid (Ingredients Left, Method Right).
 */

import { renderFitScoreBadge } from '../FitScoreBadge.js';
import { calculateMealFitScore, getFitScoreTierMeta } from '../../utils/fitScoreCalculator.js';
import { formatGarlicQuantity } from '../../utils/unitConverter.js';
import { toGrams } from '../../services/UnitConversionService.js';
import { resolveDynamicProductForIngredient } from '../../services/PantryTaxonomyService.js';

function escapeHtml(str) {
  if (typeof window !== 'undefined' && window.ppEscapeHtml) {
    return window.ppEscapeHtml(str);
  }
  return String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function escapeAttr(str) {
  if (typeof window !== 'undefined' && window.ppEscapeAttr) {
    return window.ppEscapeAttr(str);
  }
  return String(str || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;');
}

function toTitle(str) {
  if (typeof window !== 'undefined' && window.toTitleCase) {
    return window.toTitleCase(str);
  }
  return String(str || '').charAt(0).toUpperCase() + String(str || '').slice(1);
}

function formatBrandProductPair(product, fallbackBrand = '', fallbackProductName = '') {
  const brand = String(product?.brand ?? fallbackBrand ?? '').trim();
  let productName = String(product?.name ?? product?.title ?? fallbackProductName ?? '').trim();
  if (brand && productName.toLowerCase().startsWith(brand.toLowerCase())) {
    productName = productName.slice(brand.length).replace(/^[\s\-–—:]+/, '').trim();
  }
  if (brand && productName) return `${brand} ${productName}`;
  return productName || brand || '';
}

/**
 * Formats a recipe ingredient row with hierarchical category/item structure and scaled volumes.
 */
export function formatRecipeIngredientRow(ing, state = null, scaleMultiplier = 1, solveContext = null, lineIdx = -1) {
  if (!ing) return '';
  if (typeof ing === 'string') return ing.trim();

  const appState = state || (typeof window !== 'undefined' ? (window.Store?.getState?.() ) : {});
  const pantryIngs = Array.isArray(appState.rootItems) ? appState.rootItems : (Array.isArray(appState.ingredients) ? appState.ingredients : []);
  const products = Array.isArray(appState.products) ? appState.products : [];

  const ingId = ing.ingredientId || ing.groupId || ing.familyId || ing.ingId || '';
  const subId = ing.subtypeId || ing.subTypeId || '';

  let ingObj = ingId ? pantryIngs.find(i => String(i?.id) === String(ingId)) : null;
  if (!ingObj) {
    const rawIngName = String(ing.ingredientName || ing.family || ing.name || ing.ingredient || '').trim().toLowerCase();
    if (rawIngName) {
      ingObj = pantryIngs.find(i => String(i?.name || '').trim().toLowerCase() === rawIngName) || null;
    }
  }

  const solvedLineKey = (solveContext?.lineKeys && lineIdx >= 0) ? solveContext.lineKeys[lineIdx] : null;
  const solvedProd = (solvedLineKey && solveContext?.solvedResult?.selections)
    ? solveContext.solvedResult.selections.get(solvedLineKey)
    : null;
  const departureMeta = (solvedLineKey && Array.isArray(solveContext?.solvedResult?.departures))
    ? solveContext.solvedResult.departures.find(d => d.lineKey === solvedLineKey)
    : null;
  const isManualOverride = Boolean(
    solvedLineKey && solveContext?.manualOverrides && (
      solveContext.manualOverrides[solvedLineKey] ||
      (subId && solveContext.manualOverrides[String(subId)]) ||
      (ingId && solveContext.manualOverrides[String(ingId)])
    )
  );

  let prodObj = solvedProd || resolveDynamicProductForIngredient(ing, {
    products,
    ingredients: pantryIngs,
    preferences: appState?.preferences || appState?.settings || {}
  });

  if (!ingObj && prodObj?.ingredientId) {
    ingObj = pantryIngs.find(i => String(i?.id) === String(prodObj.ingredientId)) || null;
  }

  let subObj = null;
  const subtypes = Array.isArray(ingObj?.subtypes) ? ingObj.subtypes : [];
  if (subId && subtypes.length) {
    subObj = subtypes.find(s => String(s?.id) === String(subId)) || null;
  }
  if (!subObj && (ing.subtypeName || ing.subtype) && subtypes.length) {
    const targetSub = String(ing.subtypeName || ing.subtype).trim().toLowerCase();
    subObj = subtypes.find(s => String(s?.name || '').trim().toLowerCase() === targetSub) || null;
  }
  if (!subObj && prodObj?.subtypeId && subtypes.length) {
    subObj = subtypes.find(s => String(s?.id) === String(prodObj.subtypeId)) || null;
  }

  const ingredientLabel = String(
    ingObj?.name || ing.ingredientName || ing.family || ing.name || ing.ingredient || ing.title || ing.item || ing.raw || ing.rawText || ''
  ).trim();
  const subtypeLabel = String(subObj?.name || ing.subtypeName || ing.subtype || '').trim();
  const brandProductLabel = formatBrandProductPair(prodObj, ing.brand, ing.productName || (!ingObj && prodObj ? prodObj.name : ''));

  let hierarchyPart = escapeHtml(ingredientLabel || 'Unmapped Ingredient');
  if (subtypeLabel && subtypeLabel.toLowerCase() !== ingredientLabel.toLowerCase()) {
    hierarchyPart = `${hierarchyPart} / ${escapeHtml(subtypeLabel)}`;
  }

  let formattedLine = hierarchyPart;
  const attributionChip = isManualOverride
    ? ` <span class="badge" style="background:var(--surface-muted,#f1f5f9);color:var(--text2,#475569);font-size:10px;padding:1px 6px;border-radius:999px;font-weight:600;">📌 Swapped</span>`
    : (departureMeta && departureMeta.recipeFitLift > 0
      ? ` <span class="badge" style="background:var(--badge-green-bg,#dcfce7);color:var(--badge-green-text,#166534);font-size:10px;padding:1px 6px;border-radius:999px;font-weight:600;">✨ Best Fit (+${departureMeta.recipeFitLift})</span>`
      : '');
  if (prodObj) {
    const prodName = brandProductLabel || prodObj.name || prodObj.title;
    const prodId = prodObj.id || prodObj.productId;
    const prodUrl = prodObj.tescoUrl || `https://www.tesco.com/groceries/en-GB/search?query=${encodeURIComponent(prodName)}`;
    formattedLine = `${hierarchyPart} - <a class="product-link" href="${prodUrl}" target="_blank" rel="noopener noreferrer" data-product-id="${prodId}" style="color:var(--primary,#4f46e5); text-decoration:none; border-bottom:1px dashed var(--primary);">${escapeHtml(prodName)}</a>${attributionChip}`;
  } else if (brandProductLabel && brandProductLabel.toLowerCase() !== ingredientLabel.toLowerCase() && brandProductLabel.toLowerCase() !== subtypeLabel.toLowerCase()) {
    const searchUrl = `https://www.tesco.com/groceries/en-GB/search?query=${encodeURIComponent(brandProductLabel)}`;
    formattedLine = `${hierarchyPart} - <a class="product-link" href="${searchUrl}" target="_blank" rel="noopener noreferrer" style="color:var(--primary,#4f46e5); text-decoration:underline;">${escapeHtml(brandProductLabel)}</a>`;
  } else if (ingObj?.autoDefault) {
    const fallbackAuto = formatBrandProductPair(null, '', ingObj.autoDefault);
    if (fallbackAuto && fallbackAuto.toLowerCase() !== ingredientLabel.toLowerCase()) {
      const searchUrl = `https://www.tesco.com/groceries/en-GB/search?query=${encodeURIComponent(fallbackAuto)}`;
      formattedLine = `${hierarchyPart} - <a class="product-link" href="${searchUrl}" target="_blank" rel="noopener noreferrer" style="color:var(--primary,#4f46e5); text-decoration:underline;">${escapeHtml(fallbackAuto)}</a>`;
    }
  } else if (ing.ingredientId || ingObj || ing.matchedName) {
    const searchName = ing.matchedName || ingObj?.name || ingredientLabel;
    if (searchName) {
      const searchUrl = `https://www.tesco.com/groceries/en-GB/search?query=${encodeURIComponent(searchName)}`;
      formattedLine = `${hierarchyPart} - <a class="product-link" href="${searchUrl}" target="_blank" rel="noopener noreferrer" style="color:var(--primary,#4f46e5); text-decoration:underline;">${escapeHtml(searchName)}</a>`;
    }
  }

  const qty = ing.qty ?? ing.quantity ?? ing.amount;
  const unit = String(ing.unit || ing.u || '').trim();
  const comment = String(ing.comment || ing.notes || '').trim();

  const num = Number(qty);
  const scaledQty = !isNaN(num) && num > 0
    ? (Math.round(num * scaleMultiplier * 10) / 10)
    : qty;

  const isFreshGarlic = ingObj?.id === 'garlic_fresh' || 
                        String(ingObj?.name || '').trim().toLowerCase() === 'garlic' ||
                        String(ingredientLabel).trim().toLowerCase() === 'garlic';

  if (isFreshGarlic) {
    const weightG = (unit === 'g' || unit === 'gram' || !unit) ? (scaledQty) : toGrams(scaledQty, unit, 'garlic');
    formattedLine = formatGarlicQuantity(ingObj || { name: ingredientLabel, id: ingObj?.id || 'garlic_fresh' }, weightG);
  }

  let qtyPrefix = '';
  if (!isFreshGarlic && qty !== undefined && qty !== null && qty !== '') {
    qtyPrefix = [scaledQty, unit].filter(Boolean).join('');
  }

  const fullText = qtyPrefix ? `${formattedLine} (${escapeHtml(qtyPrefix)})` : formattedLine;
  const fridgeSwapBtn = (solveContext?.allowFridgeSwap && solvedLineKey)
    ? ` <button type="button" class="btn xs ghost" data-action="open-cook-fridge-swap" data-line-key="${escapeAttr(solvedLineKey)}" data-ing-name="${escapeAttr(ingredientLabel || 'ingredient')}" style="font-size:10.5px;padding:1px 6px;margin-left:4px;opacity:0.85;" title="Log a one-off stove-side swap (updates Today only)">⇄ Used something else?</button>`
    : '';
  return comment ? `${fullText} — <span style="font-style:italic; color:var(--text2);">${escapeHtml(comment)}</span>${fridgeSwapBtn}` : `${fullText}${fridgeSwapBtn}`;
}

/**
 * Renders ingredients list with section groupings or flat items.
 */
export function renderRecipeIngredientsListHTML(ingredients = [], state = null, scaleMultiplier = 1, sections = [], solveContext = null) {
  if (Array.isArray(sections) && sections.length > 0) {
    let runningIdx = 0;
    return `
      <div class="recipe-view-sections-wrapper" style="display:flex;flex-direction:column;gap:14px">
        ${sections.map(sec => {
          const secTitle = escapeHtml(sec.sectionTitle || 'Ingredients');
          const secList = Array.isArray(sec.ingredients) ? sec.ingredients : [];
          return `
            <div class="recipe-ingredient-section-group">
              <h4 style="font-size:12px;font-weight:700;color:var(--text2);text-transform:uppercase;letter-spacing:0.05em;margin:0 0 6px 0;padding-bottom:4px;border-bottom:1px solid var(--border)">${secTitle}</h4>
              <ul class="recipe-view-ingredients-list" style="list-style:none;padding:0;margin:0;display:flex;flex-direction:column;gap:5px">
                ${secList.map(ing => {
                  const idx = runningIdx++;
                  const html = formatRecipeIngredientRow(ing, state, scaleMultiplier, solveContext, idx);
                  return `<li style="font-size:13px;color:var(--text);padding:4px 0;border-bottom:1px solid var(--border-subtle, rgba(0,0,0,0.04))">• ${html}</li>`;
                }).join('')}
              </ul>
            </div>
          `;
        }).join('')}
      </div>
    `;
  }

  const list = Array.isArray(ingredients) ? ingredients : [];
  if (!list.length) {
    return `<div style="font-size:12.5px;color:var(--text2);font-style:italic">No ingredients listed.</div>`;
  }
  return `
    <ul class="recipe-view-ingredients-list" style="list-style:none;padding:0;margin:0;display:flex;flex-direction:column;gap:6px">
      ${list.map((ing, idx) => {
        const html = formatRecipeIngredientRow(ing, state, scaleMultiplier, solveContext, idx);
        return `<li style="font-size:13px;color:var(--text);padding:5px 0;border-bottom:1px solid var(--border)">• ${html}</li>`;
      }).join('')}
    </ul>
  `;
}

/**
 * Main View Recipe Modal Content Renderer with Full-Width Crossbar & Two-Column Grid.
 */
export function renderRecipeDetailModalContent(props = {}) {
  const r = props.r || props.recipe || {};
  const isEnh = Boolean(props.isEnh ?? (props.variantTab === 'enhanced'));
  const hasEnh = Boolean(props.hasEnh ?? props.hasEnhanced ?? r.enhanced ?? (r.variants && r.variants.enhanced));
  const activeR = props.activeR || (isEnh && r.enhanced ? { ...r, ...r.enhanced, ingredients: r.enhanced.ingredients || r.ingredients } : r);
  const isFav = Boolean(props.isFav ?? props.isFavourite);
  const mealType = props.mealType || (activeR.types?.[0] || activeR.type || 'dinner');
  const servingMode = props.servingMode || 'both';
  const baseServes = Number(props.baseServes || activeR.serves || activeR.servings || r.serves || r.servings || 2) || 2;
  const targetServes = Number(props.targetServes) || baseServes;
  const singleServes = Number(props.singleServes) || 1;
  const instanceId = props.instanceId || null;
  const dayKey = props.dayKey || '';
  const sourceHtml = props.sourceHtml || '';
  const recipeNotes = String(props.notes ?? activeR.notes ?? r.notes ?? '').trim();
  const ingredientsHtml = props.ingredientsHtml || '';
  const methodHtml = props.methodHtml || '';
  const ingredientsCount = props.ingredientsCount || 0;
  const stepsCount = props.stepsCount || 0;
  const servingModeBannerHtml = props.servingModeBannerHtml || '';
  const allocationAndTargetHtml = props.allocationAndTargetHtml || '';

  const variantKey = isEnh ? 'enhanced' : 'original';
  const name = escapeHtml(activeR.name || r.name || 'Untitled Recipe');
  const favBtnClass = isFav ? 'active' : '';
  const recipeId = r.id || activeR.id || '';

  // 1. Title & Fit Score Pill: The header must show the recipe title, meal type, baseline servings, and Fit Score / Match pill (e.g., <span class="badge red">49% - Poor Match</span>)
  let fitPillHtml = props.fitPillHtml || props.fitBadgeHtml;
  if (!fitPillHtml) {
    const fitResult = calculateMealFitScore(activeR, mealType, { 
      activeProfile: servingMode === 'both' ? 'everyone' : servingMode, 
      variant: variantKey,
      portionScaled: true
    });
    const fitScore = Math.round(Number(fitResult?.score) || 0);
    const meta = getFitScoreTierMeta(fitScore);
    fitPillHtml = `<span class="badge ${meta.tier}" style="background:${meta.bg};color:${meta.text};border:1px solid ${meta.border}">${meta.icon} ${fitScore}% - ${meta.label}</span>`;
  }

  const macroCrossbarHtml = props.macroSplitHtml || props.macroCardsHtml || '';

  return `
    <div class="recipe-view-sheet">
      <div class="recipe-view-nav">
        <div class="recipe-view-nav-main">
          <div class="recipe-view-nav-title">
            <h2>${name}</h2>
            <div class="recipe-view-nav-subtitle">
              ${r.needsFixing ? `<span class="tag" title="${escapeAttr(r.needsFixingNote || 'Excluded from meal plan generation')}" style="background:var(--badge-amber-bg,#fef3c7);color:var(--badge-amber-text,#92400e);border-color:var(--badge-amber-border,#fcd34d);font-weight:700">🚩 Needs Fixing${r.needsFixingNote ? `: ${escapeHtml(r.needsFixingNote)}` : ''}</span>` : ''}
              ${isFav ? '<span class="tag fav-tag" style="background:#fee2e2;color:#ef4444;border-color:#fca5a5;font-weight:600">❤️ Favourite</span>' : ''}
              ${isEnh ? '<span class="tag enhanced-pill">✨ Enhanced</span>' : ''}
              ${activeR.time ? `<span>⏱ ${activeR.time}m prep</span> · ` : ''}
              <span>${toTitle(mealType || 'Dinner')}</span>
              <span>·</span>
              <span>Serves ${baseServes} baseline</span>
              ${instanceId ? '<span class="tag" style="background:var(--purple-bg);color:var(--purple);font-size:11px">Planned Meal</span>' : ''}
              <span data-action="open-math-provenance" data-recipe-id="${escapeAttr(recipeId)}" data-variant="${escapeAttr(variantKey)}" data-meal-type="${escapeAttr(mealType || 'all')}" data-day-key="${escapeAttr(dayKey || '')}" data-instance-id="${escapeAttr(instanceId || '')}" style="cursor:pointer;" title="Tap to inspect Math Provenance">${fitPillHtml}</span>
            </div>
          </div>
          <div class="recipe-view-nav-icons">
            <button type="button" id="modal-recipe-flag-btn" class="btn sm ${r.needsFixing ? 'secondary' : 'ghost'}" data-action="toggle-needs-fixing" data-recipe-id="${escapeAttr(r.id)}" aria-label="${r.needsFixing ? 'Clear fix flag' : 'Flag recipe for update'}" title="${r.needsFixing ? 'Flagged for update (click to clear)' : 'Flag recipe for update & exclude from meal plans'}" style="padding:5px 9px;font-size:12px;font-weight:700;color:${r.needsFixing ? '#92400e' : 'var(--text2)'};${r.needsFixing ? 'background:var(--badge-amber-bg,#fef3c7);border:1px solid var(--badge-amber-border,#fcd34d);' : ''}">
              ${r.needsFixing ? '🚩 Flagged' : '🚩 Flag'}
            </button>
            <button type="button" id="modal-recipe-fav-btn" class="recipe-fav-btn ${favBtnClass}" data-action="toggleRecipeFavourite('${escapeAttr(r.id)}', event, '${escapeAttr(variantKey)}')" data-recipe-id="${escapeAttr(r.id)}" data-variant="${escapeAttr(variantKey)}" aria-label="${isFav ? 'Remove from favourites' : 'Add to favourites'}" title="${isFav ? 'Favourited' : 'Add to favourites'}">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="${isFav ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"></path>
              </svg>
            </button>
            <button type="button" class="modal-close-btn recipe-view-close-btn" data-action="close-recipe-preview" aria-label="Close">&times;</button>
          </div>
        </div>
        <div class="recipe-view-nav-actions" style="display:flex;align-items:center;gap:8px">
          ${hasEnh ? `
            <div class="segmented-control" role="tablist" style="width:fit-content;transform:scale(0.9);transform-origin:left center;">
              <button type="button" role="tab" class="${!isEnh ? 'active' : ''}" data-action="switch-view-tab" data-tab="original">Original</button>
              <button type="button" role="tab" class="${isEnh ? 'active' : ''}" data-action="switch-view-tab" data-tab="enhanced">✨ Enhanced</button>
            </div>
          ` : `
            <button type="button" id="modal-recipe-enhance-btn" class="btn sm" style="padding:6px 10px;font-size:12px;font-weight:700;display:inline-flex;align-items:center;gap:4px;border-radius:8px;background:#16a34a;color:#fff;border:1px solid #15803d;cursor:pointer;" data-action="open-enhance-recipe-modal" data-recipe-id="${escapeAttr(recipeId)}">
              ✨ Auto-Enhance (85+)
            </button>
          `}
          <button type="button" id="modal-recipe-cook-mode-btn" class="btn sm ${props.cookModeActive ? 'primary' : 'secondary'}" style="padding:6px 10px;font-size:12px;font-weight:700;display:inline-flex;align-items:center;gap:4px;border-radius:8px;cursor:pointer;" data-action="toggle-cook-mode" aria-pressed="${props.cookModeActive ? 'true' : 'false'}">
            ${props.cookModeActive ? '🍳 Cook Mode: ON' : '🍳 Cook Mode'}
          </button>
          ${recipeId ? `
            <button type="button" id="modal-recipe-review-btn" class="btn secondary" style="padding:6px 10px;font-size:12px;font-weight:600;display:inline-flex;align-items:center;gap:4px;border-radius:8px;border:1px solid var(--border,#ccc);background:var(--surface,#fff);cursor:pointer;" data-action="open-recipe-wizard-review" data-recipe-id="${escapeAttr(recipeId)}" data-variant="${escapeAttr(variantKey)}" aria-label="Review recipe" title="Review recipe">
              🔍 Review
            </button>
          ` : ''}
          ${isEnh && recipeId ? `
            <button type="button" id="modal-recipe-delete-variant-btn" class="btn sm danger" style="padding:6px 10px;font-size:12px;font-weight:600;display:inline-flex;align-items:center;gap:4px;border-radius:8px;cursor:pointer;" data-action="remove-current-enhanced-variant" data-recipe-id="${escapeAttr(recipeId)}">
              🗑️ Remove Variant
            </button>
          ` : ''}
        </div>
      </div>

      <style>
        #view-modal-content { max-height: 88vh; display: flex; flex-direction: column; overflow: hidden; }
        .recipe-view-sheet { display: flex; flex-direction: column; height: 100%; overflow: hidden; }
        .recipe-view-nav { position: sticky; top: 0; z-index: 10; border-bottom: 1px solid var(--border); background: color-mix(in srgb, var(--surface) 95%, transparent); backdrop-filter: blur(16px); -webkit-backdrop-filter: blur(16px); flex-shrink: 0; }
        .recipe-view-scroll-body { flex: 1 1 auto; overflow-y: auto; overscroll-behavior: contain; -webkit-overflow-scrolling: touch; min-height: 0; padding: 14px 18px 24px; }
        .recipe-modal-crossbar { width: 100%; background: var(--surface2, #f5f4ee); border: 1px solid var(--border, #e5e5e5); border-radius: 12px; padding: 10px 14px; margin-bottom: 16px; display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px; }
        .recipe-modal-crossbar-controls { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; flex: 1 1 300px; }
        .recipe-modal-crossbar-macros { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 8px; flex: 1 1 360px; }
        .recipe-modal-body { display: grid; grid-template-columns: 1fr 1.2fr; gap: 18px; align-items: start; }
        .recipe-modal-col-card { background: var(--surface, #ffffff); border: 1px solid var(--border, #e5e5e5); border-radius: 12px; padding: 14px 16px; }
        .recipe-method-step-card { position: relative; padding: 10px 12px 10px 38px; margin-bottom: 8px; background: var(--surface2, #faf9f6); border: 1px solid var(--border, #eee); border-radius: 10px; font-size: 13.5px; line-height: 1.5; color: var(--text); }
        .recipe-method-step-card:last-child { margin-bottom: 0; }
        .recipe-method-step-card .step-num { position: absolute; left: 10px; top: 10px; width: 20px; height: 20px; border-radius: 50%; background: var(--text, #292524); color: var(--bg, #fff); font-size: 10.5px; font-weight: 700; display: flex; align-items: center; justify-content: center; }

        @media (min-width: 769px) {
          .recipe-view-nav { display: flex; justify-content: space-between; align-items: center; gap: 16px; padding: 14px 20px; }
          .recipe-view-nav-main { display: contents; }
          .recipe-view-nav-title { order: 1; flex: 1 1 auto; min-width: 0; }
          .recipe-view-nav-actions { order: 2; display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
          .recipe-view-nav-icons { order: 3; display: flex; align-items: center; gap: 6px; flex-shrink: 0; }
        }

        @media (max-width: 768px) {
          #view-modal-content { max-height: 100dvh; }
          .recipe-view-sheet { height: 100dvh; }
          .recipe-view-nav { display: flex; flex-direction: column; align-items: stretch; gap: 8px; padding: 10px 12px; }
          .recipe-view-nav-main { display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; width: 100%; }
          .recipe-view-nav-title { flex: 1 1 auto; min-width: 0; }
          .recipe-view-nav-title h2 { font-size: 17px; line-height: 1.25; margin: 0; }
          .recipe-view-nav-icons { display: flex; align-items: center; gap: 6px; flex-shrink: 0; }
          .recipe-view-nav-actions { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-start; gap: 8px; width: 100%; }
          .recipe-view-scroll-body { padding: 10px 12px calc(48px + env(safe-area-inset-bottom, 24px)) !important; }
          .recipe-modal-crossbar { flex-direction: column; align-items: stretch; padding: 10px 12px; gap: 10px; border-radius: 10px; margin-bottom: 12px; }
          .recipe-modal-crossbar-controls { width: 100%; justify-content: space-between; flex: 1 1 auto; }
          .recipe-modal-crossbar-macros { width: 100%; flex-direction: column; align-items: stretch; justify-content: stretch; gap: 6px; flex: 1 1 auto; }
          .recipe-modal-body { grid-template-columns: 1fr; gap: 14px; }
          .recipe-modal-col-card { padding: 12px 14px; border-radius: 10px; }
        }
      </style>

      <div class="recipe-view-scroll-body">
        ${sourceHtml ? `<div class="recipe-source-bar" style="font-size:12px;color:var(--text2);margin-bottom:8px">${sourceHtml}</div>` : ''}

        <!-- Top Full-Width Horizontal Crossbar -->
        <div class="recipe-modal-crossbar">
          <!-- Left: Controls -->
          <div class="recipe-modal-crossbar-controls">
            <div class="segmented-control" role="tablist">
              <button type="button" role="tab" class="${servingMode === 'both' ? 'active' : ''}" data-action="switch-preview-serving-mode" data-mode="both">Shared (${baseServes})</button>
              <button type="button" role="tab" class="${servingMode === 'elliott' ? 'active' : ''}" data-action="switch-preview-serving-mode" data-mode="elliott">👤 Elliott</button>
              <button type="button" role="tab" class="${servingMode === 'chloe' ? 'active' : ''}" data-action="switch-preview-serving-mode" data-mode="chloe">👤 Chloe</button>
            </div>
            ${servingMode === 'both' ? `
              <div style="display:flex;align-items:center;gap:6px;font-size:13px;">
                <label for="preview-serves" style="font-weight:650;color:var(--text)">Servings:</label>
                <input type="number" id="preview-serves" name="previewServes" value="${targetServes}" oninput="updateRecipePreviewScale(this.value)" style="width:62px;min-height:34px;padding:4px 6px;border-radius:8px;border:1px solid var(--border);background:var(--surface);font-weight:700;text-align:center" min="1" step="1">
              </div>
            ` : `
              <div style="display:flex;align-items:center;gap:6px;font-size:13px;">
                <label for="preview-single-serves" style="font-weight:650;color:var(--text)">Servings:</label>
                <input type="number" id="preview-single-serves" name="previewSingleServes" value="${singleServes}" oninput="updateSinglePersonServes(this.value, '${servingMode}')" style="width:62px;min-height:34px;padding:4px 6px;border-radius:8px;border:1px solid var(--border);background:var(--surface);font-weight:700;text-align:center" min="1" step="1">
              </div>
            `}
          </div>

          <!-- Right: Per-Portion Macro Breakdown Compact Cards -->
          <div class="recipe-modal-crossbar-macros">
            ${macroCrossbarHtml}
          </div>
        </div>

        ${servingModeBannerHtml ? `<div style="margin-bottom:12px">${servingModeBannerHtml}</div>` : ''}
        ${allocationAndTargetHtml ? `<div style="margin-bottom:12px">${allocationAndTargetHtml}</div>` : ''}

        <!-- Main Body: Two-Column Side-by-Side Grid (Ingredients Left, Method Right) -->
        <div class="recipe-modal-body recipe-view-grid-layout">
          <!-- Left Column: Ingredients -->
          <div class="recipe-modal-col-ingredients recipe-modal-col-card" style="min-width:0">
            <h3 style="margin-top:0;margin-bottom:12px;font-size:15px;font-weight:700;color:var(--text);display:flex;align-items:center;justify-content:space-between">
              <span>🥗 Ingredients</span>
              ${ingredientsCount > 0 ? `<span style="font-size:12px;font-weight:600;color:var(--text2)">${ingredientsCount} items</span>` : ''}
            </h3>
            <div id="recipe-modal-ingredients-list">
              ${ingredientsHtml}
            </div>
          </div>

          <!-- Right Column: Method Steps -->
          <div class="recipe-modal-col-method recipe-modal-col-card" style="min-width:0">
            <h3 style="margin-top:0;margin-bottom:12px;font-size:15px;font-weight:700;color:var(--text);display:flex;align-items:center;justify-content:space-between">
              <span style="display:flex;align-items:center;gap:6px;">
                <span>👨‍🍳 Method</span>
                ${isEnh ? `<button type="button" class="btn sm secondary" data-action="copyMethodFromOriginalRecipe('${escapeAttr(recipeId)}')" style="font-size:11px;padding:2px 8px;font-weight:600;">📋 Copy from Original</button>` : ''}
              </span>
              ${stepsCount > 0 ? `<span style="font-size:12px;font-weight:600;color:var(--text2)">${stepsCount} steps</span>` : ''}
            </h3>
            ${methodHtml}
          </div>
        </div>

        ${recipeNotes ? `
          <div class="recipe-modal-notes-card recipe-modal-col-card" style="margin-top:14px;">
            <h3 style="margin-top:0;margin-bottom:8px;font-size:15px;font-weight:700;color:var(--text);">📝 Recipe Notes</h3>
            <div class="recipe-modal-notes-body" style="font-size:13.5px;line-height:1.55;color:var(--text);white-space:pre-line;">${escapeHtml(recipeNotes)}</div>
          </div>
        ` : ''}
      </div>
    </div>
  `;
}
