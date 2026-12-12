/**
 * src/services/MealPlanGeneratorService.js (v3.19.78)
 * ES6 Meal Plan Generator Engine & Slot Resolver.
 * Generates balanced multi-day meal plans matching household macro targets,
 * cadence repeats, and dietary exclusions without external legacy monolith dependencies.
 */
import { getState } from '../store/coreState.js';

import { calculateMealFitScore } from '../utils/fitScoreCalculator.js';
import { setCurrentPlan } from '../store/store.js';
import { saveCurrentPlan, stripPlanPayload } from './HouseholdRepository.js';

const PROTEIN_KEYWORDS = [
  'tofu', 'tempeh', 'seitan', 'halloumi', 'lentils', 'paneer',
  'chickpeas', 'beans', 'edamame', 'egg', 'eggs', 'soya', 'falafel'
];

export function detectPrimaryProteinKeyword(recipe) {
  if (!recipe) return 'other';
  const text = [
    recipe.title || recipe.name || '',
    ...(recipe.ingredients || []).map(i => i.name || i.raw || '')
  ].join(' ').toLowerCase();

  for (const kw of PROTEIN_KEYWORDS) {
    if (text.includes(kw)) return kw === 'eggs' ? 'egg' : kw;
  }
  return 'other';
}

/**
 * Meal type of a slot key such as "dinnerE": breakfast, lunch, snack or dinner, or '' if none.
 */
export function getMealTypeFromSlotKey(slotKey) {
  const s = String(slotKey || '').toLowerCase();
  if (s.includes('breakfast')) return 'breakfast';
  if (s.includes('lunch')) return 'lunch';
  if (s.includes('snack')) return 'snack';
  if (s.includes('dinner')) return 'dinner';
  return '';
}

// "id::enhanced" → { id, variant: 'enhanced' }; anything else is the original variant.
function parsePlanRecipeValue(value) {
  const text = String(value || '');
  if (text.endsWith('::enhanced')) return { id: text.slice(0, -10), variant: 'enhanced' };
  return { id: text, variant: 'original' };
}

/**
 * A new planned slot for one recipe, in the shape generateMealPlan builds.
 */
export function makePlanSlot(recipeId, variant = 'original') {
  const clean = parsePlanRecipeValue(recipeId);
  return {
    id: clean.id,
    recipeId: clean.id,
    variant: variant === 'enhanced' || clean.variant === 'enhanced' ? 'enhanced' : 'original',
    instanceId: 'pm-' + Date.now() + Math.random().toString(36).substring(2, 7),
    isSkipped: false,
    skipped: false,
    isSplit: false,
    pinned: false
  };
}

/**
 * Resolves planned slot data into full recipe information.
 */
export function getPlanSlotInfo(slotData) {
  if (!slotData) return null;
  const rawId = typeof slotData === 'string' ? slotData : (slotData.recipeId || slotData.id);
  const [baseId, variantFromId] = String(rawId || '').split('::');
  const variant = (typeof slotData === 'object' && slotData.variant) ? slotData.variant : (variantFromId || 'original');
  const id = baseId;
  const instanceId = typeof slotData === 'object' ? (slotData.instanceId || `${id}_${Date.now()}`) : `${id}_${Date.now()}`;
  
  const recipes = getState()?.recipes || [];
  const recipe = recipes.find(r => r && String(r.id) === String(id)) || null;
  if (!recipe) {
    return { id, variant, instanceId, recipe: null, active: null };
  }

  const active = (variant === 'enhanced' && recipe.enhanced)
    ? {
        ...recipe,
        ...recipe.enhanced,
        _variant: 'enhanced',
        ingredients: recipe.enhanced.ingredients || recipe.ingredients,
        ingredientSections: recipe.enhanced.ingredientSections || (recipe.enhanced.ingredients ? [] : recipe.ingredientSections)
      }
    : { ...recipe, _variant: 'original' };

  return { id, variant, instanceId, recipe, active };
}

export const resolvePlannedSlotRecipe = getPlanSlotInfo;

/**
 * Extracts manual swap overrides (plan.substitutions: event-scoped > global) for a planned slot.
 * Automatic product picks are always computed live by solveOptimalRecipeProducts so Pantry/Recipe fixes
 * propagate immediately across Today, Planner, Recipe Detail, and Shopping List.
 */
