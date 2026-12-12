/**
 * src/services/RecipeDetailModalService.js (v3.31.18)
 * ES6 Recipe Detail Modal Coordinator & Lifecycle Manager.
 * Orchestrates recipe inspection, calorie-driven portion scaling, enhanced variant switching,
 * and live HSL Lerp fit score badge generation with zero layout shifts.
 */

import { renderRecipeDetailModalContent, formatRecipeIngredientRow, renderRecipeIngredientsListHTML } from '../components/recipe/RecipeDetailModalUI.js';
import { isRecipeVariantFavourite } from '../views/RecipeVaultView.js';
import { calculateMealFitScore, getFitScoreTierMeta, extractRecipeMacros } from '../utils/fitScoreCalculator.js';
import { resolveMealSplitPercentages } from '../utils/nutritionCalculator.js';
import { getState, setRecipes, updateRecipeInStore } from '../store/store.js';
import { resolveHouseholdProfileTargets } from '../store/coreState.js';
import { normalizeMethodSteps } from '../utils/stringUtils.js';
import { solveOptimalRecipeProducts, buildRecipeLineKeys } from './RecipeProductSolver.js';
import { resolveSwapWeightOrVolume } from './UnitConversionService.js';
import { extractSlotProductOverrides } from './MealPlanGeneratorService.js';
import { openEnhancementModal } from '../components/recipe/RecipeEnhancementModalUI.js';
import { saveRecipe } from './HouseholdRepository.js';

let previewState = {
  recipe: null,
  instanceId: null,
  dayKey: null,
  currentTab: 'original',
  servingMode: 'both',
  mealType: 'all',
  targetServes: 2,
  singleServes: 1
};

export function closeRecipePreview() {
  const modalWrap = document.getElementById('view-modal-wrap');
  if (modalWrap) {
    modalWrap.classList.remove('open');
  }
  previewState.recipe = null;
  if (typeof window !== 'undefined') {
    window.previewBaseRecipe = null;
  }
}

export function switchViewTab(tabKey = 'original') {
  previewState.currentTab = tabKey;
  if (typeof window !== 'undefined') {
    window.currentViewTab = tabKey;
  }
  renderRecipePreview();
}

export function switchPreviewServingMode(mode = 'both') {
  previewState.servingMode = mode;
  renderRecipePreview();
}

function computeRecipeScaleMultiplier(activeR, mode, targetServes = 2, singleServes = 1) {
  const baseServes = Number(activeR.serves ?? activeR.servings ?? 2) || 2;
  const targetServings = Number(targetServes) || baseServes;
  const single = Number(singleServes) || 1;

  if (mode === 'elliott' || mode === 'e' || mode === 'chloe' || mode === 'c') {
    const state = (typeof window !== 'undefined' ? getState() : {}) || {};
    const userPrefs = state.preferences || state.userPrefs || {};
    const resolvedTargets = resolveHouseholdProfileTargets(userPrefs);
    const eDaily = resolvedTargets.elliott.dailyKcal;
    const cDaily = resolvedTargets.chloe.dailyKcal;

    const resolvedMealType = (previewState.mealType && previewState.mealType !== 'all')
      ? previewState.mealType
      : (activeR.types?.[0] || activeR.type || 'dinner');
    const mealType = String(resolvedMealType).toLowerCase();
    const eSplits = typeof resolveMealSplitPercentages === 'function' ? resolveMealSplitPercentages(userPrefs, 'elliott').calories : { breakfast: 25, lunch: 30, snacking: 10, dinner: 35 };
    const cSplits = typeof resolveMealSplitPercentages === 'function' ? resolveMealSplitPercentages(userPrefs, 'chloe').calories : { breakfast: 25, lunch: 30, snacking: 10, dinner: 35 };
    const ePct = Number(eSplits[mealType] ?? eSplits.dinner ?? 35) / 100;
    const cPct = Number(cSplits[mealType] ?? cSplits.dinner ?? 35) / 100;

    const eMealTarget = eDaily * ePct;
    const cMealTarget = cDaily * cPct;
    const totalKcalBudget = eMealTarget + cMealTarget;
    const eShare = totalKcalBudget > 0 ? (eMealTarget / totalKcalBudget) : 0.5;
    const cShare = totalKcalBudget > 0 ? (cMealTarget / totalKcalBudget) : 0.41;

    const splitRatio = (mode === 'elliott' || mode === 'e') ? eShare : cShare;
    return (splitRatio * 2 / baseServes) * single;
  }

  // When "Shared (2)" is selected, the multiplier should strictly be (targetServings / baselineServings).
  return targetServings / baseServes;
}

