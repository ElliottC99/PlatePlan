/**
 * src/components/recipe/RecipeEnhancementModalUI.js
 * Apple HIG compliant interactive sheet for reviewing and approving 85+ Fit Score recipe enhancements.
 */

import { getFitScoreTierMeta } from '../../utils/fitScoreWeights.js';
import { 
  generateEnhancementPlan, 
  buildEnhancedRecipePayload,
  cloneAndTraverseIngredients,
  calculateBatchMacros,
  classifyCulinaryLockDefault,
  runPinAndFloatGoalSeek
} from '../../services/RecipeEnhancementService.js';
import { calculateMealFitScore } from '../../utils/fitScoreCalculator.js';
import { solveOptimalRecipeProducts } from '../../services/RecipeProductSolver.js';
import { matchesSearchQuery } from '../../utils/searchUtils.js';
import { saveHouseholdSwapPreference } from '../../services/HouseholdRepository.js';
import { getState } from '../../store/store.js';
import { openMathProvenanceModal } from './MathProvenanceModal.js';

const escapeHtml = (str) => String(str ?? '').replace(/[&<>"']/g, ch => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[ch]));

const escapeAttr = (str) => escapeHtml(str).replace(/`/g, '&#96;');

let currentPlan = null;
let currentOnApply = null;
let currentSelectedRouteId = null;
let currentPinnedIndices = new Set();
let currentPlanOptions = {};

function ensureEnhancementModalDOM() {
  let wrap = document.getElementById('enhancement-modal-wrap');
  if (!wrap) {
    wrap = document.createElement('div');
    wrap.id = 'enhancement-modal-wrap';
    wrap.className = 'modal-wrap';
    document.body.appendChild(wrap);
  }
  // Guarantee z-index is strictly above view-modal-wrap (25005)
  wrap.style.setProperty('position', 'fixed', 'important');
  wrap.style.setProperty('inset', '0', 'important');
  wrap.style.setProperty('z-index', '50000', 'important');
  wrap.style.setProperty('background', 'rgba(0, 0, 0, 0.65)', 'important');
  wrap.style.setProperty('backdrop-filter', 'blur(6px)', 'important');
  wrap.style.setProperty('-webkit-backdrop-filter', 'blur(6px)', 'important');
  wrap.style.setProperty('padding', '16px', 'important');
  wrap.style.setProperty('align-items', 'center', 'important');
  wrap.style.setProperty('justify-content', 'center', 'important');
  wrap.style.setProperty('display', 'none');
  return wrap;
}

export function closeEnhancementModal() {
  const wrap = document.getElementById('enhancement-modal-wrap');
  if (wrap) {
    wrap.style.setProperty('display', 'none', 'important');
    wrap.classList.remove('open');
    document.body.style.overflow = '';
  }
}

/**
 * Dynamically synthesizes the live enhanced recipe from strictly active user adjustments.
 */
export function buildLiveEnhancedRecipe(route, originalRecipe) {
  const orig = originalRecipe || currentPlan?.originalRecipe || route?.originalRecipe;
  if (!orig) return null;

  // Filter ONLY active adjustments (guarantees unchecked adjustments are excluded)
  const activeAdjs = (route.adjustments || []).filter(a => a.active !== false);

  // Deep clone original ingredients
  const { ingredients } = cloneAndTraverseIngredients(orig, i => ({ ...i }));
  let workingIngredients = JSON.parse(JSON.stringify(ingredients));
  workingIngredients.forEach((item, idx) => { item._idx = idx; });

  // Determine servings
  const yieldAdj = activeAdjs.find(a => a.type === 'yield');
  const serves = yieldAdj 
    ? (Number(route.proposedServings) || Number(orig.servings || orig.serves || 2) || 2)
    : (Number(orig.servings || orig.serves || 2) || 2);

  // Apply active quantity adjustments
  activeAdjs.filter(a => a.type === 'quantity').forEach(qAdj => {
    const targetName = String(qAdj.ingredientName || '').toLowerCase().trim();
    const item = workingIngredients.find(i => String(i.name || '').toLowerCase().trim() === targetName);
    if (item) {
      item.qty = Number(qAdj.proposedQty) || item.qty;
      item.amount = item.qty;
      if (qAdj.unit) item.unit = qAdj.unit;
    }
  });

  // Apply active swaps (both custom taxonomy swaps and inline optional swaps) in a single pass before renaming
  activeAdjs.filter(a => a.type === 'swap' || a.selectedSwap).forEach(sAdj => {
    const targetName = String(sAdj.ingredientName || '').toLowerCase().trim();
    const item = workingIngredients.find(i => String(i.name || '').toLowerCase().trim() === targetName);
    if (!item) return;

    item.name = sAdj.swapTo || sAdj.selectedSwap?.name || sAdj.selectedSwap?.productName || sAdj.selectedSwap?.subtype || item.name;
    if (sAdj.proposedQty !== undefined) {
      item.qty = Number(sAdj.proposedQty);
      item.amount = item.qty;
    }
    if (sAdj.unit) item.unit = sAdj.unit;
    if (sAdj.postTaxonomy) {
      delete item.productId;
      delete item.bankId;
      if (sAdj.isCustom || 'ingredientId' in sAdj.postTaxonomy) {
        item.ingredientId = sAdj.postTaxonomy.ingredientId || null;
      }
      if (sAdj.isCustom || 'subtypeId' in sAdj.postTaxonomy) {
        item.subtypeId = sAdj.postTaxonomy.subtypeId || null;
      }
      if (sAdj.isCustom || 'subtype' in sAdj.postTaxonomy) {
        item.subtypeName = sAdj.postTaxonomy.subtype || null;
      }
      if (sAdj.isCustom || 'categoryId' in sAdj.postTaxonomy) {
        item.categoryId = sAdj.postTaxonomy.categoryId || null;
      }
      if (sAdj.isCustom || 'isCategoryDefault' in sAdj.postTaxonomy) {
        item.isCategoryDefault = Boolean(sAdj.postTaxonomy.isCategoryDefault);
      }
      if (sAdj.postTaxonomy.category) {
        item.category = sAdj.postTaxonomy.category;
      }
    }
  });

  // Calculate live solver-backed macros (unified with Fit Score badge)
  const state = (typeof getState === 'function' ? getState() : (typeof window !== 'undefined' && window.getState ? window.getState() : {})) || {};
  const products = state.products || [];
  const allIngs = state.rootItems || state.ingredients || [];
  const activePrefs = state.preferences || state.userPrefs || state.settings || {};
  const targetMeal = route.targets?.mealType || orig.mealSuitability?.[0] || orig.types?.[0] || orig.type || 'dinner';

  const candidateForSolver = {
    ...orig,
    enhanced: {
      ...(orig.enhanced || {}),
      servings: serves,
      serves,
      ingredientSections: [{ sectionTitle: 'Main Ingredients', ingredients: workingIngredients }],
      ingredients: workingIngredients
    }
  };
  const solvedEnh = products.length > 0
    ? solveOptimalRecipeProducts(candidateForSolver, {
        variant: 'enhanced',
        mealType: targetMeal,
        activeProfile: 'everyone',
        products,
        ingredients: allIngs,
        preferences: activePrefs
      })
    : null;

  const hasSolved = Boolean(solvedEnh && solvedEnh.matchedCount > 0 && (solvedEnh.macros?.cal > 0 || solvedEnh.macros?.prot > 0));
  const fallbackNoBank = (!hasSolved && (products.length === 0 || allIngs.length === 0))
    ? calculateBatchMacros(workingIngredients, serves, { products, allIngredients: allIngs })
    : null;
  const solvedCal = hasSolved ? Number(solvedEnh.macros.cal) : Number(fallbackNoBank?.perServing?.calories ?? 0);
  const solvedProt = hasSolved ? Number(solvedEnh.macros.prot) : Number(fallbackNoBank?.perServing?.protein ?? 0);
  const solvedCarbs = hasSolved ? Number(solvedEnh.macros.carbs ?? 0) : Number(fallbackNoBank?.perServing?.carbs ?? 0);
  const solvedFat = hasSolved ? Number(solvedEnh.macros.fat ?? 0) : Number(fallbackNoBank?.perServing?.fat ?? 0);
  const macros = {
    total: {
      cal: Math.round(solvedCal * serves),
      prot: Math.round(solvedProt * serves * 10) / 10,
      carb: Math.round(solvedCarbs * serves * 10) / 10,
      fat: Math.round(solvedFat * serves * 10) / 10
    },
    perServing: {
      calories: Math.round(solvedCal),
      protein: Math.round(solvedProt * 10) / 10,
      carbs: Math.round(solvedCarbs * 10) / 10,
      fat: Math.round(solvedFat * 10) / 10,
      cal: Math.round(solvedCal),
      prot: Math.round(solvedProt * 10) / 10
    }
  };

  // Build the enhanced recipe payload using canonical helper
  const livePayload = buildEnhancedRecipePayload(orig, workingIngredients, serves, activeAdjs, macros);

  // Calculate live fit score
  const liveFit = calculateMealFitScore(livePayload, targetMeal, { variant: 'enhanced', products, ingredients: allIngs, preferences: activePrefs });
  const liveScore = Math.round(Number(liveFit?.score ?? solvedEnh?.score ?? 0));

  livePayload.fitScore = liveScore;
  livePayload._computedFitScore = liveScore;

  // Compute delta against live-solved original recipe baseline
  const solvedOrig = products.length > 0
    ? solveOptimalRecipeProducts(orig, {
        variant: 'original',
        mealType: targetMeal,
        activeProfile: 'everyone',
        products,
        ingredients: allIngs,
        preferences: activePrefs
      })
    : null;
  const origKcal = Math.round(Number(solvedOrig?.macros?.cal ?? 0));
  const origProt = Math.round(Number(solvedOrig?.macros?.prot ?? 0) * 10) / 10;
  const deltaKcalTotal = origKcal > 0 ? (macros.perServing.calories - origKcal) : activeAdjs.reduce((acc, a) => acc + (a.deltaKcal || 0) + (a.swapDeltaKcal || 0), 0);
  const deltaProtTotal = origProt > 0 ? Math.round((macros.perServing.protein - origProt) * 10) / 10 : Math.round(activeAdjs.reduce((acc, a) => acc + (a.deltaProt || 0) + (a.swapDeltaProt || 0), 0) * 10) / 10;

  return {
    livePayload,
    liveScore,
    liveFit,
    liveMacros: macros.perServing,
    servings: serves,
    activeAdjs,
    deltaKcalTotal,
    deltaProtTotal
  };
}

/**
 * Opens the Apple HIG compliant interactive enhancement review modal.
 */
export function openEnhancementModal(recipe, { onApply, options = {} } = {}) {
  if (!recipe) return;
  const wrap = ensureEnhancementModalDOM();
  currentOnApply = onApply;
  currentPlanOptions = options || {};
  currentPinnedIndices = new Set();
  const baseIngs = (Array.isArray(recipe.ingredients) && recipe.ingredients.length > 0)
    ? recipe.ingredients
    : (recipe.ingredientSections || []).flatMap(s => s.ingredients || []);
  baseIngs.forEach((ing, idx) => {
    if (classifyCulinaryLockDefault(ing) === 'pinned') currentPinnedIndices.add(idx);
  });

  const plan = generateEnhancementPlan(recipe, { ...options, pinnedIndices: currentPinnedIndices });
  if (!plan) {
    if (typeof window.showPlatePlanToast === 'function') {
      window.showPlatePlanToast('Could not calculate recipe adjustments.');
    }
    return;
  }
  currentPlan = plan;
  currentSelectedRouteId = plan.selectedRouteId || (plan.routes && plan.routes.length > 0 ? plan.routes[0].id : null);

  renderEnhancementModalContent(wrap, plan);
  wrap.style.setProperty('display', 'flex', 'important');
  wrap.classList.add('open');
  document.body.style.overflow = 'hidden';
}

function renderEnhancementModalContent(wrap, plan) {
  const activeRoute = (plan.routes && plan.routes.find(r => r.id === currentSelectedRouteId)) || plan.routes?.[0] || plan;
  const liveData = buildLiveEnhancedRecipe(activeRoute, plan.originalRecipe);
  const beforeMeta = getFitScoreTierMeta(activeRoute.beforeScore ?? plan.beforeScore);
  const currentPredScore = liveData ? liveData.liveScore : (activeRoute.predictedScore ?? plan.predictedScore);
  const predMeta = getFitScoreTierMeta(currentPredScore);

  const activeAdjs = activeRoute.adjustments || [];
  const orig = plan.originalRecipe || {};
  const origIngredients = (orig.ingredientSections && orig.ingredientSections.length > 0)
    ? orig.ingredientSections.flatMap(s => s.ingredients || [])
    : (Array.isArray(orig.ingredients) ? orig.ingredients : []);

  const adjRowsHtml = activeAdjs.map((adj, idx) => {
    const isLast = idx === activeAdjs.length - 1;
    const borderStyle = isLast ? '' : 'border-bottom: 1px solid var(--border, rgba(120,120,128,0.18));';

    let tagHtml = '';
    const totalProt = Math.round(((adj.deltaProt || 0) + (adj.swapDeltaProt || 0)) * 10) / 10;
    const totalKcal = (adj.deltaKcal || 0) + (adj.swapDeltaKcal || 0);
    if (totalProt > 0) {
      tagHtml = `<span class="enh-adj-tag" data-adj-id="${escapeHtml(adj.id)}" style="font-size:11px;font-weight:700;color:#16a34a;background:rgba(22,163,74,0.12);padding:2px 6px;border-radius:6px;white-space:nowrap;">+${totalProt}g prot</span>`;
    } else if (totalKcal < 0) {
      tagHtml = `<span class="enh-adj-tag" data-adj-id="${escapeHtml(adj.id)}" style="font-size:11px;font-weight:700;color:#2563eb;background:rgba(37,99,235,0.12);padding:2px 6px;border-radius:6px;white-space:nowrap;">${totalKcal} kcal</span>`;
    }

    let volumeStepperHtml = '';
    if ((adj.type === 'quantity' || adj.type === 'swap') && adj.proposedQty !== undefined) {
      const stepUnit = String(adj.unit || 'g').toLowerCase();
      const stepVal = (stepUnit === 'ml' || stepUnit === 'g') ? (stepUnit === 'ml' ? 5 : 10) : 1;
      volumeStepperHtml = `
        <div class="enh-volume-stepper" style="margin-top:8px;display:inline-flex;align-items:center;gap:6px;background:var(--surface2,#fbfaf8);border:1px solid var(--border,rgba(120,120,128,0.2));border-radius:8px;padding:3px 8px;">
          <span style="font-size:11px;font-weight:600;color:var(--text2,#78716c);">Adjust Volume:</span>
          <button type="button" class="enh-stepper-btn enh-stepper-minus" data-adj-id="${escapeHtml(adj.id)}" data-step="${stepVal}" style="width:24px;height:24px;border:1px solid var(--border,#ccc);border-radius:6px;background:var(--surface,#fff);cursor:pointer;font-weight:700;font-size:14px;display:flex;align-items:center;justify-content:center;color:var(--text);">-</button>
          <input type="number" class="enh-stepper-input" data-adj-id="${escapeHtml(adj.id)}" value="${adj.proposedQty}" style="width:58px;padding:2px 4px;font-size:12px;font-weight:700;text-align:center;border:1px solid var(--border,#ccc);border-radius:6px;background:var(--surface,#fff);color:var(--text);" />
          <span style="font-size:11.5px;color:var(--text2,#78716c);font-weight:600;">${escapeHtml(adj.unit || 'g')}</span>
          <button type="button" class="enh-stepper-btn enh-stepper-plus" data-adj-id="${escapeHtml(adj.id)}" data-step="${stepVal}" style="width:24px;height:24px;border:1px solid var(--border,#ccc);border-radius:6px;background:var(--surface,#fff);cursor:pointer;font-weight:700;font-size:14px;display:flex;align-items:center;justify-content:center;color:var(--text);">+</button>
        </div>
      `;
    }

    let taxonomyHtml = '';
    if (adj.selectedSwap && adj.postTaxonomy) {
      taxonomyHtml = `
        <div class="enh-taxonomy-box" style="margin-top:9px;background:var(--surface2, #fbfaf8);border:1px solid var(--border, rgba(120,120,128,0.18));border-radius:10px;padding:9px 12px;font-size:11.5px;line-height:1.4;">
          <div style="display:flex;align-items:flex-start;gap:8px;">
            <span style="font-size:10px;font-weight:700;color:#16a34a;background:rgba(22,163,74,0.14);padding:1px 6px;border-radius:4px;text-transform:uppercase;letter-spacing:0.04em;white-space:nowrap;margin-top:2px;">
              Substitute
            </span>
            <div style="flex:1;min-width:0;">
              <div style="color:var(--text, #1c1917);word-break:break-word;">
                <span style="color:var(--text2, #78716c);font-size:11px;">Pantry:</span>
                <strong style="font-weight:600;color:#16a34a;">${escapeHtml(adj.postTaxonomy.category || 'Pantry')}</strong>
                ${adj.postTaxonomy.rootItem ? `<span style="color:var(--text2, #78716c);margin:0 3px;">/</span><strong style="font-weight:600;color:#16a34a;">${escapeHtml(adj.postTaxonomy.rootItem)}</strong>` : ''}
                ${adj.postTaxonomy.subtype ? `<span style="color:var(--text2, #78716c);margin:0 3px;">/</span><span style="color:#16a34a;font-weight:600;">${escapeHtml(adj.postTaxonomy.subtype)}</span>` : ''}
              </div>
              <div style="color:var(--text2, #78716c);font-size:11px;margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                <span>Linked Product:</span>
                <span style="color:var(--text, #1c1917);font-weight:600;">${escapeHtml(adj.postTaxonomy.productName || adj.swapTo)}</span>
              </div>
            </div>
          </div>
        </div>
      `;
    } else if (adj.taxonomy) {
      taxonomyHtml = `
        <div class="enh-taxonomy-box" style="margin-top:8px;background:var(--surface2, #fbfaf8);border:1px solid var(--border, rgba(120,120,128,0.14));border-radius:8px;padding:6px 10px;font-size:11px;line-height:1.4;">
          <div style="color:var(--text, #1c1917);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
            <span style="color:var(--text2, #78716c);">Pantry:</span>
            <strong style="font-weight:600;">${escapeHtml(adj.taxonomy.category)}</strong>
            <span style="color:var(--text2, #78716c);margin:0 3px;">/</span>
            <strong style="font-weight:600;">${escapeHtml(adj.taxonomy.rootItem)}</strong>
            <span style="color:var(--text2, #78716c);margin:0 3px;">/</span>
            <span>${escapeHtml(adj.taxonomy.subtype)}</span>
          </div>
          <div style="color:var(--text2, #78716c);margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
            <span>Linked Product:</span>
            <span style="color:var(--text, #1c1917);font-weight:500;">${escapeHtml(adj.taxonomy.productName)}</span>
          </div>
        </div>
      `;
    }

    let swapPickerHtml = '';
    if (Array.isArray(adj.swapCandidates) && adj.swapCandidates.length > 0) {
      const selectedCand = adj.selectedSwap
        || adj.swapCandidates.find(c => (c.productId || c.productName) === adj.selectedSwapProduct)
        || null;
      const displayVal = selectedCand ? selectedCand.label : '';
      swapPickerHtml = `
        <div class="enh-inline-swap-row" style="margin-top:8px;display:flex;align-items:center;justify-content:space-between;gap:8px;background:var(--surface2,#fbfaf8);border:1px solid var(--border,rgba(120,120,128,0.18));border-radius:8px;padding:6px 10px;position:relative;">
          <span style="font-size:11px;font-weight:600;color:var(--text2,#78716c);white-space:nowrap;">🔄 Substitute:</span>
          <div style="flex:1;min-width:0;position:relative;">
            <input type="text" class="enh-swap-search" data-adj-id="${escapeAttr(adj.id)}" data-ing-name="${escapeAttr(adj.ingredientName || '')}" value="${escapeAttr(displayVal)}" placeholder="Keep Original (${escapeAttr(adj.originalQty || adj.proposedQty || '')}${escapeAttr(adj.unit || '')}) — search swap..." autocomplete="off" style="width:100%;padding:4px 8px;font-size:11.5px;font-weight:550;border-radius:6px;border:1px solid var(--border,#ccc);background:var(--surface,#fff);color:var(--text,#1c1917);outline:none;box-sizing:border-box;" />
            <div class="enh-swap-dropdown" data-adj-id="${escapeAttr(adj.id)}" style="display:none;position:absolute;top:100%;left:0;right:0;max-height:170px;overflow-y:auto;background:var(--surface,#fff);border:1px solid var(--border,#ddd);border-radius:6px;box-shadow:0 8px 20px rgba(0,0,0,0.18);z-index:1200;margin-top:2px;"></div>
          </div>
        </div>
      `;
    }

    const isChecked = adj.type === 'optional_swap' ? Boolean(adj.active) : (adj.active !== false);

    return `
      <div class="enh-adj-row" data-adj-id="${escapeHtml(adj.id)}" style="display:flex;align-items:flex-start;gap:12px;padding:12px 14px;background:var(--surface,#fff);${borderStyle}">
        <input 
          type="checkbox" 
          class="enh-adj-cb" 
          data-adj-id="${escapeHtml(adj.id)}" 
          ${isChecked ? 'checked' : ''} 
          style="width:20px!important;height:20px!important;min-width:20px!important;max-width:20px!important;min-height:20px!important;max-height:20px!important;flex:0 0 20px!important;margin:2px 0 0 0!important;padding:0!important;border-radius:6px;cursor:pointer;accent-color:var(--action,#007aff);"
        />
        <div style="flex:1;min-width:0;">
          <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:8px;">
            <div class="enh-adj-label" data-adj-id="${escapeHtml(adj.id)}" style="font-weight:600;font-size:13.5px;color:var(--text,#1c1917);line-height:1.35;word-break:break-word;">
              ${escapeHtml(adj.label)}
            </div>
            ${tagHtml ? `<div style="flex:0 0 auto;">${tagHtml}</div>` : ''}
          </div>
          <div class="enh-adj-detail" data-adj-id="${escapeHtml(adj.id)}" style="font-size:12px;color:var(--text2,#78716c);margin-top:2px;line-height:1.35;">
            ${escapeHtml(adj.detail)}
          </div>
          ${volumeStepperHtml}
          ${taxonomyHtml}
          ${swapPickerHtml}
        </div>
      </div>
    `;
  }).join('');

  wrap.innerHTML = `
    <div class="modal enhancement-modal-sheet" style="
      background: var(--surface, #ffffff);
      border-radius: 20px;
      max-width: 540px;
      width: 100%;
      max-height: 88vh;
      display: flex;
      flex-direction: column;
      box-shadow: 0 25px 50px -12px rgba(0, 0, 0, 0.4), 0 0 0 1px var(--border, rgba(120, 120, 128, 0.2));
      overflow: hidden;
      animation: ppPopIn 0.2s cubic-bezier(0.16, 1, 0.3, 1);
    ">
      
      <!-- Apple HIG Header -->
      <div style="
        padding: 16px 20px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        border-bottom: 1px solid var(--border, rgba(120, 120, 128, 0.18));
        background: var(--surface2, #fbfaf8);
      ">
        <div style="min-width: 0; flex: 1;">
          <div style="font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: var(--action, #007aff); margin-bottom: 2px;">
            Nutritional Optimizer
          </div>
          <h3 style="margin: 0; font-size: 17px; font-weight: 700; color: var(--text, #1c1917); overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">
            ${escapeHtml(plan.recipeTitle)}
          </h3>
        </div>
        <button type="button" id="btn-close-enh-modal" aria-label="Close" style="
          width: 30px;
          height: 30px;
          border-radius: 50%;
          border: none;
          background: var(--border, rgba(120, 120, 128, 0.15));
          color: var(--text2, #78716c);
          font-size: 16px;
          font-weight: 700;
          cursor: pointer;
          display: flex;
          align-items: center;
          justify-content: center;
          margin-left: 12px;
          transition: background 0.15s ease;
        ">&times;</button>
      </div>

      <!-- Scrollable Body -->
      <div style="
        padding: 20px;
        overflow-y: auto;
        flex: 1;
        -webkit-overflow-scrolling: touch;
      ">
        
        <!-- Apple Health Style Hero Card -->
        <div style="
          background: var(--surface2, #f5f4f0);
          border: 1px solid var(--border, rgba(120, 120, 128, 0.18));
          border-radius: 14px;
          padding: 14px 16px;
          margin-bottom: 20px;
        ">
          <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 10px;">
            <div>
              <div style="font-size: 11px; font-weight: 600; color: var(--text2, #78716c); margin-bottom: 3px;">Current Match</div>
              <span class="badge ${beforeMeta.tier}" style="background:${beforeMeta.bg};color:${beforeMeta.text};border:1px solid ${beforeMeta.border};font-weight:700;padding:3px 8px;border-radius:6px;font-size:12px;">
                ${beforeMeta.icon} ${activeRoute.beforeScore ?? plan.beforeScore}%
              </span>
            </div>
            
            <div style="font-size: 18px; font-weight: 700; color: var(--text3, #a8a29e);">➔</div>

            <div style="text-align: right;">
              <div style="font-size: 11px; font-weight: 600; color: var(--text2, #78716c); margin-bottom: 3px;">Enhanced Goal</div>
              <span id="enh-pred-badge" class="badge ${predMeta.tier}" style="background:${predMeta.bg};color:${predMeta.text};border:1px solid ${predMeta.border};font-weight:700;padding:3px 8px;border-radius:6px;font-size:12px;">
                ${predMeta.icon} <span id="enh-pred-score">${currentPredScore}</span>% - <span id="enh-pred-tier-label">${predMeta.label}</span>
              </span>
            </div>
          </div>

          <!-- Live Macros Row -->
          <div id="enh-live-macros-row" style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-bottom: 10px; font-size: 11.5px; font-weight: 600;">
            <span id="enh-macro-kcal" style="background:var(--surface,#fff);padding:3px 8px;border-radius:6px;border:1px solid var(--border,#ddd);color:var(--text,#111);">
              🔥 ${liveData?.liveMacros?.calories ?? 0} kcal
            </span>
            <span id="enh-macro-prot" style="background:var(--surface,#fff);padding:3px 8px;border-radius:6px;border:1px solid var(--border,#ddd);color:#16a34a;">
              💪 ${liveData?.liveMacros?.protein ?? 0}g prot
            </span>
            <span id="enh-macro-carb" style="background:var(--surface,#fff);padding:3px 8px;border-radius:6px;border:1px solid var(--border,#ddd);color:#2563eb;">
              🌾 ${liveData?.liveMacros?.carbs ?? 0}g carbs
            </span>
            <span id="enh-macro-fat" style="background:var(--surface,#fff);padding:3px 8px;border-radius:6px;border:1px solid var(--border,#ddd);color:#d97706;">
              🥑 ${liveData?.liveMacros?.fat ?? 0}g fat
            </span>
          </div>

          <div style="display: flex; align-items: center; justify-content: space-between; border-top: 1px solid var(--border, rgba(120, 120, 128, 0.12)); padding-top: 8px; font-size: 12px; color: var(--text2, #78716c);">
            <span>Household Target Impact:</span>
            <span id="enh-impact-text" style="font-weight: 650; color: var(--text, #1c1917);">
              ${liveData && liveData.deltaKcalTotal !== 0 ? `🔥 ${liveData.deltaKcalTotal > 0 ? '+' : ''}${liveData.deltaKcalTotal} kcal ` : ''}
              ${liveData && liveData.deltaProtTotal !== 0 ? `💪 ${liveData.deltaProtTotal > 0 ? '+' : ''}${liveData.deltaProtTotal}g protein` : ''}
            </span>
          </div>

          ${activeRoute.description ? `
            <div style="font-size: 11.5px; font-style: italic; color: var(--text2, #78716c); margin-top: 6px; border-top: 1px solid var(--border, rgba(120, 120, 128, 0.12)); padding-top: 6px;">
              Route: ${escapeHtml(activeRoute.description)}
            </div>
          ` : ''}
        </div>

        <!-- Inset Grouped Adjustments List -->
        <!-- Hybrid Workspace 3-Route Switcher + Clear All + Provenance -->
        ${Array.isArray(plan.routes) && plan.routes.length > 1 ? `
          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:12px;">
            ${plan.routes.map(rt => {
              const isAct = (rt.id || rt.routeId) === (activeRoute.id || activeRoute.routeId);
              return `<button type="button" class="enh-route-tab" data-route-id="${escapeAttr(rt.id || rt.routeId)}" style="flex:1;min-width:110px;padding:7px 10px;border-radius:10px;font-size:12px;font-weight:700;cursor:pointer;border:1px solid ${isAct ? 'var(--action,#007aff)' : 'var(--border,#ccc)'};background:${isAct ? 'var(--action,#007aff)' : 'var(--surface,#fff)'};color:${isAct ? '#fff' : 'var(--text,#1c1917)'};">
                ${escapeHtml(rt.badge || rt.name)} (${Math.round(rt.predictedScore || 0)}%)
              </button>`;
            }).join('')}
          </div>
        ` : ''}

        ${(activeRoute.routeId === 'route_goal_seek' || activeRoute.id === 'route_goal_seek') ? `
          <div style="margin-bottom:12px;padding:10px 12px;border-radius:12px;background:var(--surface2,#fbfaf8);border:1px solid var(--border,rgba(120,120,128,0.2));">
            <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;color:var(--text2,#78716c);margin-bottom:6px;">
              🎯 Pin &amp; Float Culinary Locks (tap to lock/unlock &amp; re-solve)
            </div>
            <div style="display:flex;flex-wrap:wrap;gap:6px;">
              ${origIngredients.map((ing, idx) => {
                const isPinned = currentPinnedIndices.has(idx);
                return `<button type="button" class="enh-pin-toggle-btn" data-ing-idx="${idx}" style="font-size:11.5px;font-weight:600;padding:4px 9px;border-radius:999px;cursor:pointer;border:1px solid ${isPinned ? 'var(--border,#cbd5e1)' : 'var(--action,#007aff)'};background:${isPinned ? 'var(--surface,#fff)' : 'rgba(0,122,255,0.1)'};color:${isPinned ? 'var(--text2,#57534e)' : 'var(--action,#007aff)'};">
                  ${isPinned ? '🔒' : '🔓'} ${escapeHtml(ing.name || 'Item')}
                </button>`;
              }).join('')}
            </div>
          </div>
        ` : ''}

        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;padding-left:2px;">
          <div style="font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; color: var(--text2, #78716c);">
            Recommended Adjustments
          </div>
          <div style="display:flex;gap:6px;">
            <button type="button" id="btn-enh-provenance" style="font-size:11px;font-weight:600;padding:3px 8px;border-radius:8px;border:1px solid var(--border,#ccc);background:var(--surface,#fff);color:var(--text2,#57534e);cursor:pointer;">🔍 Math Receipt</button>
            <button type="button" id="btn-enh-clear-all" style="font-size:11px;font-weight:600;padding:3px 8px;border-radius:8px;border:1px solid var(--border,#ccc);background:var(--surface,#fff);color:var(--text2,#57534e);cursor:pointer;">Clear All (Custom)</button>
          </div>
        </div>

        <div id="enh-adj-list" style="
          border: 1px solid var(--border, rgba(120, 120, 128, 0.2));
          border-radius: 14px;
          overflow: visible;
          margin-bottom: 16px;
          background: var(--surface, #ffffff);
        ">
          ${adjRowsHtml || '<div style="padding:16px;text-align:center;font-size:13px;color:var(--text2);">No auto-adjustments active — add custom swaps below or pick another route tab.</div>'}
        </div>

        <!-- Custom Free-Hand Ingredient Substitution & Swaps -->
        <div style="margin-bottom: 16px;">
          <div style="font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; color: var(--text2, #78716c); margin-bottom: 8px; padding-left: 2px;">
            ➕ Custom Ingredient Substitution
          </div>
          <div style="background: var(--surface2, #fbfaf8); border: 1px solid var(--border, rgba(120, 120, 128, 0.2)); border-radius: 12px; padding: 12px;">
            <div style="display: flex; gap: 8px; margin-bottom: 8px; flex-wrap: wrap;">
              <div style="flex: 1; min-width: 140px; position: relative;">
                <label style="display: block; font-size: 11px; font-weight: 600; color: var(--text2, #78716c); margin-bottom: 4px;">Ingredient to Substitute:</label>
                <input type="text" id="enh-custom-source-ing" value="${escapeAttr(origIngredients[0]?.name || '')}" data-qty="${escapeAttr(origIngredients[0]?.qty || 1)}" data-unit="${escapeAttr(origIngredients[0]?.unit || 'g')}" placeholder="Search recipe ingredient..." autocomplete="off" style="width: 100%; padding: 6px 8px; font-size: 12px; border-radius: 6px; border: 1px solid var(--border, #ccc); background: var(--surface, #fff); color: var(--text); box-sizing: border-box;" />
                <div id="enh-custom-source-dropdown" style="display: none; position: absolute; top: 100%; left: 0; right: 0; max-height: 180px; overflow-y: auto; background: var(--surface, #fff); border: 1px solid var(--border, #ddd); border-radius: 6px; box-shadow: 0 8px 24px rgba(0,0,0,0.18); z-index: 1100; margin-top: 2px;"></div>
              </div>
              <div style="flex: 1.5; min-width: 180px; position: relative;">
                <label style="display: block; font-size: 11px; font-weight: 600; color: var(--text2, #78716c); margin-bottom: 4px;">Substitute With (Category, Root Item, or Sub-type):</label>
                <input type="text" id="enh-custom-search-product" placeholder="Search category, root item, or sub-type..." style="width: 100%; padding: 6px 8px; font-size: 12px; border-radius: 6px; border: 1px solid var(--border, #ccc); background: var(--surface, #fff); color: var(--text);" autocomplete="off" />
                <div id="enh-custom-product-dropdown" style="display: none; position: absolute; top: 100%; left: 0; right: 0; max-height: 200px; overflow-y: auto; background: var(--surface, #fff); border: 1px solid var(--border, #ddd); border-radius: 6px; box-shadow: 0 8px 24px rgba(0,0,0,0.18); z-index: 1100; margin-top: 2px;"></div>
              </div>
            </div>
            <div style="font-size: 11px; color: var(--text2, #78716c);">
              💡 Bind custom swaps to any Category, Root Item, or Sub-type — the Fit Score solver picks the best matching product dynamically.
            </div>
          </div>
        </div>

        <!-- Serving Note Callout -->
        ${(activeRoute.proposedServings || plan.proposedServings) !== (activeRoute.originalServings || plan.originalServings) ? `
          <div style="background: rgba(37,99,235,0.08); border: 1px solid rgba(37,99,235,0.2); border-radius: 12px; padding: 10px 14px; font-size: 12.5px; color: #2563eb; margin-bottom: 16px; display: flex; align-items: center; gap: 8px;">
            <span>ℹ️</span>
            <div><strong>Servings rebalanced:</strong> Adjusted from ${activeRoute.originalServings || plan.originalServings} to ${activeRoute.proposedServings || plan.proposedServings} portions to bring batch calories into ideal ranges.</div>
          </div>
        ` : ''}

        <!-- Apple HIG Footnote -->
        <div style="font-size: 12px; color: var(--text3, #a8a29e); line-height: 1.45; text-align: center; padding: 0 8px;">
          🔒 Your original recipe remains 100% untouched. These adjustments will be saved exclusively to the <strong>Enhanced variant</strong>.
        </div>
      </div>

      <!-- Apple HIG Actions Footer -->
      <div style="
        padding: 14px 20px;
        border-top: 1px solid var(--border, rgba(120, 120, 128, 0.18));
        display: flex;
        align-items: center;
        justify-content: flex-end;
        gap: 12px;
        background: var(--surface2, #fbfaf8);
      ">
        <button type="button" class="btn secondary" id="btn-cancel-enh" style="
          padding: 8px 16px;
          font-size: 13.5px;
          font-weight: 600;
          border-radius: 10px;
          border: 1px solid var(--border, #ccc);
          background: var(--surface, #fff);
          color: var(--text, #1c1917);
          cursor: pointer;
        ">
          Cancel
        </button>
        <button type="button" class="btn primary" id="btn-apply-enh" style="
          padding: 8px 18px;
          font-size: 13.5px;
          font-weight: 650;
          border-radius: 10px;
          background: var(--action, #007aff);
          border: 1px solid #0062cc;
          color: #ffffff;
          box-shadow: 0 2px 6px rgba(0, 122, 255, 0.25);
          cursor: pointer;
        ">
          Accept & Apply Enhanced Variant
        </button>
      </div>

    </div>
  `;

  // Wire Close & Cancel
  const btnClose = wrap.querySelector('#btn-close-enh-modal');
  if (btnClose) btnClose.onclick = closeEnhancementModal;
  const btnCancel = wrap.querySelector('#btn-cancel-enh');
  if (btnCancel) btnCancel.onclick = closeEnhancementModal;

  // Wire Route Segmented Switcher
  const routeTabs = wrap.querySelectorAll('.enh-route-tab');
  routeTabs.forEach(tab => {
    tab.onclick = () => {
      const routeId = tab.getAttribute('data-route-id');
      if (routeId && routeId !== currentSelectedRouteId) {
        currentSelectedRouteId = routeId;
        renderEnhancementModalContent(wrap, plan);
      }
    };
  });

  // Wire Checkboxes live re-scoring
  const checkboxes = wrap.querySelectorAll('.enh-adj-cb');
  checkboxes.forEach(cb => {
    cb.onchange = () => {
      const adjId = cb.getAttribute('data-adj-id');
      const targetAdj = (activeRoute.adjustments || []).find(a => a.id === adjId);
      if (targetAdj) {
        targetAdj.active = cb.checked;
      }
      recomputeModalPredictedScore(wrap, activeRoute);
    };
  });

  // Wire Volume Stepper Buttons
  wrap.querySelectorAll('.enh-stepper-btn').forEach(btn => {
    btn.onclick = (e) => {
      e.stopPropagation();
      const adjId = btn.getAttribute('data-adj-id');
      const step = Number(btn.getAttribute('data-step')) || 5;
      const isMinus = btn.classList.contains('enh-stepper-minus');
      const targetAdj = (activeRoute.adjustments || []).find(a => a.id === adjId);
      if (!targetAdj) return;

      const currentVal = Number(targetAdj.proposedQty) || 10;
      const minVal = step;
      targetAdj.proposedQty = isMinus ? Math.max(minVal, currentVal - step) : (currentVal + step);

      const input = wrap.querySelector(`.enh-stepper-input[data-adj-id="${adjId}"]`);
      if (input) input.value = targetAdj.proposedQty;

      // Ensure the adjustment is checked if user adjusts volume
      targetAdj.active = true;
      const cb = wrap.querySelector(`.enh-adj-cb[data-adj-id="${adjId}"]`);
      if (cb) cb.checked = true;

      recomputeModalPredictedScore(wrap, activeRoute);
    };
  });

  // Wire Volume Stepper Direct Input
  wrap.querySelectorAll('.enh-stepper-input').forEach(input => {
    input.onchange = () => {
      const adjId = input.getAttribute('data-adj-id');
      const targetAdj = (activeRoute.adjustments || []).find(a => a.id === adjId);
      if (!targetAdj) return;

      const val = Math.max(1, Number(input.value) || 1);
      targetAdj.proposedQty = val;
      input.value = val;

      targetAdj.active = true;
      const cb = wrap.querySelector(`.enh-adj-cb[data-adj-id="${adjId}"]`);
      if (cb) cb.checked = true;

      recomputeModalPredictedScore(wrap, activeRoute);
    };
  });

  // Wire Live Math Provenance Receipt (inspects the live unsaved enhanced candidate)
  const btnProv = wrap.querySelector('#btn-enh-provenance');
  if (btnProv) {
    btnProv.onclick = () => {
      const liveData = buildLiveEnhancedRecipe(activeRoute, plan.originalRecipe);
      const liveRecipe = {
        ...plan.originalRecipe,
        enhanced: liveData?.livePayload || activeRoute.enhancedRecipePayload || plan.enhancedRecipePayload
      };
      openMathProvenanceModal({
        recipe: liveRecipe,
        variant: 'enhanced',
        mealType: activeRoute.targetMealType || plan.targetMealType || 'dinner'
      });
    };
  }

  // Wire Clear All (Custom Mode)
  const btnClearAll = wrap.querySelector('#btn-enh-clear-all');
  if (btnClearAll) {
    btnClearAll.onclick = () => {
      (activeRoute.adjustments || []).forEach(a => { a.active = false; });
      renderEnhancementModalContent(wrap, plan);
    };
  }

  // Wire Pin & Float Culinary Lock toggles (Goal-Seek tab)
  wrap.querySelectorAll('.enh-pin-toggle-btn').forEach(btn => {
    btn.onclick = () => {
      const idx = parseInt(btn.getAttribute('data-ing-idx'), 10);
      if (isNaN(idx)) return;
      if (currentPinnedIndices.has(idx)) currentPinnedIndices.delete(idx);
      else currentPinnedIndices.add(idx);
      const storeState = getState() || {};
      const gs = runPinAndFloatGoalSeek(plan.originalRecipe, {
        pinnedIndices: currentPinnedIndices,
        targetScore: 85,
        targetMealType: activeRoute.targetMealType || plan.targetMealType || 'dinner',
        products: storeState.products || [],
        allIngredients: storeState.ingredients || storeState.rootItems || [],
        options: { ...currentPlanOptions, preferences: storeState.preferences || storeState.userPrefs || {} }
      });
      const customAdjs = (activeRoute.adjustments || []).filter(a => a.isCustom);
      activeRoute.adjustments = [...gs.adjustments, ...customAdjs];
      activeRoute.predictedScore = gs.evalResult.score;
      renderEnhancementModalContent(wrap, plan);
    };
  });

  // Wire Inline Searchable Swap Autocompletes (replaces native <select>)
  wrap.querySelectorAll('.enh-swap-search').forEach(inp => {
    const adjId = inp.getAttribute('data-adj-id');
    const dd = wrap.querySelector(`.enh-swap-dropdown[data-adj-id="${adjId}"]`);
    const targetAdj = (activeRoute.adjustments || []).find(a => a.id === adjId);
    if (!dd || !targetAdj) return;

    const renderSwapDd = (q = '') => {
      const cands = (targetAdj.swapCandidates || []).filter(c => !q.trim() || matchesSearchQuery(`${c.label} ${c.productName || ''} ${c.rootItem || ''}`, q));
      dd.innerHTML = `
        <div class="enh-swap-opt" data-val="" style="padding:7px 10px;font-size:11.5px;cursor:pointer;border-bottom:1px solid var(--border,#eee);color:var(--text2,#666);">
          Keep Original (${escapeHtml(targetAdj.originalQty || targetAdj.proposedQty || '')}${escapeHtml(targetAdj.unit || '')})
        </div>
        ${cands.map((c, idx) => `
          <div class="enh-swap-opt" data-cidx="${idx}" style="padding:7px 10px;font-size:11.5px;cursor:pointer;border-bottom:1px solid var(--border,#eee);color:var(--text,#1c1917);font-weight:550;">
            ${escapeHtml(c.label)} <span style="opacity:0.65;">[1:1]</span>
          </div>
        `).join('')}
      `;
      dd.style.display = 'block';
      dd.querySelectorAll('.enh-swap-opt').forEach(opt => {
        opt.onmousedown = (e) => {
          e.preventDefault();
          const cIdxStr = opt.getAttribute('data-cidx');
          if (cIdxStr === null || cIdxStr === '') {
            delete targetAdj.selectedSwap;
            delete targetAdj.selectedSwapProduct;
            delete targetAdj.postTaxonomy;
            if (targetAdj.type === 'optional_swap') targetAdj.active = false;
            inp.value = '';
          } else {
            const candidate = cands[parseInt(cIdxStr, 10)];
            if (candidate) {
              targetAdj.selectedSwap = candidate;
              targetAdj.selectedSwapProduct = candidate.productId || candidate.productName;
              targetAdj.swapTo = candidate.productName || candidate.rootItem || targetAdj.swapTo;
              targetAdj.active = true;
              targetAdj.postTaxonomy = {
                ingredientId: candidate.ingredientId || null,
                subtypeId: candidate.subtypeId || null,
                categoryId: candidate.categoryId || null,
                category: candidate.category,
                rootItem: candidate.rootItem,
                subtype: candidate.subtype
              };
              inp.value = candidate.label;
            }
          }
          dd.style.display = 'none';
          const cb = wrap.querySelector(`.enh-adj-cb[data-adj-id="${adjId}"]`);
          if (cb) cb.checked = targetAdj.active;
          recomputeModalPredictedScore(wrap, activeRoute);
        };
      });
    };
    inp.onfocus = () => renderSwapDd(inp.value);
    inp.oninput = () => renderSwapDd(inp.value);
    inp.onblur = () => setTimeout(() => { dd.style.display = 'none'; }, 150);
  });

  // Wire Custom Source Ingredient Searchable Autocomplete (replaces native <select>)
  const customSearchInput = wrap.querySelector('#enh-custom-search-product');
  const customDropdown = wrap.querySelector('#enh-custom-product-dropdown');
  const sourceIngInput = wrap.querySelector('#enh-custom-source-ing');
  const sourceIngDropdown = wrap.querySelector('#enh-custom-source-dropdown');

  if (sourceIngInput && sourceIngDropdown) {
    const renderSourceDd = (q = '') => {
      const matched = origIngredients.filter(i => !q.trim() || matchesSearchQuery(i.name || '', q));
      sourceIngDropdown.innerHTML = matched.map((i, idx) => `
        <div class="enh-src-opt" data-idx="${idx}" style="padding:7px 10px;font-size:12px;cursor:pointer;border-bottom:1px solid var(--border,#eee);color:var(--text,#1c1917);">
          <strong>${escapeHtml(i.name)}</strong> <span style="font-size:11px;color:var(--text2,#666);">(${escapeHtml(i.qty || 1)}${escapeHtml(i.unit || 'g')})</span>
        </div>
      `).join('');
      sourceIngDropdown.style.display = matched.length ? 'block' : 'none';
      sourceIngDropdown.querySelectorAll('.enh-src-opt').forEach(opt => {
        opt.onmousedown = (e) => {
          e.preventDefault();
          const chosen = matched[parseInt(opt.getAttribute('data-idx'), 10)];
          if (chosen) {
            sourceIngInput.value = chosen.name || '';
            sourceIngInput.setAttribute('data-qty', String(chosen.qty || 1));
            sourceIngInput.setAttribute('data-unit', String(chosen.unit || 'g'));
          }
          sourceIngDropdown.style.display = 'none';
        };
      });
    };
    sourceIngInput.onfocus = () => renderSourceDd(sourceIngInput.value);
    sourceIngInput.oninput = () => renderSourceDd(sourceIngInput.value);
    sourceIngInput.onblur = () => setTimeout(() => { sourceIngDropdown.style.display = 'none'; }, 150);
  }

  if (customSearchInput && customDropdown) {
    const storeState = getState() || {};
    const allIngredients = storeState.ingredients || storeState.rootItems || [];
    const categoryNames = Array.from(new Set([
      ...(Array.isArray(storeState.categories) ? storeState.categories : []),
      ...allIngredients.map(i => i?.category || i?.cat).filter(Boolean)
    ])).sort();

    const taxonomyEntries = [];
    allIngredients.forEach(ing => {
      if (!ing || !ing.id) return;
      const catName = ing.category || ing.cat || 'Pantry';
      taxonomyEntries.push({
        key: `root:${ing.id}`,
        kind: 'root',
        badge: 'Root Item',
        name: ing.name || 'Unnamed',
        subtitle: catName,
        searchBlob: `${ing.name || ''} ${catName} ${(ing.aliases || []).join(' ')}`,
        postTaxonomy: {
          ingredientId: ing.id,
          subtypeId: null,
          subtype: null,
          category: catName,
          categoryId: null,
          isCategoryDefault: false
        }
      });
      (ing.subtypes || []).forEach(sub => {
        if (!sub || !sub.id) return;
        taxonomyEntries.push({
          key: `sub:${sub.id}`,
          kind: 'subtype',
          badge: 'Sub-type',
          name: `${ing.name} — ${sub.name}`,
          subtitle: catName,
          searchBlob: `${ing.name || ''} ${sub.name || ''} ${catName} ${(sub.aliases || []).join(' ')}`,
          postTaxonomy: {
            ingredientId: ing.id,
            subtypeId: sub.id,
            subtype: sub.name,
            category: catName,
            categoryId: null,
            isCategoryDefault: false
          }
        });
      });
    });
    categoryNames.forEach(catName => {
      taxonomyEntries.push({
        key: `cat:${catName}`,
        kind: 'category',
        badge: 'Category',
        name: catName,
        subtitle: 'Any best-fit product in category',
        searchBlob: catName,
        postTaxonomy: {
          ingredientId: null,
          subtypeId: null,
          subtype: null,
          category: catName,
          categoryId: catName,
          isCategoryDefault: true
        }
      });
    });

    const renderCustomTaxonomyDropdown = (query) => {
      const q = (query || '').trim();
      const matched = taxonomyEntries
        .filter(entry => !q || matchesSearchQuery(q, entry.searchBlob))
        .slice(0, 18);

      if (!matched.length) {
        customDropdown.innerHTML = `<div style="padding:10px;font-size:12px;color:var(--text2,#78716c);text-align:center;">No matching categories, root items, or sub-types found.</div>`;
        customDropdown.style.display = 'block';
        return;
      }

      customDropdown.innerHTML = matched.map(entry => {
        const badgeBg = entry.kind === 'subtype' ? '#4f46e5' : (entry.kind === 'root' ? '#10b981' : '#d97706');
        return `
          <div class="enh-custom-prod-opt" data-tax-key="${escapeAttr(entry.key)}" style="padding:7px 10px;font-size:12px;cursor:pointer;border-bottom:1px solid rgba(0,0,0,0.04);display:flex;align-items:center;justify-content:space-between;gap:6px;">
            <div>
              <strong style="color:var(--text,#1c1917);">${escapeHtml(entry.name)}</strong>
              <span class="badge" style="background:${badgeBg};color:#fff;font-size:9.5px;padding:1px 5px;border-radius:4px;margin-left:5px;">${escapeHtml(entry.badge)}</span>
              <div style="font-size:10.5px;color:var(--text2,#78716c);">${escapeHtml(entry.subtitle)}</div>
            </div>
          </div>
        `;
      }).join('');
      customDropdown.style.display = 'block';

      customDropdown.querySelectorAll('.enh-custom-prod-opt').forEach(opt => {
        opt.onclick = () => {
          const taxKey = opt.getAttribute('data-tax-key');
          const entry = taxonomyEntries.find(e => e.key === taxKey);
          if (!entry) return;

          const sourceName = sourceIngInput?.value?.trim() || origIngredients[0]?.name || 'Ingredient';
          const sourceQty = Number(sourceIngInput?.getAttribute('data-qty')) || 100;
          const sourceUnit = sourceIngInput?.getAttribute('data-unit') || 'g';

          const newAdj = {
            id: `custom_swap_${Date.now()}`,
            type: 'swap',
            active: true,
            isCustom: true,
            ingredientName: sourceName,
            swapTo: entry.name,
            selectedSwap: {
              ...entry.postTaxonomy,
              name: entry.name
            },
            proposedQty: sourceQty,
            unit: sourceUnit,
            postTaxonomy: { ...entry.postTaxonomy },
            label: `Custom Swap (${entry.badge}): ${sourceName} ➔ ${entry.name}`,
            detail: `Substitute ${sourceQty}${sourceUnit} of ${sourceName} with ${entry.name}`
          };

          if (!activeRoute.adjustments) activeRoute.adjustments = [];
          activeRoute.adjustments.push(newAdj);
          customDropdown.style.display = 'none';
          customSearchInput.value = '';

          renderEnhancementModalContent(wrap, plan);
        };
      });
    };

    customSearchInput.onfocus = () => renderCustomTaxonomyDropdown(customSearchInput.value);
    customSearchInput.oninput = () => renderCustomTaxonomyDropdown(customSearchInput.value);
  }

  // Wire Apply Button (strictly builds payload from active adjustments)
  const btnApply = wrap.querySelector('#btn-apply-enh');
  if (btnApply) {
    btnApply.onclick = () => {
      closeEnhancementModal();
      // Persist chosen swaps to household swap memory
      const chosenSwaps = (activeRoute.adjustments || []).filter(a => a.selectedSwap && a.active !== false);
      chosenSwaps.forEach(a => {
        const ingKey = String(a.ingredientName || '').toLowerCase().trim().replace(/[^a-z0-9]/g, '_');
        if (!ingKey) return;
        const swapData = {
          originalName: a.ingredientName || '',
          ...(a.selectedSwap.ingredientId ? { preferredIngredientId: a.selectedSwap.ingredientId } : {}),
          ...(a.selectedSwap.subtypeId ? { preferredSubtypeId: a.selectedSwap.subtypeId } : {}),
          ...(a.selectedSwap.subtype ? { preferredSubtype: a.selectedSwap.subtype } : {}),
          ...(a.selectedSwap.categoryId ? { preferredCategoryId: a.selectedSwap.categoryId } : {}),
          ...(a.selectedSwap.category ? { preferredCategory: a.selectedSwap.category } : {}),
          ...(a.selectedSwap.name || a.selectedSwap.productName ? { preferredName: a.selectedSwap.name || a.selectedSwap.productName } : {})
        };
        saveHouseholdSwapPreference(ingKey, swapData).catch(err => {
          console.warn('[RecipeEnhancement] Failed to save swap preference:', err);
        });
      });

      if ((activeRoute.noForkNeeded || plan.noForkNeeded) && (!activeRoute.adjustments || activeRoute.adjustments.length === 0)) {
        if (typeof window !== 'undefined' && typeof window.showPlatePlanToast === 'function') {
          window.showPlatePlanToast('✨ Already 85%+ with optimal pantry products — no Enhanced fork needed.');
        }
        return;
      }

      const liveData = buildLiveEnhancedRecipe(activeRoute, plan.originalRecipe);
      const finalPayload = liveData?.livePayload || activeRoute.enhancedRecipePayload || plan.enhancedRecipePayload;

      if (finalPayload && typeof currentOnApply === 'function') {
        currentOnApply(finalPayload);
      }
    };
  }
}

function recomputeModalPredictedScore(wrap, route) {
  const liveData = buildLiveEnhancedRecipe(route, currentPlan?.originalRecipe || route.originalRecipe);
  if (!liveData) return;

  const newScore = liveData.liveScore;
  const newMeta = getFitScoreTierMeta(newScore);

  const badgeElem = wrap.querySelector('#enh-pred-badge');
  const scoreElem = wrap.querySelector('#enh-pred-score');
  const tierLabelElem = wrap.querySelector('#enh-pred-tier-label');
  if (badgeElem && scoreElem) {
    scoreElem.textContent = newScore;
    badgeElem.className = `badge ${newMeta.tier}`;
    badgeElem.style.background = newMeta.bg;
    badgeElem.style.color = newMeta.text;
    badgeElem.style.borderColor = newMeta.border;
    if (tierLabelElem) tierLabelElem.textContent = newMeta.label;
  }

  // Update dynamic row labels & tags for each adjustment
  (route.adjustments || []).forEach(adj => {
    const labelEl = wrap.querySelector(`.enh-adj-label[data-adj-id="${adj.id}"]`);
    if (labelEl && adj.type === 'quantity') {
      const verb = adj.label?.includes('Boost') ? 'Boost lean protein' : (adj.label?.includes('Reduce') ? 'Reduce portion' : 'Adjust volume');
      labelEl.textContent = `${verb}: ${adj.originalQty || ''}${adj.unit || 'g'} ➔ ${adj.proposedQty}${adj.unit || 'g'} ${adj.ingredientName}`;
    }
    const tagEl = wrap.querySelector(`.enh-adj-tag[data-adj-id="${adj.id}"]`);
    if (tagEl && adj.type === 'quantity' && adj.originalQty) {
      if (adj.deltaProt) {
        const estProt = Math.round((adj.deltaProt * (adj.proposedQty / adj.originalQty)) * 10) / 10;
        tagEl.textContent = `${estProt >= 0 ? '+' : ''}${estProt}g prot`;
      }
    }
    const detailEl = wrap.querySelector(`.enh-adj-detail[data-adj-id="${adj.id}"]`);
    if (detailEl && adj.type === 'quantity' && adj.originalQty) {
      if (adj.deltaProt) {
        const estProt = Math.round((adj.deltaProt * (adj.proposedQty / adj.originalQty)) * 10) / 10;
        detailEl.textContent = `Adjusts to ${adj.proposedQty}${adj.unit || 'g'} to deliver ${estProt >= 0 ? '+' : ''}${estProt}g protein.`;
      }
    }
  });

  const impactElem = wrap.querySelector('#enh-impact-text');
  if (impactElem) {
    const parts = [];
    if (liveData.deltaKcalTotal !== 0) parts.push(`🔥 ${liveData.deltaKcalTotal > 0 ? '+' : ''}${liveData.deltaKcalTotal} kcal`);
    if (liveData.deltaProtTotal !== 0) parts.push(`💪 ${liveData.deltaProtTotal > 0 ? '+' : ''}${liveData.deltaProtTotal}g protein`);
    impactElem.textContent = parts.join('   ') || 'Optimal match reached';
  }

  const kcalElem = wrap.querySelector('#enh-macro-kcal');
  const protElem = wrap.querySelector('#enh-macro-prot');
  const carbElem = wrap.querySelector('#enh-macro-carb');
  const fatElem = wrap.querySelector('#enh-macro-fat');
  if (kcalElem) kcalElem.textContent = `🔥 ${liveData.liveMacros.calories} kcal`;
  if (protElem) protElem.textContent = `💪 ${liveData.liveMacros.protein}g prot`;
  if (carbElem) carbElem.textContent = `🌾 ${liveData.liveMacros.carbs}g carbs`;
  if (fatElem) fatElem.textContent = `🥑 ${liveData.liveMacros.fat}g fat`;
}

if (typeof window !== 'undefined') {
  window.openEnhancementModal = openEnhancementModal;
  window.closeEnhancementModal = closeEnhancementModal;
}