export function extractSlotProductOverrides(plan, eventIds = []) {
  if (!plan || typeof plan !== 'object') return null;
  const substitutions = plan.substitutions || {};
  const overrides = {};
  let hasAny = false;

  const expandedPrefixes = new Set(eventIds.filter(Boolean).map(String));
  // Expand any exact instanceId to its matching `${dayKey}_${slotKey}` and `prepGroupId` keys
  // (never expand bare slotKey like 'dinnerE' across all 7 days).
  if (plan.slots && typeof plan.slots === 'object' && expandedPrefixes.size > 0) {
    const prepGroups = Array.isArray(plan.mealPrepGroups) ? plan.mealPrepGroups : [];
    Object.entries(plan.slots).forEach(([dayKey, daySlots]) => {
      if (!daySlots || typeof daySlots !== 'object') return;
      const dayNum = parseInt(String(dayKey).replace(/\D/g, ''), 10);
      const inspectSlotEntry = (sk, sv) => {
        if (!sv || typeof sv !== 'object') return;
        if (sv.isSplit && (sv.elliott || sv.chloe)) {
          if (sv.elliott) inspectSlotEntry(`${sk}_E`, sv.elliott);
          if (sv.chloe) inspectSlotEntry(`${sk}_C`, sv.chloe);
          return;
        }
        const slotEventId = `${dayKey}_${sk}`;
        const matchesInst = sv.instanceId && expandedPrefixes.has(String(sv.instanceId));
        const matchesSlotEvent = expandedPrefixes.has(slotEventId);
        if (matchesInst || matchesSlotEvent) {
          expandedPrefixes.add(slotEventId);
          if (sv.instanceId) expandedPrefixes.add(String(sv.instanceId));
          const recId = String(sv.recipeId || sv.id || '').split('::')[0];
          const meal = getMealTypeFromSlotKey(sk);
          const matchedPrep = prepGroups.find(g =>
            String(g.recipeId).split('::')[0] === recId &&
            (!g.mealType || String(g.mealType).toLowerCase() === meal) &&
            Array.isArray(g.days) && g.days.some(d => Number(d) === dayNum)
          );
          if (matchedPrep) {
            expandedPrefixes.add(matchedPrep.id || matchedPrep.prepGroupId || matchedPrep.key || `prep_${matchedPrep.recipeId}`);
          }
        }
      };
      Object.entries(daySlots).forEach(([sk, sv]) => inspectSlotEntry(sk, sv));
    });
  }

  const normalizeOverrideVal = (v) => {
    if (v && typeof v === 'object') {
      if (v.convertToWeightVolume) return v;
      return v.productId || v.id;
    }
    return v;
  };

  // 1. Unscoped global manual swaps (keys without ':')
  for (const [k, v] of Object.entries(substitutions)) {
    if (!v || k.includes(':')) continue;
    overrides[k] = normalizeOverrideVal(v);
    hasAny = true;
  }

  // 2. Event-scoped manual swaps (override global)
  const validPrefixes = Array.from(expandedPrefixes);
  for (const prefix of validPrefixes) {
    const p = `${prefix}:`;
    for (const [k, v] of Object.entries(substitutions)) {
      if (!v || !k.startsWith(p)) continue;
      const lineKey = k.slice(p.length);
      overrides[lineKey] = normalizeOverrideVal(v);
      hasAny = true;
    }
  }

  return hasAny ? overrides : null;
}

/**
 * Resolves nutrition for a planned slot, honoring manual plan.substitutions > live solver.
 */
export function getPlannedSlotNutrition(activeRecipe, slotKey = 'dinnerE', instanceId = null, plan = null, dayKey = null) {
  if (!activeRecipe) return { cal: 0, prot: 0 };
  const mealType = getMealTypeFromSlotKey(slotKey) || 'dinner';
  const person = slotKey.endsWith('E') ? 'elliott' : (slotKey.endsWith('C') ? 'chloe' : 'everyone');
  const activePlan = plan || (typeof getState === 'function' ? (getState()?.currentPlan || null) : null);
  const candidateIds = [
    instanceId,
    dayKey && slotKey ? `${dayKey}_${slotKey}` : null
  ].filter(Boolean);
  const productOverrides = extractSlotProductOverrides(activePlan, candidateIds);

  const res = calculateMealFitScore(activeRecipe, mealType, {
    activeProfile: person,
    variant: activeRecipe._variant || 'original',
    portionScaled: true,
    ...(productOverrides ? { productOverrides } : {})
  });

  const detail = person === 'everyone' ? (res?.details?.elliott || res?.details?.chloe) : res?.details?.[person];
  if (detail) {
    return { cal: detail.scaledKcal || 0, prot: detail.scaledProtein || 0 };
  }
  return { cal: Number(activeRecipe.calories || activeRecipe.cal || 0), prot: Number(activeRecipe.protein || activeRecipe.prot || 0) };
}

/**
 * Extracts recipe usage within a recent window (default 30 days) across active & historical meal plans.
 * Returns a Map of recipeId -> { dateTime, dateStr }
 */