export function updateRecipePreviewScale(val) {
  const parsed = parseInt(val, 10);
  if (!isNaN(parsed) && parsed > 0) {
    previewState.targetServes = parsed;
    // Update ingredients DOM list directly without wiping modalContent to preserve input focus
    const ingListEl = document.getElementById('recipe-modal-ingredients-list');
    if (ingListEl && previewState.recipe) {
      const r = previewState.recipe;
      const isEnh = previewState.currentTab === 'enhanced' && !!r.enhanced;
      const activeR = isEnh ? { ...r, ...r.enhanced, ingredients: r.enhanced.ingredients || r.ingredients } : r;
      const scaleMultiplier = computeRecipeScaleMultiplier(activeR, previewState.servingMode, previewState.targetServes, previewState.singleServes);
      const rawIngs = activeR.ingredients || activeR.parsedIngredients || activeR.rawIngredients || r.ingredients || [];
      const ingredients = previewState.displayIngredients || (Array.isArray(rawIngs) ? rawIngs : Object.values(rawIngs));
      const sections = previewState.displaySections || (Array.isArray(activeR.ingredientSections) && activeR.ingredientSections.length > 0 ? activeR.ingredientSections : (r.ingredientSections || []));
      const state = (typeof window !== 'undefined' ? getState() : {}) || {};
      ingListEl.innerHTML = renderRecipeIngredientsListHTML(ingredients, state, scaleMultiplier, sections, previewState.solveContext || null);
    } else {
      renderRecipePreview();
    }
  }
}

export function updateSinglePersonServes(val, person = 'elliott') {
  const parsed = parseInt(val, 10);
  if (!isNaN(parsed) && parsed > 0) {
    previewState.singleServes = parsed;
    previewState.servingMode = person;
    const ingListEl = document.getElementById('recipe-modal-ingredients-list');
    if (ingListEl && previewState.recipe) {
      const r = previewState.recipe;
      const isEnh = previewState.currentTab === 'enhanced' && !!r.enhanced;
      const activeR = isEnh ? { ...r, ...r.enhanced, ingredients: r.enhanced.ingredients || r.ingredients } : r;
      const state = (typeof window !== 'undefined' ? getState() : {}) || {};
      const scaleMultiplier = computeRecipeScaleMultiplier(activeR, person, previewState.targetServes, previewState.singleServes);
      const rawIngs = activeR.ingredients || activeR.parsedIngredients || activeR.rawIngredients || r.ingredients || [];
      const ingredients = previewState.displayIngredients || (Array.isArray(rawIngs) ? rawIngs : Object.values(rawIngs));
      const sections = previewState.displaySections || (Array.isArray(activeR.ingredientSections) && activeR.ingredientSections.length > 0 ? activeR.ingredientSections : (r.ingredientSections || []));
      ingListEl.innerHTML = renderRecipeIngredientsListHTML(ingredients, state, scaleMultiplier, sections, previewState.solveContext || null);
    } else {
      renderRecipePreview();
    }
  }
}

function renderComparisonBadge(actual, target) {
  if (!target || target <= 0) return '';
  const diff = actual - target;
  const pctDiff = Math.round((diff / target) * 100);
  const isNear = Math.abs(pctDiff) <= 10;
  const isOver = pctDiff > 10;

  let bg = 'rgba(16,185,129,0.12)';
  let color = '#059669';
  let label = 'On Target';

  if (isOver) {
    bg = 'rgba(239,68,68,0.12)';
    color = '#dc2626';
    label = `+${Math.abs(pctDiff)}%`;
  } else if (!isNear) {
    bg = 'rgba(245,158,11,0.12)';
    color = '#d97706';
    label = `${pctDiff}%`;
  }

  return `<span style="font-size:10px;font-weight:700;padding:2px 6px;border-radius:4px;background:${bg};color:${color};line-height:1">${label}</span>`;
}