export function getRecentRecipeUsageMap(planHistory = [], currentPlan = null, windowDays = 30) {
  const usageMap = new Map();
  const now = new Date();
  const cutoffTime = now.getTime() - (windowDays * 24 * 60 * 60 * 1000);

  const processPlan = (plan) => {
    if (!plan || !plan.slots || typeof plan.slots !== 'object') return;
    const dayDates = plan.dayDates || {};
    const planStartDate = plan.startDate ? new Date(plan.startDate).getTime() : 0;

    Object.entries(plan.slots).forEach(([dKey, daySlot]) => {
      if (!daySlot || typeof daySlot !== 'object') return;
      const dateStr = dayDates[dKey] || (planStartDate ? new Date(planStartDate + ((Number(dKey) - 1) * 86400000)).toISOString().split('T')[0] : null);
      const dateTime = dateStr ? new Date(dateStr).getTime() : (plan.updatedAt ? new Date(plan.updatedAt).getTime() : now.getTime());

      if (dateTime >= cutoffTime) {
        const recordSlot = (slot) => {
          if (!slot || slot.isSkipped || slot.skipped) return;
          const rId = slot.recipeId || slot.id;
          if (rId) {
            const existing = usageMap.get(rId);
            if (!existing || dateTime > existing.dateTime) {
              usageMap.set(rId, { dateTime, dateStr });
            }
          }
          if (slot.elliott && typeof slot.elliott === 'object') recordSlot(slot.elliott);
          if (slot.chloe && typeof slot.chloe === 'object') recordSlot(slot.chloe);
        };
        Object.values(daySlot).forEach(recordSlot);
      }
    });
  };

  if (currentPlan) processPlan(currentPlan);
  if (Array.isArray(planHistory)) {
    planHistory.forEach(p => processPlan(p));
  }

  return usageMap;
}

/**
 * Generates an automated household meal plan adhering to cadence, macros, and preferences.
 */
export function generateMealPlan(options = {}) {
  // Length and start: the caller's, then the Step 1 form's, then the loaded plan's (which Step 1
  // shows when the form is untouched), then 7 days from today.
  const state = getState() || {};
  const loadedPlan = state.currentPlan || {};
  const days = Number(options.days || state.currentPlannerDays || loadedPlan.days || 10) || 10;
  const startDateStr = options.startDate || state.currentPlannerStartDate || loadedPlan.dayDates?.[1]
    || loadedPlan.startDate || new Date().toISOString().split('T')[0];
  const planSettings = state.preferences?.mealPlanSettings || {};
  const rawCadence = options.cadence || planSettings.mealRepeatCadence || state.prefs?.mealRepeatCadence || {};
  const cadence = {
    breakfast: Number(rawCadence.breakfast) || 1,
    lunch: Number(rawCadence.lunch) || 2,
    dinner: Number(rawCadence.dinner) || 2
  };
  const minFitScore = Number(
    options.minFitScore !== undefined
      ? options.minFitScore
      : (planSettings.minFitScore !== undefined ? planSettings.minFitScore : (state.prefs?.minFitScore || 0))
  );
  const maxFitScore = Number(
    options.maxFitScore !== undefined
      ? options.maxFitScore
      : (planSettings.maxFitScore !== undefined ? planSettings.maxFitScore : (state.prefs?.maxFitScore || 100))
  );
  const skeletonGrid = options.skeletonGrid || state.skeletonGrid || {};
  const rawRecipes = Array.isArray(options.recipes) ? options.recipes : (getState()?.recipes || []);
  const allRecipes = [];
  rawRecipes.forEach(r => {
    if (!r || !r.id || r.needsFixing) return;
    allRecipes.push({ ...r, _variant: 'original' });
    if (r.enhanced && typeof r.enhanced === 'object') {
      allRecipes.push({
        ...r,
        ...r.enhanced,
        id: r.id + '::enhanced',
        originalId: r.id,
        _variant: 'enhanced',
        name: r.enhanced.name || (r.name ? `${r.name} (Enhanced)` : 'Enhanced Recipe'),
        macros: r.enhanced.macros || r.macros,
        nutrition: r.enhanced.nutrition || r.nutrition,
        ingredients: r.enhanced.ingredients || r.ingredients,
        servings: r.enhanced.servings || r.enhanced.serves || r.servings || r.serves,
        serves: r.enhanced.serves || r.enhanced.servings || r.serves || r.servings,
        enhanced: r.enhanced
      });
    }
  });

  if (!allRecipes.length) {
    throw new Error('No recipes available in the Recipe Vault to generate plan.');
  }

  const startDate = new Date(startDateStr);
  const dayDates = {};
  for (let d = 1; d <= days; d++) {
    const cur = new Date(startDate);
    cur.setDate(startDate.getDate() + (d - 1));
    dayDates[d] = cur.toISOString().split('T')[0];
  }

  const recentUsageMap = options.recentRecipeUsageMap || getRecentRecipeUsageMap(
    options.planHistory || state.planHistory || [],
    state.currentPlan,
    options.cooldownDays !== undefined ? options.cooldownDays : 30
  );

  const getFilteredRecipes = (type) => {
    const scoredByBaseId = new Map();
    for (const r of allRecipes) {
      const types = (r.types || [r.type || 'dinner']).map(t => String(t).toLowerCase());
      if (!types.includes(type)) continue;
      const scoreObj = calculateMealFitScore(r, type, { activeProfile: 'everyone', variant: r._variant || 'original', portionScaled: true });
      if (scoreObj?.isMissingMacros) continue;
      const score = Number(scoreObj?.score || 0);
      if (score < minFitScore || score > maxFitScore) continue;
      // Keep only the highest-scoring in-scope variant per base recipe so original & enhanced never repeat back-to-back
      const baseId = String(r.originalId || r.id).split('::')[0];
      const existing = scoredByBaseId.get(baseId);
      if (!existing || score > existing.score) {
        scoredByBaseId.set(baseId, { recipe: r, score });
      }
    }
    const matching = Array.from(scoredByBaseId.values()).map(entry => entry.recipe);

    if (recentUsageMap && recentUsageMap.size > 0 && matching.length > 0) {
      const freshCandidates = matching.filter(r => !recentUsageMap.has(r.id) && !recentUsageMap.has(r.originalId));
      const neededSlots = Math.ceil(days / (cadence[type] || 2));

      // If fresh pool is sufficient, strictly use fresh candidates
      if (freshCandidates.length >= neededSlots) {
        return freshCandidates;
      }

      // Graceful fallback: append used candidates sorted by least recently used (oldest first)
      const usedCandidates = matching.filter(r => recentUsageMap.has(r.id) || recentUsageMap.has(r.originalId));
      usedCandidates.sort((a, b) => {
        const timeA = (recentUsageMap.get(a.id) || recentUsageMap.get(a.originalId))?.dateTime || 0;
        const timeB = (recentUsageMap.get(b.id) || recentUsageMap.get(b.originalId))?.dateTime || 0;
        return timeA - timeB;
      });

      return [...freshCandidates, ...usedCandidates];
    }

    return matching;
  };

  const mappedRecipesFallback = allRecipes.filter(r => {
    const sc = calculateMealFitScore(r, 'dinner', { activeProfile: 'everyone', variant: r._variant || 'original', portionScaled: true });
    return !sc?.isMissingMacros;
  });
  const bfPool = getFilteredRecipes('breakfast');
  const luPool = getFilteredRecipes('lunch');
  const diPool = getFilteredRecipes('dinner');
  const breakfasts = bfPool.length ? bfPool : mappedRecipesFallback;
  const lunches = luPool.length ? luPool : mappedRecipesFallback;
  const dinners = diPool.length ? diPool : mappedRecipesFallback;

  const slots = {};
  const mealPrepGroups = [];

  const createPinnedSlot = (rawRecipeId, dayNum, suffix = '', isSplit = false, explicitVariant = null) => {
    const [baseRecipeId, variantFromId] = String(rawRecipeId || '').split('::');
    const recipeId = baseRecipeId;
    const variant = explicitVariant || variantFromId || 'original';
    const instanceId = `inst_pinned_${recipeId}_d${dayNum}${suffix}_${Math.random().toString(36).substr(2, 5)}`;
    return { id: recipeId, recipeId, variant, instanceId, isSkipped: false, skipped: false, isSplit, pinned: true, isPinned: true };
  };

  // Pre-fill pinned recipes and skipped slots from skeletonGrid (supports both shared and split household state)
  for (let d = 1; d <= days; d++) {
    if (!slots[d]) slots[d] = {};
    ['breakfast', 'lunch', 'dinner'].forEach(mealType => {
      const config = skeletonGrid[`${d}_${mealType}`] || skeletonGrid[d]?.[mealType];
      if (!config) return;

      if (config.isSplit) {
        if (config.elliott?.isSkipped) {
          slots[d][`${mealType}E`] = { isSkipped: true, skipped: true, isSplit: true };
        } else if (config.elliott?.recipeId) {
          slots[d][`${mealType}E`] = createPinnedSlot(config.elliott.recipeId, d, '_E', true, config.elliott.variant);
        }
        if (config.chloe?.isSkipped) {
          slots[d][`${mealType}C`] = { isSkipped: true, skipped: true, isSplit: true };
        } else if (config.chloe?.recipeId) {
          slots[d][`${mealType}C`] = createPinnedSlot(config.chloe.recipeId, d, '_C', true, config.chloe.variant);
        }
      } else if (config.isSkipped || config.status === 'skipped') {
        const skipData = { isSkipped: true, skipped: true, isSplit: false };
        slots[d][`${mealType}E`] = skipData;
        slots[d][`${mealType}C`] = skipData;
      } else if (config.recipeId) {
        const pinData = createPinnedSlot(config.recipeId, d, '', false, config.variant);
        slots[d][`${mealType}E`] = pinData;
        slots[d][`${mealType}C`] = pinData;
      }
    });
  }

  const isSlotAnchored = (slot) => Boolean(slot?.isPinned || slot?.pinned || slot?.isSkipped);

  // Resolve household daily macro target for whole-day tie-breaker balancing (strictly within per-meal Fit Score brake)
  const prefsForTarget = state.preferences || state.userPrefs || {};
  const hp = state.householdProfile || {};
  const eDailyKcal = Number(prefsForTarget?.profiles?.elliott?.dailyKcal || prefsForTarget?.nutritionTargets?.elliott?.dailyKcal || hp?.elliott?.calories || 2100);
  const cDailyKcal = Number(prefsForTarget?.profiles?.chloe?.dailyKcal || prefsForTarget?.nutritionTargets?.chloe?.dailyKcal || hp?.chloe?.calories || 1750);
  const eDailyProt = Number(prefsForTarget?.profiles?.elliott?.dailyProtein || prefsForTarget?.nutritionTargets?.elliott?.dailyProtein || hp?.elliott?.protein || 150);
  const cDailyProt = Number(prefsForTarget?.profiles?.chloe?.dailyProtein || prefsForTarget?.nutritionTargets?.chloe?.dailyProtein || hp?.chloe?.protein || 120);
  const avgDailyTargetKcal = Math.max(1200, (eDailyKcal + cDailyKcal) / 2);
  const avgDailyTargetProt = Math.max(80, (eDailyProt + cDailyProt) / 2);

  // Track running per-day (cal, prot) totals from already-assigned slots (including pinned anchors)
  const recipeByIdMap = new Map();
  allRecipes.forEach(r => { if (r?.id) recipeByIdMap.set(String(r.id), r); });

  const getCandidateMacros = (rec) => {
    if (!rec) return { cal: 0, prot: 0 };
    const cal = Number(rec.macros?.calories ?? rec.macros?.cal ?? rec.calories ?? rec.cal ?? rec.nutrition?.perServing?.cal ?? 0) || 0;
    const prot = Number(rec.macros?.protein ?? rec.macros?.prot ?? rec.protein ?? rec.prot ?? rec.nutrition?.perServing?.prot ?? 0) || 0;
    return { cal, prot };
  };

  const pickActiveDaySlot = (dayObj, mt) => {
    const sE = dayObj?.[`${mt}E`];
    const sC = dayObj?.[`${mt}C`];
    if (sE && !sE.isSkipped && !sE.skipped && (sE.recipeId || sE.id)) return sE;
    if (sC && !sC.isSkipped && !sC.skipped && (sC.recipeId || sC.id)) return sC;
    return null;
  };

  const resolveSlotRecipeRecord = (slot) => {
    if (!slot) return null;
    const baseId = String(slot.recipeId || slot.id || '');
    if (!baseId) return null;
    if (slot.variant === 'enhanced' && recipeByIdMap.has(`${baseId}::enhanced`)) {
      return recipeByIdMap.get(`${baseId}::enhanced`);
    }
    return recipeByIdMap.get(baseId) || null;
  };

  const getSlotDayMacros = (dayNum) => {
    const dayObj = slots[dayNum] || {};
    let cal = 0;
    let prot = 0;
    ['breakfast', 'lunch', 'dinner'].forEach(mt => {
      const s = pickActiveDaySlot(dayObj, mt);
      const rec = resolveSlotRecipeRecord(s);
      if (rec) {
        const m = getCandidateMacros(rec);
        cal += m.cal;
        prot += m.prot;
      }
    });
    return { cal, prot };
  };

  const getDayMealProteinKw = (dayNum, mealType) => {
    const s = pickActiveDaySlot(slots[dayNum], mealType);
    const rec = resolveSlotRecipeRecord(s);
    return rec ? detectPrimaryProteinKeyword(rec) : '';
  };

  const fillMealType = (mealType, pool, repeatCount) => {
    if (!Array.isArray(pool) || pool.length === 0) return;
    const enrichedPool = pool.map((rec, idx) => ({
      rec,
      idx,
      macros: getCandidateMacros(rec),
      proteinKw: detectPrimaryProteinKeyword(rec)
    }));
    const usedCounts = new Map();
    let prevProteinKw = '';
    let d = 1;

    while (d <= days) {
      const eAnchored = isSlotAnchored(slots[d]?.[`${mealType}E`]);
      const cAnchored = isSlotAnchored(slots[d]?.[`${mealType}C`]);

      // Skip day if both individuals already have an anchor (pinned or skipped)
      if (eAnchored && cAnchored) {
        const anchoredKw = getDayMealProteinKw(d, mealType);
        if (anchoredKw) prevProteinKw = anchoredKw;
        d++;
        continue;
      }

      if (d > 1 && !prevProteinKw) {
        prevProteinKw = getDayMealProteinKw(d - 1, mealType);
      }

      // Check whether distinct proteins exist in pool (soft cooldown relaxes cleanly when pool has only 1 protein)
      const hasDistinctProtein = Boolean(prevProteinKw && prevProteinKw !== 'other')
        && enrichedPool.some(c => c.proteinKw !== prevProteinKw);
      const span = Math.min(repeatCount, days - d + 1);

      // Score all candidates (every candidate already passed the per-meal Fit Score brake)
      let bestCand = enrichedPool[0];
      let bestCost = Infinity;
      const isFinalMealOfDay = mealType === 'dinner';

      for (const cand of enrichedPool) {
        const rKey = String(cand.rec.originalId || cand.rec.id || cand.idx);
        const timesUsed = usedCounts.get(rKey) || 0;
        let cost = timesUsed * 20;

        // Soft consecutive-day primary-protein cooldown (ignore 'other' fallback)
        if (hasDistinctProtein && cand.proteinKw && cand.proteinKw !== 'other' && cand.proteinKw === prevProteinKw) {
          cost += 30;
        }

        // Whole-day macro envelope tie-breaker across the span's days
        let dayDiffSum = 0;
        for (let s = 0; s < span; s++) {
          const curDay = d + s;
          const existing = getSlotDayMacros(curDay);
          const projCal = existing.cal + cand.macros.cal;
          const projProt = existing.prot + cand.macros.prot;
          if (isFinalMealOfDay && projCal > 0) {
            const calErr = Math.abs(projCal - avgDailyTargetKcal) / avgDailyTargetKcal;
            const protErr = Math.abs(projProt - avgDailyTargetProt) / avgDailyTargetProt;
            dayDiffSum += (calErr * 10) + (protErr * 8);
          } else if (existing.cal > 0 && cand.macros.cal > 0) {
            // Gentle nudge against stacking two heavy meals before dinner
            const budgetShare = mealType === 'lunch' ? 0.65 : 0.35;
            const overBudget = Math.max(0, (projCal - (avgDailyTargetKcal * budgetShare)) / avgDailyTargetKcal);
            dayDiffSum += overBudget * 8;
          }
        }
        cost += dayDiffSum / Math.max(1, span);
        // Deterministic tiny tie-break preserving pool quality order + optional rebalance jitter
        cost += cand.idx * 0.05 + (options.rebalanceJitter ? Math.random() * 2.5 : 0);

        if (cost < bestCost) {
          bestCost = cost;
          bestCand = cand;
        }
      }

      const recipe = bestCand.rec;
      const rKey = String(recipe.originalId || recipe.id || bestCand.idx);
      usedCounts.set(rKey, (usedCounts.get(rKey) || 0) + 1);
      if (bestCand.proteinKw) prevProteinKw = bestCand.proteinKw;

      const [baseRecipeId, variantFromId] = String(recipe.id || '').split('::');
      const recipeId = recipe.originalId || baseRecipeId;
      const variant = recipe._variant || variantFromId || 'original';
      const instanceId = `inst_${recipeId}_d${d}_${Math.random().toString(36).substr(2, 5)}`;
      const assignedDays = [];
      let actualAssignedServings = 0;

      for (let s = 0; s < span; s++) {
        const curDay = d + s;
        if (!slots[curDay]) slots[curDay] = {};

        const curEAnchored = isSlotAnchored(slots[curDay][`${mealType}E`]);
        const curCAnchored = isSlotAnchored(slots[curDay][`${mealType}C`]);
        if (curEAnchored && curCAnchored) {
          break;
        }

        const slotData = { id: recipeId, recipeId, variant, instanceId, isSkipped: false, skipped: false, isSplit: false, pinned: false };
        if (!curEAnchored) {
          slots[curDay][`${mealType}E`] = slotData;
          actualAssignedServings += 1;
        }
        if (!curCAnchored) {
          slots[curDay][`${mealType}C`] = { ...slotData };
          actualAssignedServings += 1;
        }
        assignedDays.push(curDay);
      }

      if (assignedDays.length > 1) {
        mealPrepGroups.push({
          id: `prep_${instanceId}`,
          instanceId,
          recipeId: recipeId,
          mealType,
          days: assignedDays,
          servings: actualAssignedServings
        });
      }

      d += Math.max(1, assignedDays.length);
    }
  };

  fillMealType('breakfast', breakfasts, cadence.breakfast || 1);
  fillMealType('lunch', lunches, cadence.lunch || 2);
  fillMealType('dinner', dinners, cadence.dinner || 2);

  const draftPlan = {
    days,
    startDate: startDateStr,
    dayDates,
    slots,
    cadence,
    skeletonGrid,
    mealPrepGroups,
    createdAt: new Date().toISOString()
  };

  return stripPlanPayload(draftPlan);
}