export function formatRecipeSourceHTML(r) {
  if (!r || typeof r !== 'object') return '';
  const esc = (str) => String(str ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const srcType = String(r.sourceType || '').toLowerCase();
  const srcUrl = String(r.sourceUrl || '').trim();
  const srcBook = String(r.sourceBook || '').trim();
  const srcPage = String(r.sourcePage || '').trim();
  const legacySource = String(r.source || r.url || '').trim();

  if (srcType === 'online' || (!srcType && /^https?:\/\//i.test(srcUrl || legacySource))) {
    const url = srcUrl || legacySource;
    if (!url) return '';
    const href = /^https?:\/\//i.test(url) ? url : `https://${url}`;
    return `<span>🌐 Source: <a href="${esc(href)}" target="_blank" rel="noopener noreferrer" style="color:var(--primary,#4f46e5);text-decoration:underline;">${esc(url)}</a></span>`;
  }
  if (srcType === 'book' || srcBook) {
    const bookText = [srcBook, srcPage ? `p. ${srcPage}` : ''].filter(Boolean).join(', ');
    if (!bookText) return '';
    return `<span>📖 Source: <strong>${esc(bookText)}</strong></span>`;
  }
  if (legacySource) {
    return `<span>📌 Source: ${esc(legacySource)}</span>`;
  }
  return '';
}

export function renderRecipePreview() {
  const modalContent = document.getElementById('view-modal-content');
  if (!modalContent || !previewState.recipe) return;

  const r = previewState.recipe;
  const isEnh = previewState.currentTab === 'enhanced' && !!r.enhanced;
  const hasEnh = Boolean(r.enhanced || (r.variants && r.variants.enhanced));
  const activeR = isEnh 
    ? { ...r, ...r.enhanced, ingredients: r.enhanced.ingredients || r.ingredients }
    : r;

  const isFav = isRecipeVariantFavourite(r.id, previewState.currentTab);
  const types = r.types || [r.type || 'dinner'];
  const baseServes = Number(activeR?.serves || activeR?.servings || r?.serves || r?.servings || 2) || 2;

  const state = (typeof window !== 'undefined' ? getState() : {}) || {};
  const activeProfile = previewState.servingMode === 'both' ? 'everyone' : previewState.servingMode;
  const hasSlotContext = Boolean(previewState.instanceId || previewState.dayKey);
  const slotMealKey = (previewState.mealType && previewState.mealType !== 'all') ? previewState.mealType : (types[0] || 'dinner');
  const slotCandidateIds = !hasSlotContext ? [] : (
    activeProfile === 'elliott'
      ? [previewState.instanceId, previewState.dayKey ? `${previewState.dayKey}_${slotMealKey}E` : null, previewState.dayKey ? `${previewState.dayKey}_${slotMealKey}_E` : null].filter(Boolean)
      : (activeProfile === 'chloe'
        ? [previewState.instanceId, previewState.dayKey ? `${previewState.dayKey}_${slotMealKey}C` : null, previewState.dayKey ? `${previewState.dayKey}_${slotMealKey}_C` : null].filter(Boolean)
        : [
            previewState.instanceId,
            previewState.dayKey ? `${previewState.dayKey}_${slotMealKey}E` : null,
            previewState.dayKey ? `${previewState.dayKey}_${slotMealKey}C` : null,
            previewState.dayKey ? `${previewState.dayKey}_${slotMealKey}` : null
          ].filter(Boolean))
  );
  const planOverrides = (hasSlotContext && state.currentPlan)
    ? extractSlotProductOverrides(state.currentPlan, slotCandidateIds)
    : null;

  // 1. Calculate Universal Fit Score & Dynamic Macros first (picks best eligible mealType when 'all')
  const fitResult = typeof calculateMealFitScore === 'function' ? calculateMealFitScore(r, previewState.mealType || 'all', {
    activeProfile,
    variant: isEnh ? 'enhanced' : 'original',
    portionScaled: true,
    ...(planOverrides ? { productOverrides: planOverrides } : {})
  }) : null;
  const mealType = fitResult?.mealType || types[0] || 'dinner';

  // Multiplier for ingredients
  const scaleMultiplier = computeRecipeScaleMultiplier(activeR, previewState.servingMode, previewState.targetServes, previewState.singleServes);

  // Render ingredients list handling all schema variations & sections
  const rawIngs = activeR.ingredients || activeR.parsedIngredients || activeR.rawIngredients ||
                  r.ingredients || r.parsedIngredients || r.rawIngredients || [];
  const ingredients = Array.isArray(rawIngs) ? rawIngs : (typeof rawIngs === 'object' ? Object.values(rawIngs) : []);
  const sections = Array.isArray(activeR.ingredientSections) && activeR.ingredientSections.length > 0
    ? activeR.ingredientSections
    : (Array.isArray(r.ingredientSections) && r.ingredientSections.length > 0 ? r.ingredientSections : []);

  const flatForSolve = sections.length > 0 ? sections.flatMap(s => s?.ingredients || []) : ingredients;
  const solvedResult = (Array.isArray(state.products) && state.products.length > 0)
    ? solveOptimalRecipeProducts(r, {
        variant: isEnh ? 'enhanced' : 'original',
        mealType,
        activeProfile,
        products: state.products,
        ingredients: (Array.isArray(state.rootItems) && state.rootItems.length > 0) ? state.rootItems : (state.ingredients || []),
        preferences: state.preferences || state.userPrefs || state.settings || {},
        ...(planOverrides ? { productOverrides: planOverrides } : {})
      })
    : null;
  const lineKeys = buildRecipeLineKeys(flatForSolve);
  const solveContext = solvedResult
    ? { solvedResult, lineKeys, manualOverrides: planOverrides }
    : null;
  previewState.solveContext = solveContext;

  // For temporary planned meal views, reflect weight/volume conversion on swapped count-based lines
  const applyPlannedSwapDisplayQty = (ing, idx) => {
    if (!ing || typeof ing !== 'object' || !planOverrides) return ing;
    const lk = lineKeys[idx];
    const subId = ing.subtypeId || ing.subTypeId || null;
    const ingId = ing.ingredientId || ing.groupId || null;
    const lookupKeys = subId ? [lk, subId].filter(Boolean).map(String) : [lk, ingId, ing.name].filter(Boolean).map(String);
    let matchedOv = null;
    for (const k of lookupKeys) {
      if (planOverrides[k] && typeof planOverrides[k] === 'object' && planOverrides[k].convertToWeightVolume) {
        matchedOv = planOverrides[k];
        break;
      }
    }
    if (!matchedOv) return ing;
    const targetProd = solvedResult?.selections?.get(lk) || null;
    const converted = resolveSwapWeightOrVolume({
      qty: ing.qty ?? ing.quantity ?? ing.amount ?? 1,
      unit: ing.unit || 'qty',
      ingredientName: ing.name || ing.raw || '',
      sourceItemWeightG: matchedOv.sourceItemWeightG || 0,
      targetProduct: targetProd
    });
    if (!converted.converted || !(converted.qty > 0)) return ing;
    return { ...ing, qty: converted.qty, amount: converted.qty, unit: converted.unit };
  };

  let displayIngredients = ingredients;
  let displaySections = sections;
  if (planOverrides) {
    if (sections.length > 0) {
      let flatIdx = 0;
      displaySections = sections.map(sec => ({
        ...sec,
        ingredients: (sec?.ingredients || []).map(ing => applyPlannedSwapDisplayQty(ing, flatIdx++))
      }));
      displayIngredients = displaySections.flatMap(s => s.ingredients || []);
    } else {
      displayIngredients = ingredients.map((ing, idx) => applyPlannedSwapDisplayQty(ing, idx));
    }
  }

  previewState.displayIngredients = displayIngredients;
  previewState.displaySections = displaySections;

  const ingredientsHtml = renderRecipeIngredientsListHTML(displayIngredients, state, scaleMultiplier, displaySections, solveContext);

  // Render method steps
  const steps = normalizeMethodSteps(activeR, r);
  const methodHtml = steps.length ? `
    <div class="recipe-view-method-list" style="display:flex;flex-direction:column;gap:10px">
      ${steps.map((st, i) => {
        const text = typeof st === 'string' ? st : (st.instruction || st.text || JSON.stringify(st));
        return `
          <div class="recipe-method-step-card">
            <span class="step-num">${i + 1}</span>
            <div>${text}</div>
          </div>
        `;
      }).join('')}
    </div>
  ` : '<div style="color:var(--text3);font-size:13px">No method steps specified.</div>';

  // 2. Extract live summed macros & targets directly from universal fitResult (zero hardcoded fallbacks)
  const eMealTargetKcal = Math.round(fitResult?.details?.elliott?.kcalTarget || 0);
  const cMealTargetKcal = Math.round(fitResult?.details?.chloe?.kcalTarget || 0);
  const eMealTargetProt = Math.round(fitResult?.details?.elliott?.proteinTarget || 0);
  const cMealTargetProt = Math.round(fitResult?.details?.chloe?.proteinTarget || 0);

  const totalKcalBudget = eMealTargetKcal + cMealTargetKcal;
  const eShare = totalKcalBudget > 0 ? (eMealTargetKcal / totalKcalBudget) : 0.5;
  const cShare = totalKcalBudget > 0 ? (cMealTargetKcal / totalKcalBudget) : 0.5;
  const eSharePct = Math.round(eShare * 100), cSharePct = Math.round(cShare * 100);

  const singleKcalE = Math.round(fitResult?.details?.elliott?.recipeKcal || 0);
  const singleProtE = Math.round(fitResult?.details?.elliott?.recipeProtein || 0);
  const singleKcalC = Math.round(fitResult?.details?.chloe?.recipeKcal || 0);
  const singleProtC = Math.round(fitResult?.details?.chloe?.recipeProtein || 0);

  const kcalDiffE = singleKcalE - eMealTargetKcal, protDiffE = singleProtE - eMealTargetProt;
  const kcalDiffC = singleKcalC - cMealTargetKcal, protDiffC = singleProtC - cMealTargetProt;
  const eKcal = singleKcalE, cKcal = singleKcalC, eProt = singleProtE, cProt = singleProtC;

  const fitScore = Math.round(Number(fitResult?.score) || 0);
  const meta = typeof getFitScoreTierMeta === 'function' ? getFitScoreTierMeta(fitScore) : { tier: 'red', icon: '🔴', label: 'Poor Match', color: 'var(--system-red)', bg: 'var(--badge-red-bg)', text: 'var(--badge-red-text)', border: 'var(--badge-red-border)' };
  const fitPillHtml = `<span class="badge ${meta.tier}" style="background:${meta.bg};color:${meta.text};border:1px solid ${meta.border}">${meta.icon} ${fitScore}% - ${meta.label}</span>`;

  const renderMacroBadge = (type, diff) => {
    const isKcal = type === 'kcal';
    // Calories: Negative/Zero is Good (Green), Positive is Bad (Red)
    // Protein: Positive/Zero is Good (Green), Negative is Bad (Red)
    const isGood = isKcal ? diff <= 0 : diff >= 0;
    const sign = diff > 0 ? '+' : '';
    const bg = isGood ? 'var(--badge-green-bg)' : 'var(--badge-red-bg)';
    const color = isGood ? 'var(--badge-green-text)' : 'var(--badge-red-text)';
    const border = isGood ? 'var(--badge-green-border)' : 'var(--badge-red-border)';
    return `<span style="display:inline-flex; align-items:center; justify-content:center; padding: 2px 6px; border-radius: 6px; background: ${bg}; color: ${color}; border: 1px solid ${border}; font-size: 10px; font-weight: 800; margin-left: 4px; box-shadow: 0 1px 2px rgba(0,0,0,0.05);">${sign}${diff}${isKcal ? '' : 'g'}</span>`;
  };

  const macroSplitHtml = `
    <div style="display: flex; flex-direction: column; gap: 6px; width: 100%;">
      <div style="display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 6px; padding: 4px 8px; border-radius: 6px; background: var(--surface, #fff); border: 1px solid var(--border, #e7e5e4); font-size: 11.5px;">
        <span style="font-weight:700; white-space: nowrap;">👤 Elliott (${eSharePct}%):</span>
        <div style="display: inline-flex; align-items: center; gap: 8px; white-space: nowrap;">
          <span style="white-space: nowrap;">🔥 <strong>${singleKcalE} kcal</strong> ${renderMacroBadge('kcal', kcalDiffE)}</span>
          <span style="white-space: nowrap;">💪 <strong>${singleProtE}g</strong> ${renderMacroBadge('prot', protDiffE)}</span>
        </div>
      </div>

      <div style="display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 6px; padding: 4px 8px; border-radius: 6px; background: var(--surface, #fff); border: 1px solid var(--border, #e7e5e4); font-size: 11.5px;">
        <span style="font-weight:700; white-space: nowrap;">👤 Chloe (${cSharePct}%):</span>
        <div style="display: inline-flex; align-items: center; gap: 8px; white-space: nowrap;">
          <span style="white-space: nowrap;">🔥 <strong>${singleKcalC} kcal</strong> ${renderMacroBadge('kcal', kcalDiffC)}</span>
          <span style="white-space: nowrap;">💪 <strong>${singleProtC}g</strong> ${renderMacroBadge('prot', protDiffC)}</span>
        </div>
      </div>
    </div>
  `;

  const sourceHtml = formatRecipeSourceHTML(activeR) || formatRecipeSourceHTML(r);

  modalContent.innerHTML = renderRecipeDetailModalContent({
    r,
    recipe: activeR,
    activeR,
    hasEnh,
    hasEnhanced: hasEnh,
    isEnh,
    isFav,
    isFavourite: isFav,
    variantTab: previewState.currentTab,
    servingMode: previewState.servingMode,
    targetServes: previewState.targetServes,
    singleServes: previewState.singleServes,
    mealType,
    baseServes,
    sourceHtml,
    notes: String(activeR.notes ?? r.notes ?? '').trim(),
    ingredientsHtml,
    methodHtml,
    macroSplitHtml,
    macroCardsHtml: macroSplitHtml,
    fitPillHtml,
    fitBadgeHtml: fitPillHtml,
    eKcal,
    cKcal,
    eProt,
    cProt,
    eSharePct,
    cSharePct,
    eTargetKcal: eMealTargetKcal,
    cTargetKcal: cMealTargetKcal,
    eTargetProt: eMealTargetProt,
    cTargetProt: cMealTargetProt
  });

  const modalWrap = document.getElementById('view-modal-wrap');
  if (modalWrap) {
    modalWrap.classList.add('open');
  }
}

export function openRecipePreview(recipeId, instanceOrTab = 'original', variantArg = null, targetPerson = null, mealTypeOverride = null, targetServesOverride = null, dayKeyOverride = null) {
  const state = (typeof window !== 'undefined' ? getState() : {}) || {};
  const recipes = Array.isArray(state.recipes) ? state.recipes : [];
  const found = recipes.find(rec => String(rec.id) === String(recipeId));
  if (!found) return;

  const isTwoArgVariant = (instanceOrTab === 'original' || instanceOrTab === 'enhanced') && !variantArg;
  const resolvedVariant = variantArg === 'enhanced' || (isTwoArgVariant && instanceOrTab === 'enhanced') ? 'enhanced' : 'original';
  const resolvedInstanceId = isTwoArgVariant ? null : (instanceOrTab || null);
  const normPerson = String(targetPerson || '').toLowerCase();
  const resolvedServingMode = (normPerson === 'elliott' || normPerson === 'e') ? 'elliott'
    : ((normPerson === 'chloe' || normPerson === 'c') ? 'chloe' : 'both');
  const parsedOverrideServes = Number(targetServesOverride);

  previewState.recipe = found;
  previewState.instanceId = resolvedInstanceId;
  previewState.dayKey = dayKeyOverride || null;
  previewState.currentTab = resolvedVariant;
  previewState.servingMode = resolvedServingMode;
  previewState.mealType = mealTypeOverride || 'all';
  previewState.targetServes = (Number.isFinite(parsedOverrideServes) && parsedOverrideServes > 0)
    ? parsedOverrideServes
    : (Number(found.serves ?? 2) || 2);
  previewState.singleServes = 1;

  if (typeof window !== 'undefined') {
    window.previewBaseRecipe = found;
    window.currentViewTab = resolvedVariant;
  }

  renderRecipePreview();
}

export function openRecipeModal(recipeId, instanceId, variant, targetPerson, mealTypeOverride, targetServesOverride, dayKeyOverride = null) {
  return openRecipePreview(recipeId, instanceId, variant || 'original', targetPerson, mealTypeOverride, targetServesOverride, dayKeyOverride);
}
export const viewRecipe = openRecipePreview;

export async function openEnhanceRecipeModalForCurrent(recipeId) {
  const state = (typeof window !== 'undefined' ? getState() : {}) || {};
  const recipes = Array.isArray(state.recipes) ? state.recipes : [];
  const found = recipes.find(rec => String(rec.id) === String(recipeId)) || previewState.recipe;
  if (!found) return;

  openEnhancementModal(found, {
    onApply: async (enhancedPayload) => {
      const updatedRecipe = {
        ...found,
        enhanced: enhancedPayload,
        ...(enhancedPayload?.fitScore !== undefined ? { enhancedFitScore: enhancedPayload.fitScore } : {}),
        updatedAt: new Date().toISOString()
      };
      try {
        await saveRecipe(updatedRecipe);
        updateRecipeInStore(updatedRecipe);
        previewState.recipe = updatedRecipe;
        previewState.currentTab = 'enhanced';
        if (typeof window.renderRecipeVault === 'function') {
          window.renderRecipeVault();
        }
        renderRecipePreview();
        if (typeof window.showPlatePlanToast === 'function') {
          window.showPlatePlanToast('✨ Enhanced recipe saved with 85+ Fit Score!');
        }
      } catch (err) {
        console.error('[RecipeDetailModalService] Failed saving enhanced recipe:', err);
        if (typeof window.showPlatePlanToast === 'function') {
          window.showPlatePlanToast('Failed to save enhanced recipe.', 'error');
        }
      }
    }
  });
}

export async function removeCurrentEnhancedVariant(recipeId) {
  const state = (typeof window !== 'undefined' ? getState() : {}) || {};
  const recipes = Array.isArray(state.recipes) ? state.recipes : [];
  const r = previewState.recipe || recipes.find(rec => String(rec.id) === String(recipeId));
  if (!r) return;

  const { renderDeleteConfirmationContent } = await import('../components/vault/VaultRecipeCardRenderService.js');
  const recipeTitle = r.name || r.title || 'this recipe';

  const content = document.getElementById('view-modal-content');
  if (!content) return;

  content.innerHTML = renderDeleteConfirmationContent(recipeTitle, 'enhanced');

  const cancelBtn = content.querySelector('#btn-cancel-vault-del');
  if (cancelBtn) {
    cancelBtn.onclick = () => {
      renderRecipePreview();
    };
  }

  const confirmBtn = content.querySelector('#btn-confirm-vault-del');
  if (confirmBtn) {
    confirmBtn.onclick = async () => {
      try {
        const { deleteRecipeVariant } = await import('./HouseholdRepository.js');
        await deleteRecipeVariant(recipeId, 'enhanced');

        if (previewState.recipe && String(previewState.recipe.id) === String(recipeId)) {
          delete previewState.recipe.enhanced;
          delete previewState.recipe.enhancedFitScore;
          if (previewState.recipe.variants) delete previewState.recipe.variants.enhanced;
          previewState.recipe._bestVariant = 'original';
        }

        const found = recipes.find(rec => String(rec.id) === String(recipeId));
        if (found) {
          const cleaned = { ...found, _bestVariant: 'original' };
          delete cleaned.enhanced;
          delete cleaned.enhancedFitScore;
          if (cleaned.variants) {
            cleaned.variants = { ...cleaned.variants };
            delete cleaned.variants.enhanced;
          }
          setRecipes(recipes.map(rec => String(rec.id) === String(recipeId) ? cleaned : rec));
        }

        const favList = state.userPrefs?.variantFavourites;
        if (Array.isArray(favList)) {
          const idx = favList.indexOf(`${recipeId}_enhanced`);
          if (idx !== -1) favList.splice(idx, 1);
        }

        previewState.currentTab = 'original';
        renderRecipePreview();

        document.dispatchEvent(new CustomEvent('plateplan:state:recipes', { detail: state.recipes }));
        if (typeof window.renderRecipeVault === 'function') window.renderRecipeVault();
        if (typeof window.showPlatePlanToast === 'function') {
          window.showPlatePlanToast(`Removed enhanced variant from "${recipeTitle}"`);
        }
      } catch (err) {
        console.error('[RecipeDetailModalService] Error removing enhanced variant:', err);
        renderRecipePreview();
      }
    };
  }
}

export async function copyMethodFromOriginalRecipe(recipeId) {
  const state = (typeof window !== 'undefined' ? getState() : {}) || {};
  const recipes = Array.isArray(state.recipes) ? state.recipes : [];
  const r = previewState.recipe || recipes.find(rec => String(rec.id) === String(recipeId));
  if (!r) return;

  const originalSteps = r.methodSteps || r.method || r.steps || r.instructions || [];
  const normalizedSteps = Array.isArray(originalSteps)
    ? originalSteps.map(s => typeof s === 'string' ? s : (s?.text || s?.instruction || s?.step || String(s ?? ''))).filter(Boolean)
    : (typeof originalSteps === 'string' ? originalSteps.split('\n').filter(Boolean) : []);

  if (!normalizedSteps.length) {
    if (typeof window.showPlatePlanToast === 'function') {
      window.showPlatePlanToast('Original recipe has no method steps to copy.');
    }
    return;
  }

  const updatedRecipe = {
    ...r,
    enhanced: {
      ...(r.enhanced || {}),
      method: [...normalizedSteps],
      methodSteps: [...normalizedSteps]
    },
    ...(r.variants?.enhanced
      ? {
          variants: {
            ...r.variants,
            enhanced: {
              ...r.variants.enhanced,
              method: [...normalizedSteps],
              methodSteps: [...normalizedSteps]
            }
          }
        }
      : {})
  };

  try {
    const { saveRecipe } = await import('./RecipeFirestoreRepository.js');
    await saveRecipe(updatedRecipe);
    updateRecipeInStore(updatedRecipe);
    if (previewState.recipe && String(previewState.recipe.id) === String(recipeId)) {
      previewState.recipe = updatedRecipe;
    }
    renderRecipePreview();
    if (typeof window.showPlatePlanToast === 'function') {
      window.showPlatePlanToast(`Copied ${normalizedSteps.length} method steps from original recipe.`);
    }
  } catch (err) {
    console.error('[RecipeDetailModalService] Failed to save copied method:', err);
  }
}

export function refreshRecipePreview(updatedRecipe = null) {
  if (updatedRecipe && previewState.recipe && String(previewState.recipe.id) === String(updatedRecipe.id)) {
    previewState.recipe = updatedRecipe;
  }
  if (!previewState.recipe) return;
  const modalWrap = document.getElementById('view-modal-wrap');
  if (modalWrap) modalWrap.classList.add('open');
  renderRecipePreview();
}

if (typeof window !== 'undefined') {
  Object.assign(window, {
    closeRecipePreview,
    refreshRecipePreview,
    switchViewTab,
    switchPreviewServingMode,
    updateRecipePreviewScale,
    updateSinglePersonServes,
    openRecipePreview,
    openRecipeModal,
    viewRecipe,
    openEnhanceRecipeModalForCurrent,
    removeCurrentEnhancedVariant,
    copyMethodFromOriginalRecipe
  });
}