/**
 * Rebalances all unlocked (non-pinned, non-skipped) slots in an existing plan using
 * the guardrailed whole-day tie-breaker + soft protein rotation while preserving
 * pinned/swapped meals, eatenMeals, shoppingAtHome, substitutions, and Step 1 skeletonGrid.
 */
export function rebalanceUnlockedPlanSlots(currentPlan, options = {}) {
  if (!currentPlan || !currentPlan.slots) return currentPlan;
  // Build tempSkeleton strictly from currentPlan.slots so stale Step 1 flat keys
  // (`"${d}_${mealType}"`) never revert Step 2 swaps; original skeletonGrid is restored below.
  const tempSkeleton = {};
  const numDays = Number(currentPlan.days || 7);

  for (let d = 1; d <= numDays; d++) {
    const daySlots = currentPlan.slots[d] || {};
    ['breakfast', 'lunch', 'dinner'].forEach(mt => {
      const sE = daySlots[`${mt}E`];
      const sC = daySlots[`${mt}C`];
      const eLocked = Boolean(sE?.isPinned || sE?.pinned || sE?.isSkipped);
      const cLocked = Boolean(sC?.isPinned || sC?.pinned || sC?.isSkipped);
      if (eLocked || cLocked) {
        if (!tempSkeleton[d]) tempSkeleton[d] = {};
        const sameShared = eLocked && cLocked
          && Boolean(sE?.isSkipped) === Boolean(sC?.isSkipped)
          && String(sE?.recipeId || '') === String(sC?.recipeId || '')
          && String(sE?.variant || 'original') === String(sC?.variant || 'original')
          && !sE?.isSplit && !sC?.isSplit;

        if (sameShared) {
          tempSkeleton[d][mt] = sE.isSkipped
            ? { isSkipped: true, status: 'skipped' }
            : { recipeId: sE.recipeId, variant: sE.variant || 'original', isPinned: true };
        } else {
          tempSkeleton[d][mt] = {
            isSplit: true,
            elliott: eLocked && sE
              ? (sE.isSkipped ? { isSkipped: true } : { recipeId: sE.recipeId, variant: sE.variant || 'original', isPinned: true })
              : null,
            chloe: cLocked && sC
              ? (sC.isSkipped ? { isSkipped: true } : { recipeId: sC.recipeId, variant: sC.variant || 'original', isPinned: true })
              : null
          };
        }
      }
    });
  }

  const regenerated = generateMealPlan({
    ...options,
    days: numDays,
    startDate: currentPlan.startDate,
    cadence: currentPlan.cadence || options.cadence,
    skeletonGrid: tempSkeleton,
    rebalanceJitter: options.rebalanceJitter !== false
  });

  return stripPlanPayload({
    ...regenerated,
    skeletonGrid: currentPlan.skeletonGrid || {},
    eatenMeals: currentPlan.eatenMeals || {},
    shoppingAtHome: currentPlan.shoppingAtHome || {},
    substitutions: currentPlan.substitutions || {}
  });
}

/**
 * Triggers interactive plan generation from the UI and updates centralized state.
 */
export async function generatePlan() {
  if (typeof window === 'undefined') return;
  try {
    // The Step 1 day count and start date, as the old runtime's generate read them.
    const plan = generateMealPlan({
      days: getState()?.currentPlannerDays,
      startDate: getState()?.currentPlannerStartDate
    });
    if (getState()) {
      getState().currentPlan = plan;
      getState().currentPlannerStep = 2;
    }

    setCurrentPlan(plan);

    // Save to Firestore asynchronously
    saveCurrentPlan(plan).catch(err => {
      console.warn('[MealPlanGeneratorService] Background cloud save warning:', err);
    });

    document.dispatchEvent(new CustomEvent('plateplan:state:plan', { detail: plan }));

    if (typeof window.renderPlanner === 'function') {
      window.renderPlanner();
    }
    if (typeof window.showPlatePlanToast === 'function') {
      window.showPlatePlanToast('✨ Meal plan generated successfully!', 'success');
    }
  } catch (err) {
    console.error('[MealPlanGeneratorService] Error generating meal plan:', err);
    if (typeof window.showPlatePlanToast === 'function') {
      window.showPlatePlanToast(`Failed to generate plan: ${err.message}`, 'error');
    }
  }
}

export function generateWeeklyPlan(options = {}) {
  const storeState = (typeof getState === 'function') ? getState() : {};
  const rawRecipes = options.recipes || storeState.recipes || [];
  const recipes = rawRecipes.filter(r => !r?.needsFixing);
  if (!recipes || recipes.length === 0) throw new Error('No recipes available in state to generate meal plan.');

  const numDays = typeof options.days === 'number' ? options.days : (Array.isArray(options.days) ? options.days.length : 7);
  const startDateStr = options.startDate || new Date().toISOString().split('T')[0];
  const dailyTargets = {
    calories: Number(options.dailyTargets?.calories || 2000),
    protein: Number(options.dailyTargets?.protein || 140),
    carbs: Number(options.dailyTargets?.carbs || 200),
    fat: Number(options.dailyTargets?.fat || 65)
  };
  const enableProteinRotation = options.proteinRotation !== false;

  const candidateRecipes = recipes.map(r => {
    const proteinKw = detectPrimaryProteinKeyword(r);
    const calories = Number(r.macros?.calories || r.calories || r.cal || 0);
    const protein = Number(r.macros?.protein || r.protein || r.prot || 0);
    const carbs = Number(r.macros?.carbs || r.carbohydrateContent || r.carbs || 0);
    const fat = Number(r.macros?.fat || r.fatContent || r.fat || 0);
    return { ...r, _proteinKw: proteinKw, _macros: { calories, protein, carbs, fat } };
  });

  const planDays = [];
  let prevMainProtein = '';
  const startDate = new Date(startDateStr);

  for (let d = 0; d < numDays; d++) {
    const curDate = new Date(startDate);
    curDate.setDate(startDate.getDate() + d);
    const dateStr = curDate.toISOString().split('T')[0];
    const dayName = curDate.toLocaleDateString('en-US', { weekday: 'long' });
    const slotTargets = [
      { mealType: 'lunch', targetProt: dailyTargets.protein * 0.40, targetCal: dailyTargets.calories * 0.40 },
      { mealType: 'dinner', targetProt: dailyTargets.protein * 0.45, targetCal: dailyTargets.calories * 0.45 },
      { mealType: 'snack', targetProt: dailyTargets.protein * 0.15, targetCal: dailyTargets.calories * 0.15 }
    ];
    const dayMeals = [];
    let dayCalories = 0, dayProtein = 0, dayCarbs = 0, dayFat = 0;

    slotTargets.forEach(slot => {
      const scored = candidateRecipes.map(r => {
        const baseProt = r._macros.protein, baseCal = r._macros.calories;
        const servings = Math.max(0.5, Math.round((slot.targetProt / Math.max(baseProt, 10)) * 2) / 2);
        const scaledProt = baseProt * servings, scaledCal = baseCal * servings;
        let fitScore = 100 - (Math.abs(scaledProt - slot.targetProt) * 1.5 + Math.abs(scaledCal - slot.targetCal) * 0.05);
        if (enableProteinRotation && (slot.mealType === 'lunch' || slot.mealType === 'dinner')) {
          if (prevMainProtein && r._proteinKw === prevMainProtein && r._proteinKw !== 'other') fitScore -= 45;
        }
        return { recipe: r, servings, scaledProt, scaledCal, score: fitScore };
      });
      scored.sort((a, b) => b.score - a.score);
      const best = scored[0] || { recipe: candidateRecipes[0], servings: 1 };
      const chosen = best.recipe;
      const servings = best.servings || 1;
      const scaledMacros = {
        calories: Math.round(chosen._macros.calories * servings),
        protein: Math.round(chosen._macros.protein * servings),
        carbs: Math.round(chosen._macros.carbs * servings),
        fat: Math.round(chosen._macros.fat * servings)
      };
      if (slot.mealType === 'dinner' && chosen) prevMainProtein = chosen._proteinKw;
      dayCalories += scaledMacros.calories; dayProtein += scaledMacros.protein;
      dayCarbs += scaledMacros.carbs; dayFat += scaledMacros.fat;
      dayMeals.push({
        mealType: slot.mealType,
        recipeId: chosen.id,
        recipeTitle: chosen.title || chosen.name || 'Recipe',
        servings,
        macros: scaledMacros
      });
    });

    planDays.push({
      date: dateStr,
      dayName,
      meals: dayMeals,
      dailyTotals: { calories: Math.round(dayCalories), protein: Math.round(dayProtein), carbs: Math.round(dayCarbs), fat: Math.round(dayFat) },
      proteinDeltaPct: Math.round(((dayProtein - dailyTargets.protein) / dailyTargets.protein) * 100)
    });
  }

  const generatedPlan = {
    id: `plan_${Date.now()}`,
    startDate: startDateStr,
    endDate: planDays[planDays.length - 1]?.date || startDateStr,
    days: planDays,
    macroTargets: dailyTargets,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };

  return generatedPlan;
}

// Global browser registration for backward compatibility
if (typeof window !== 'undefined') {
  window.generatePlan = generatePlan;
  window.generateMealPlan = generateMealPlan;
  window.generateWeeklyPlan = generateWeeklyPlan;
  window.getPlanSlotInfo = getPlanSlotInfo;
  window.getPlannedSlotNutrition = getPlannedSlotNutrition;
}
