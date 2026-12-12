/**
 * src/services/RecipeEnhancementService.js
 * Domain service for automated recipe macro enhancement to 85+ Fit Score.
 * Orchestrates enhancement routes and payload assembly; nutrition and swap helpers
 * live in RecipeEnhancementNutrition.js and RecipeEnhancementSwaps.js.
 */

import { getState } from "../store/coreState.js";
import { normalizeMethodSteps } from "../utils/stringUtils.js";
import { solveOptimalRecipeProducts } from "./RecipeProductSolver.js";
import { calculateMealFitScore } from "../utils/fitScoreCalculator.js";
import { calculateItemNutrition, normalizeEnergyKcal, resolveProductItemWeight } from "./NutritionService.js";
import { toGrams } from "./UnitConversionService.js";
import { resolveProductForIngredient } from "../components/recipe/RecipeWizardStep3Handlers.js";
import {
  resolvePantryTaxonomy,
  resolvePantryTaxonomyForSwap,
  quantizeQuantity,
  classifyIngredientRole,
  resolveRecipeTargets,
  cloneAndTraverseIngredients,
  calculateBatchMacros
} from "./RecipeEnhancementNutrition.js";
import {
  SWAP_OPPORTUNITIES,
  findCulinarySwapCandidates
} from "./RecipeEnhancementSwaps.js";

export {
  resolvePantryTaxonomy,
  resolvePantryTaxonomyForSwap,
  quantizeQuantity,
  classifyIngredientRole,
  resolveRecipeTargets,
  cloneAndTraverseIngredients,
  calculateBatchMacros,
  SWAP_OPPORTUNITIES,
  findCulinarySwapCandidates
};

/**
 * Default culinary lock classification for Safe Pin & Float Goal-Seek:
 * Spices, herbs, sauces, aromatics, and baking staples default to 'pinned' (untouched);
 * primary proteins, carb bases, and cooking fats default to 'float' within strict bounds.
 */
export function classifyCulinaryLockDefault(ing) {
  if (!ing) return 'pinned';
  const role = ing._role || classifyIngredientRole(ing);
  if (role === 'primary_protein' || role === 'starch_carb' || role === 'cooking_fat') {
    const name = String(ing.name || ing.raw || '').toLowerCase();
    if (/(?:spice|herb|garlic|ginger|chilli|chili|onion|shallot|vinegar|soy sauce|tamari|mustard|stock|broth|salt|pepper|paprika|cumin|coriander|basil|thyme|oregano|baking powder|bicarbonate|yeast|vanilla|cinnamon)/i.test(name)) {
      return 'pinned';
    }
    return 'float';
  }
  return 'pinned';
}

function roundCookableQty(qty, unit) {
  const u = String(unit || 'g').toLowerCase();
  if (u === 'qty' || u === '' || u === 'each' || u === 'unit') {
    return Math.max(0.5, Math.round(qty * 2) / 2);
  }
  if (qty <= 25) return Math.max(5, Math.round(qty / 5) * 5);
  return Math.max(10, Math.round(qty / 10) * 10);
}

/**
 * Safe Pin & Float Culinary Goal-Seek: adjusts ONLY unlocked (float) ingredients within
 * strict cookable culinary bounds (oil >=50% or 5g/ml, carbs +-25%, protein +0%..+40% or
 * discrete +1 when origQty <= 2) evaluated against RecipeProductSolver + calculateMealFitScore.
 */
export function runPinAndFloatGoalSeek(recipe, {
  pinnedIndices = null,
  targetScore = 85,
  targetMealType = 'dinner',
  products = [],
  allIngredients = [],
  options = {}
} = {}) {
  const srcIngs = (Array.isArray(recipe.ingredients) && recipe.ingredients.length > 0)
    ? recipe.ingredients
    : (recipe.ingredientSections || []).flatMap(s => s.ingredients || []);
  const baseIngs = JSON.parse(JSON.stringify(srcIngs));
  const serves = Number(recipe.servings || recipe.serves || 2) || 2;
  const adjustments = [];

  const evalRecipe = (ings) => {
    const sim = { ...recipe, ingredients: ings, ingredientSections: [{ sectionTitle: 'Main Ingredients', ingredients: ings }], servings: serves, serves };
    const solved = solveOptimalRecipeProducts(sim, {
      products,
      ingredients: allIngredients,
      preferences: options.preferences || options.userPrefs || {},
      mealType: targetMealType,
      activeProfile: options.activeProfile || 'everyone'
    });
    const fit = calculateMealFitScore(sim, targetMealType, { ...options, products, ingredients: allIngredients, variant: 'original' });
    return {
      score: Math.round(Number(fit?.score ?? solved?.score ?? 0)),
      cal: solved?.macros?.cal ?? 0,
      prot: solved?.macros?.prot ?? 0,
      carbs: solved?.macros?.carbs ?? 0,
      fat: solved?.macros?.fat ?? 0,
      solved
    };
  };

  let cur = evalRecipe(baseIngs);
  const floatCandidates = baseIngs.map((ing, idx) => ({
    ing,
    idx,
    role: classifyIngredientRole(ing),
    lock: pinnedIndices instanceof Set
      ? (pinnedIndices.has(idx) ? 'pinned' : 'float')
      : classifyCulinaryLockDefault(ing)
  })).filter(c => c.lock === 'float');

  // Step 1: Moderate cooking fats/oils (>= 50% or >= 5g/ml)
  for (const cand of floatCandidates.filter(c => c.role === 'cooking_fat')) {
    if (cur.score >= targetScore) break;
    const origQ = Number(cand.ing.qty ?? cand.ing.amount ?? 0);
    const u = String(cand.ing.unit || 'ml').toLowerCase();
    if (!(origQ > 5)) continue;
    const minQ = Math.max(5, roundCookableQty(origQ * 0.5, u));
    const nextQ = Math.max(minQ, roundCookableQty(origQ * 0.65, u));
    if (nextQ >= origQ) continue;
    const prevQ = cand.ing.qty;
    cand.ing.qty = nextQ;
    cand.ing.amount = nextQ;
    const nextEval = evalRecipe(baseIngs);
    if (nextEval.score > cur.score) {
      adjustments.push({
        id: `adj_gs_fat_${cand.idx}`,
        type: 'quantity',
        ingredientIndex: cand.idx,
        ingredientName: cand.ing.name,
        originalQty: origQ,
        proposedQty: nextQ,
        unit: u,
        label: `Trim ${cand.ing.name}: ${origQ}${u} ➔ ${nextQ}${u}`,
        detail: 'Moderates cooking fat within safe 50% culinary floor.',
        deltaKcal: nextEval.cal - cur.cal,
        deltaProt: Math.round((nextEval.prot - cur.prot) * 10) / 10,
        active: true
      });
      cur = nextEval;
    } else {
      cand.ing.qty = prevQ;
      cand.ing.amount = prevQ;
    }
  }

  // Step 2: Boost primary protein (+20%..+40%, or +1 discrete unit when <= 2)
  for (const cand of floatCandidates.filter(c => c.role === 'primary_protein')) {
    if (cur.score >= targetScore) break;
    const origQ = Number(cand.ing.qty ?? cand.ing.amount ?? 0);
    const u = String(cand.ing.unit || 'g').toLowerCase();
    if (!(origQ > 0)) continue;
    const multipliers = (u === 'qty' && origQ <= 2) ? [1.5] : [1.2, 1.35];
    let bestStep = null;
    for (const mult of multipliers) {
      const nextQ = (u === 'qty' && origQ <= 2) ? Math.min(origQ + 1, Math.ceil(origQ * mult)) : roundCookableQty(origQ * mult, u);
      if (nextQ <= origQ) continue;
      const prevQ = cand.ing.qty;
      cand.ing.qty = nextQ;
      cand.ing.amount = nextQ;
      const nextEval = evalRecipe(baseIngs);
      if (nextEval.score > (bestStep ? bestStep.eval.score : cur.score)) {
        bestStep = { nextQ, eval: nextEval };
      }
      cand.ing.qty = prevQ;
      cand.ing.amount = prevQ;
    }
    if (bestStep) {
      cand.ing.qty = bestStep.nextQ;
      cand.ing.amount = bestStep.nextQ;
      adjustments.push({
        id: `adj_gs_prot_${cand.idx}`,
        type: 'quantity',
        ingredientIndex: cand.idx,
        ingredientName: cand.ing.name,
        originalQty: origQ,
        proposedQty: bestStep.nextQ,
        unit: u,
        label: `Boost ${cand.ing.name}: ${origQ}${u} ➔ ${bestStep.nextQ}${u}`,
        detail: 'Lifts protein density within safe culinary bounds (+40% max).',
        deltaKcal: bestStep.eval.cal - cur.cal,
        deltaProt: Math.round((bestStep.eval.prot - cur.prot) * 10) / 10,
        active: true
      });
      cur = bestStep.eval;
    }
  }

  // Step 3: Tune carb base within +-25%
  for (const cand of floatCandidates.filter(c => c.role === 'starch_carb')) {
    if (cur.score >= targetScore) break;
    const origQ = Number(cand.ing.qty ?? cand.ing.amount ?? 0);
    const u = String(cand.ing.unit || 'g').toLowerCase();
    if (!(origQ > 0)) continue;
    let bestStep = null;
    for (const mult of [0.8, 0.75, 1.15]) {
      const nextQ = roundCookableQty(origQ * mult, u);
      if (nextQ === origQ) continue;
      const prevQ = cand.ing.qty;
      cand.ing.qty = nextQ;
      cand.ing.amount = nextQ;
      const nextEval = evalRecipe(baseIngs);
      if (nextEval.score > (bestStep ? bestStep.eval.score : cur.score)) {
        bestStep = { nextQ, eval: nextEval };
      }
      cand.ing.qty = prevQ;
      cand.ing.amount = prevQ;
    }
    if (bestStep) {
      cand.ing.qty = bestStep.nextQ;
      cand.ing.amount = bestStep.nextQ;
      adjustments.push({
        id: `adj_gs_carb_${cand.idx}`,
        type: 'quantity',
        ingredientIndex: cand.idx,
        ingredientName: cand.ing.name,
        originalQty: origQ,
        proposedQty: bestStep.nextQ,
        unit: u,
        label: `Tune ${cand.ing.name}: ${origQ}${u} ➔ ${bestStep.nextQ}${u}`,
        detail: 'Balances carbohydrate portion within ±25% culinary bounds.',
        deltaKcal: bestStep.eval.cal - cur.cal,
        deltaProt: Math.round((bestStep.eval.prot - cur.prot) * 10) / 10,
        active: true
      });
      cur = bestStep.eval;
    }
  }

  return { workingIngredients: baseIngs, adjustments, evalResult: cur };
}

function buildRoutePlan({
  routeId,
  name,
  badge,
  description,
  mode, // 'swaps' | 'portions' | 'hybrid'
  recipe,
  initialServings,
  targets,
  options,
  beforeScore,
  products,
  allIngredients,
  targetMealType,
  swapOpportunities
}) {
  let proposedServings = initialServings;
  const adjustments = [];

  // Clone fresh ingredients
  const { ingredientSections, ingredients } = cloneAndTraverseIngredients(recipe, i => i);
  let workingIngredients = JSON.parse(JSON.stringify(ingredients));

  workingIngredients.forEach((item, idx) => {
    item._idx = idx;
    item._matchedProduct = resolveProductForIngredient(item, { products, ingredients: allIngredients });
    item._role = classifyIngredientRole(item, item._matchedProduct);
  });

  let currentMacros = calculateBatchMacros(workingIngredients, initialServings, { products, allIngredients });
  let currentKcal = currentMacros.perServing.calories;
  let currentProt = currentMacros.perServing.protein;

  // Lever 0: Yield Rebalance (if batch calories > 1000)
  if (currentKcal > 1000) {
    proposedServings = initialServings + 1;
    currentMacros = calculateBatchMacros(workingIngredients, proposedServings, { products, allIngredients });
    currentKcal = currentMacros.perServing.calories;
    currentProt = currentMacros.perServing.protein;
    adjustments.push({
      id: 'adj_yield',
      type: 'yield',
      label: `Increase serving yield from ${initialServings} to ${proposedServings} portions`,
      detail: `Normalizes excessive calorie density (${Math.round(currentMacros.total.cal / initialServings)} kcal down to ${currentKcal} kcal/serving).`,
      deltaKcal: currentKcal - Math.round(currentMacros.total.cal / initialServings),
      deltaProt: currentProt - Math.round(currentMacros.total.prot / initialServings),
      active: true
    });
  }

  // Lever 1: Cooking Fat Moderation
  const runFatModeration = (threshold) => {
    if (currentKcal > threshold) {
      const fats = workingIngredients.filter(i => i._role === 'cooking_fat');
      fats.forEach(fatItem => {
        const origQty = Number(fatItem.qty ?? fatItem.amount ?? 1) || 1;
        const unit = String(fatItem.unit || 'g').toLowerCase();
        const perServingQty = origQty / proposedServings;
        if (perServingQty > 7) {
          const targetPerServing = 5;
          const proposedTotal = quantizeQuantity(targetPerServing * proposedServings, unit);
          if (proposedTotal < origQty) {
            const origNut = calculateItemNutrition(fatItem._matchedProduct, origQty, unit);
            const newNut = calculateItemNutrition(fatItem._matchedProduct, proposedTotal, unit);
            const dKcal = Math.round((newNut.kcal - origNut.kcal) / proposedServings);

            fatItem.qty = proposedTotal;
            fatItem.amount = proposedTotal;
            currentKcal += dKcal;
            const taxonomy = resolvePantryTaxonomy(fatItem, { ingredients: allIngredients, products });
            adjustments.push({
              id: `adj_fat_${fatItem.name}`,
              type: 'quantity',
              ingredientName: fatItem.name,
              originalQty: origQty,
              proposedQty: proposedTotal,
              unit,
              label: `Moderate cooking fat: ${origQty}${unit} ➔ ${proposedTotal}${unit} ${fatItem.name}`,
              detail: `Saves ~${Math.abs(dKcal)} kcal/serving without altering recipe flavour.`,
              deltaKcal: dKcal,
              deltaProt: 0,
              taxonomy,
              active: true
            });
          }
        }
      });
    }
  };

  // Lever 4: Smart Pantry Swaps
  const runSwaps = (maxSwaps = 99) => {
    let appliedCount = 0;
    workingIngredients.forEach(item => {
      if (appliedCount >= maxSwaps) return;
      const rawName = String(item.name || '').toLowerCase();
      for (const swap of swapOpportunities) {
        if (swap.match.test(rawName) && !swap.exclude.test(rawName)) {
          const q = Number(item.qty ?? item.amount ?? 1) || 1;
          const u = String(item.unit || 'g').toLowerCase().trim().replace(/s$/, '');
          let itemGramsPerServing = 100;
          if (u === 'g' || u === 'ml') {
            itemGramsPerServing = q / proposedServings;
          } else if (u === 'qty' || u === 'piece' || u === 'patty' || u === 'burger' || u === 'item') {
            const singleWeight = resolveProductItemWeight(item._matchedProduct) 
              || (toGrams(1, u, item.name, 0))
              || 100;
            itemGramsPerServing = (q * singleWeight) / proposedServings;
          } else if (u === 'slice') {
            itemGramsPerServing = (q * 25) / proposedServings;
          } else {
            itemGramsPerServing = toGrams(q, u, item.name, 100 * proposedServings) / proposedServings;
          }

          const factor = Math.max(0.2, itemGramsPerServing / 100);
          const dKcal = Math.round(swap.kcalPer100gDiff * factor);
          const dProt = Math.round((swap.protPer100gDiff * factor) * 10) / 10;

          const wouldBeKcal = currentKcal + dKcal;
          const canSwap = (currentKcal > targets.targetKcal || currentProt < targets.minProt) && 
                          (wouldBeKcal >= targets.minKcal || currentProt < targets.minProt);
          if (canSwap) {
            const preTaxonomy = resolvePantryTaxonomy(item, { ingredients: allIngredients, products });
            const postTaxonomy = resolvePantryTaxonomyForSwap(swap, item, { ingredients: allIngredients, products });

            adjustments.push({
              id: `swap_${item.name}`,
              type: 'swap',
              ingredientName: item.name,
              swapTo: swap.swapTo,
              label: `Swap ${item.name} ➔ ${swap.swapTo}`,
              detail: `${swap.reason} (${dKcal} kcal/serving).`,
              deltaKcal: dKcal,
              deltaProt: dProt,
              preTaxonomy,
              postTaxonomy,
              active: true
            });
            currentKcal = wouldBeKcal;
            currentProt += dProt;
            appliedCount++;
            break;
          }
        }
      }
    });
  };

  // Lever 2: Primary Protein Scaling
  const runProteinScaling = (scaleRatio = 1.0) => {
    if (currentProt < targets.minProt) {
      const proteins = workingIngredients.filter(i => i._role === 'primary_protein');
      if (proteins.length > 0) {
        proteins.sort((a, b) => {
          const pA = (a._matchedProduct?.protein || a._matchedProduct?.prot || 20);
          const pB = (b._matchedProduct?.protein || b._matchedProduct?.prot || 20);
          return pB - pA;
        });
        const mainProt = proteins[0];
        const origQty = Number(mainProt.qty ?? mainProt.amount ?? 1) || 1;
        const unit = String(mainProt.unit || 'g').toLowerCase();
        const u = unit.trim().replace(/s$/, '');
        const isDiscrete = u === 'qty' || u === 'item' || u === 'piece' || u === 'patty' || u === 'burger' || u === 'breast' || u === 'fillet' || u === 'thigh' || u === 'egg' || u === 'sausage' || u === 'slice';

        const neededProtPerServing = (targets.minProt - currentProt) * scaleRatio;
        const neededProtTotal = neededProtPerServing * proposedServings;
        const protPer100g = (Number(mainProt._matchedProduct?.protein || mainProt._matchedProduct?.prot) || 20);

        let newQty = origQty;
        if (isDiscrete) {
          const singleWeight = resolveProductItemWeight(mainProt._matchedProduct) 
            || (origQty > 0 ? (toGrams(origQty, unit, mainProt.name, 0) / origQty) : 0)
            || 100;
          const protPerItem = (protPer100g / 100) * singleWeight;
          const neededItems = protPerItem > 0 ? Math.ceil(neededProtTotal / protPerItem) : 1;
          const maxBatchCount = Math.max(origQty, proposedServings * 2);
          newQty = Math.min(maxBatchCount, origQty + Math.max(1, neededItems));
        } else {
          const additionalGrams = (neededProtTotal / protPer100g) * 100;
          const maxBatchQty = proposedServings * 220;
          newQty = quantizeQuantity(Math.min(maxBatchQty, origQty + additionalGrams), unit);
        }

        if (newQty > origQty) {
          const origNut = calculateItemNutrition(mainProt._matchedProduct, origQty, unit);
          const newNut = calculateItemNutrition(mainProt._matchedProduct, newQty, unit);
          const dKcal = Math.round((newNut.kcal - origNut.kcal) / proposedServings);
          const dProt = Math.round(((newNut.protein - origNut.protein) / proposedServings) * 10) / 10;

          if (dProt > 0 || dKcal !== 0) {
            mainProt.qty = newQty;
            mainProt.amount = newQty;
            currentKcal += dKcal;
            currentProt += dProt;
            const taxonomy = resolvePantryTaxonomy(mainProt, { ingredients: allIngredients, products });
            adjustments.push({
              id: `adj_prot_${mainProt.name}`,
              type: 'quantity',
              ingredientName: mainProt.name,
              originalQty: origQty,
              proposedQty: newQty,
              unit,
              label: `Boost lean protein: ${origQty}${unit} ➔ ${newQty}${unit} ${mainProt.name}`,
              detail: `Adds +${dProt}g protein per serving to reach household target (${targets.minProt}g).`,
              deltaKcal: dKcal,
              deltaProt: dProt,
              taxonomy,
              active: true
            });
          }
        }
      }
    }
  };

  // Lever 3: Carb Balancing
  const runCarbBalancing = () => {
    if (currentKcal > targets.maxKcal) {
      const carbs = workingIngredients.filter(i => i._role === 'starch_carb');
      carbs.forEach(carbItem => {
        const origQty = Number(carbItem.qty ?? carbItem.amount ?? 100) || 100;
        const unit = String(carbItem.unit || 'g').toLowerCase();
        const perServingQty = origQty / proposedServings;
        if (perServingQty > 85 && (unit === 'g' || unit === 'gram')) {
          const proposedTotal = quantizeQuantity(70 * proposedServings, unit);
          if (proposedTotal < origQty) {
            const origNut = calculateItemNutrition(carbItem._matchedProduct, origQty, unit);
            const newNut = calculateItemNutrition(carbItem._matchedProduct, proposedTotal, unit);
            const dKcal = Math.round((newNut.kcal - origNut.kcal) / proposedServings);
            const dProt = Math.round(((newNut.protein - origNut.protein) / proposedServings) * 10) / 10;
            if (dKcal !== 0 || dProt !== 0) {
              carbItem.qty = proposedTotal;
              carbItem.amount = proposedTotal;
              currentKcal += dKcal;
              currentProt += dProt;
              const taxonomy = resolvePantryTaxonomy(carbItem, { ingredients: allIngredients, products });
              adjustments.push({
                id: `adj_carb_${carbItem.name}`,
                type: 'quantity',
                ingredientName: carbItem.name,
                originalQty: origQty,
                proposedQty: proposedTotal,
                unit,
                label: `Balance carbs: ${origQty}${unit} ➔ ${proposedTotal}${unit} ${carbItem.name}`,
                detail: `Trims ~${Math.abs(dKcal)} kcal/serving for optimal carbohydrate ratio.`,
                deltaKcal: dKcal,
                deltaProt: dProt,
                taxonomy,
                active: true
              });
            }
          }
        }
      });
    }
  };

  // Mode Execution:
  const swapPreferences = options?.swapPreferences || {};
  if (mode === 'swaps') {
    // Route 1: Swap Only — live Pantry & learned household swaps without altering quantities
    workingIngredients.forEach(item => {
      const cands = findCulinarySwapCandidates(item, { products, allIngredients, swapPreferences });
      if (cands.length > 0) {
        const best = cands[0];
        const taxonomy = resolvePantryTaxonomy(item, { ingredients: allIngredients, products });
        const q = Number(item.qty ?? item.amount ?? 1) || 1;
        const u = String(item.unit || 'g').toLowerCase();
        const gramsPerServing = toGrams(q, u, item.name) / proposedServings;
        const dKcal = Math.round((best.deltaKcalPer100g || 0) * (gramsPerServing / 100));
        const dProt = Math.round((best.deltaProtPer100g || 0) * (gramsPerServing / 100) * 10) / 10;
        const origLabelName = item.name;
        item.name = best.productName || best.rootItem || item.name;
        if (best.ingredientId) item.ingredientId = best.ingredientId;
        if (best.subtypeId) item.subtypeId = best.subtypeId;
        delete item.productId;
        adjustments.push({
          id: `adj_swap_${origLabelName}`,
          type: 'swap',
          ingredientName: origLabelName,
          originalName: origLabelName,
          swapTo: best.productName || best.rootItem,
          originalQty: q,
          proposedQty: q,
          unit: u,
          label: `${best.isLearned ? '⭐ ' : ''}Swap ${origLabelName} ➔ ${best.productName || best.rootItem}`,
          detail: best.isLearned
            ? 'Uses your learned household enhancement preference.'
            : 'Uses a leaner / higher-protein sibling already in your Pantry.',
          deltaKcal: dKcal,
          deltaProt: dProt,
          selectedSwap: best,
          selectedSwapProduct: best.productId || best.productName,
          taxonomy,
          postTaxonomy: {
            ingredientId: best.ingredientId || null,
            subtypeId: best.subtypeId || null,
            categoryId: best.categoryId || null,
            category: best.category || taxonomy.category,
            rootItem: best.rootItem || best.productName,
            subtype: best.subtype || null
          },
          swapCandidates: cands,
          active: true
        });
      }
    });
  } else if (mode === 'goal_seek') {
    // Route 3: Safe Pin & Float Culinary Goal-Seek
    const gs = runPinAndFloatGoalSeek(recipe, {
      pinnedIndices: options?.pinnedIndices instanceof Set ? options.pinnedIndices : null,
      targetScore: 85,
      targetMealType,
      products,
      allIngredients,
      options
    });
    workingIngredients.splice(0, workingIngredients.length, ...gs.workingIngredients);
    adjustments.push(...gs.adjustments);
  } else if (mode === 'protein') {
    runSwaps();
    runFatModeration(targets.targetKcal);
    runProteinScaling(1.2);
    runCarbBalancing();
  } else if (mode === 'servings') {
    if (proposedServings === initialServings && currentKcal > 600) {
      proposedServings = initialServings + 1;
      currentMacros = calculateBatchMacros(workingIngredients, proposedServings, { products, allIngredients });
      currentKcal = currentMacros.perServing.calories;
      currentProt = currentMacros.perServing.protein;
      adjustments.push({
        id: 'adj_yield',
        type: 'yield',
        label: `Rebalance yield: ${initialServings} ➔ ${proposedServings} portions`,
        detail: `Normalizes portion calories to ${currentKcal} kcal/serving.`,
        deltaKcal: currentKcal - Math.round(currentMacros.total.cal / initialServings),
        deltaProt: currentProt - Math.round(currentMacros.total.prot / initialServings),
        active: true
      });
    }
    runFatModeration(targets.targetKcal);
    runProteinScaling(1.0);
  } else {
    // Default (Balanced / Lean & Boost)
    runSwaps();
    runFatModeration(targets.maxKcal);
    runProteinScaling(1.0);
    runCarbBalancing();
  }

  // Attach safe culinary swap candidates to quantity adjustments
  adjustments.forEach(adj => {
    if (adj.type === 'quantity') {
      const origItem = workingIngredients.find(i => i.name === adj.ingredientName);
      if (origItem) {
        adj.swapCandidates = findCulinarySwapCandidates(origItem, { products, allIngredients, swapPreferences });
      }
    }
  });

  // Also check remaining ingredients for optional lighter culinary alternatives
  workingIngredients.forEach(item => {
    const hasAdj = adjustments.some(a => a.ingredientName === item.name || a.originalName === item.name);
    if (!hasAdj) {
      const candidates = findCulinarySwapCandidates(item, { products, allIngredients, swapPreferences });
      if (candidates.length > 0) {
        const taxonomy = resolvePantryTaxonomy(item, { ingredients: allIngredients, products });
        const q = Number(item.qty ?? item.amount ?? 1) || 1;
        const u = String(item.unit || 'g').toLowerCase();
        adjustments.push({
          id: `adj_opt_swap_${item.name}`,
          type: 'optional_swap',
          ingredientName: item.name,
          originalQty: q,
          unit: u,
          label: `Optional Swap: ${item.name}`,
          detail: `Select a lighter substitute from your pantry bank to trim calories.`,
          deltaKcal: 0,
          deltaProt: 0,
          taxonomy,
          swapCandidates: candidates,
          active: false
        });
      }
    }
  });

  // Evaluate strictly via RecipeProductSolver + calculateMealFitScore (zero synthetic floors)
  const preliminaryEnhanced = buildEnhancedRecipePayload(recipe, workingIngredients, proposedServings, adjustments, null);
  const simulatedRecipe = {
    ...recipe,
    enhanced: preliminaryEnhanced,
    _variant: 'enhanced'
  };
  const solvedEnh = solveOptimalRecipeProducts(simulatedRecipe, {
    variant: 'enhanced',
    mealType: targetMealType,
    activeProfile: options?.activeProfile || 'everyone',
    products,
    ingredients: allIngredients,
    preferences: options?.preferences || options?.userPrefs || {}
  });
  const simFit = calculateMealFitScore(simulatedRecipe, targetMealType, { ...options, products, ingredients: allIngredients, variant: 'enhanced' });

  const solvedCal = solvedEnh?.macros?.cal ?? Math.round(currentKcal || 0);
  const solvedProt = solvedEnh?.macros?.prot ?? Math.round((currentProt || 0) * 10) / 10;
  const solvedCarbs = solvedEnh?.macros?.carbs ?? Math.round(currentMacros?.perServing?.carbs || 0);
  const solvedFat = solvedEnh?.macros?.fat ?? Math.round(currentMacros?.perServing?.fat || 0);

  const finalMacros = {
    perServing: {
      calories: Math.max(0, Math.round(solvedCal)),
      protein: Math.max(0, Math.round(solvedProt * 10) / 10),
      carbs: Math.max(0, Math.round(solvedCarbs * 10) / 10),
      fat: Math.max(0, Math.round(solvedFat * 10) / 10),
      cal: Math.max(0, Math.round(solvedCal)),
      prot: Math.max(0, Math.round(solvedProt * 10) / 10)
    },
    total: {
      cal: Math.round(Math.max(0, solvedCal) * proposedServings),
      prot: Math.round(Math.max(0, solvedProt) * proposedServings),
      carb: Math.round(Math.max(0, solvedCarbs) * proposedServings),
      fat: Math.round(Math.max(0, solvedFat) * proposedServings)
    }
  };
  const simulatedEnhanced = buildEnhancedRecipePayload(recipe, workingIngredients, proposedServings, adjustments, finalMacros);
  const predictedScore = Math.round(Number(simFit?.score ?? solvedEnh?.score ?? 0));

  return {
    id: routeId,
    routeId,
    name,
    badge,
    description,
    originalRecipe: recipe,
    beforeScore,
    predictedScore,
    predictedTier: simFit?.tierLabel || 'Ideal Match',
    predictedColor: simFit?.color || '#16a34a',
    proposedServings,
    adjustments,
    macros: finalMacros,
    enhancedRecipePayload: simulatedEnhanced
  };
}

/**
 * Core Heuristic Engine: Analyzes a recipe and generates 85+ Fit Score enhancement routes.
 */
export function generateEnhancementPlan(recipe, options = {}) {
  if (!recipe || typeof recipe !== 'object') return null;

  const state = typeof getState === 'function' ? (getState() || {}) : {};
  const products = Array.isArray(options.products) ? options.products : (state.products || []);
  const allIngredients = Array.isArray(options.ingredients) ? options.ingredients : (state.rootItems || state.ingredients || []);
  const swapPreferences = options.swapPreferences || state.preferences?.swapPreferences || {};

  const targets = resolveRecipeTargets(recipe, options);
  const targetMealType = targets.mealType;
  const currentServings = Number(recipe.servings || recipe.serves || 2) || 2;

  // Stage A: Zero-edit pantry product combination check before mutating recipe quantities/yield
  const stageA = products.length > 0
    ? solveOptimalRecipeProducts(recipe, {
        variant: 'original',
        mealType: targetMealType,
        activeProfile: targets.audience || 'everyone',
        products,
        ingredients: allIngredients,
        preferences: options.preferences || options.userPrefs || state.preferences || state.userPrefs || state.settings || {}
      })
    : null;

  if (stageA && stageA.usedCombo && stageA.score >= 85 && !options.forceStageB) {
    const stageARoute = {
      id: 'route_pantry_combo',
      name: 'Pantry Combo (Zero Recipe Edits)',
      badge: '✨ Pantry Combo',
      description: 'Reaches 85+ Fit Score using existing pantry products alone — no quantity changes or Enhanced variant needed.',
      beforeScore: stageA.baselineScore,
      predictedScore: stageA.score,
      proposedServings: currentServings,
      adjustments: [],
      stageAOptimal: true,
      noForkNeeded: true,
      stageADepartures: stageA.departures,
      enhancedRecipePayload: null
    };
    return {
      recipeId: recipe.id,
      recipeTitle: recipe.name || recipe.title || 'Recipe',
      originalRecipe: recipe,
      originalServings: currentServings,
      targets,
      beforeScore: stageA.baselineScore,
      predictedScore: stageA.score,
      proposedServings: currentServings,
      adjustments: [],
      stageAOptimal: true,
      noForkNeeded: true,
      stageADepartures: stageA.departures,
      enhancedRecipePayload: null,
      selectedRouteId: stageARoute.id,
      routes: [stageARoute]
    };
  }

  const initialFit = calculateMealFitScore(recipe, targetMealType, { ...options, variant: 'original' });
  const beforeScore = Math.round(Number(initialFit?.score) || 0);

  // Build 3 distinct Hybrid Workspace routes: Swap Only, Lean & Boost, Pin & Float Goal-Seek
  const r1 = buildRoutePlan({
    routeId: 'route_swaps',
    name: 'Swap Only',
    badge: '🔄 Swap Only',
    description: 'Uses your learned household swaps and leaner Pantry siblings without changing quantities.',
    mode: 'swaps',
    recipe,
    initialServings: currentServings,
    targets,
    options: { ...options, swapPreferences },
    beforeScore,
    products,
    allIngredients,
    targetMealType,
    swapOpportunities: SWAP_OPPORTUNITIES
  });

  const r2 = buildRoutePlan({
    routeId: 'route_balanced',
    name: 'Lean & Boost',
    badge: '⚖️ Lean & Boost',
    description: 'Combines smart Pantry swaps with balanced protein scaling and light cooking fat moderation.',
    mode: 'balanced',
    recipe,
    initialServings: currentServings,
    targets,
    options: { ...options, swapPreferences },
    beforeScore,
    products,
    allIngredients,
    targetMealType,
    swapOpportunities: SWAP_OPPORTUNITIES
  });

  const r3 = buildRoutePlan({
    routeId: 'route_goal_seek',
    name: 'Pin & Float Goal-Seek',
    badge: '🎯 Goal-Seek',
    description: 'Protects pinned spices/sauces and floats only unlocked proteins, carbs, and fats within safe culinary bounds.',
    mode: 'goal_seek',
    recipe,
    initialServings: currentServings,
    targets,
    options: { ...options, swapPreferences },
    beforeScore,
    products,
    allIngredients,
    targetMealType,
    swapOpportunities: SWAP_OPPORTUNITIES
  });

  const candidateRoutes = [r1, r2, r3].filter(Boolean);
  const uniqueRoutes = candidateRoutes;

  // Keep all 3 Hybrid Workspace routes selectable (Swap Only, Lean & Boost, Goal-Seek)
  // while selecting the highest-scoring route as the default active tab.
  const rankedRoutes = [...uniqueRoutes].sort((a, b) => b.predictedScore - a.predictedScore);
  const primaryRoute = rankedRoutes[0] || r1;

  return {
    recipeId: recipe.id,
    recipeTitle: recipe.name || recipe.title || 'Recipe',
    originalRecipe: recipe,
    beforeScore,
    predictedScore: primaryRoute.predictedScore,
    proposedServings: primaryRoute.proposedServings,
    originalServings: currentServings,
    targets,
    adjustments: primaryRoute.adjustments,
    enhancedRecipePayload: primaryRoute.enhancedRecipePayload,
    selectedRouteId: primaryRoute.id,
    routes: uniqueRoutes
  };
}

/**
 * Builds the complete `recipe.enhanced` payload adhering to RecipeAuthoringService schema.
 */
export function buildEnhancedRecipePayload(originalRecipe, adjustedIngredients, serves, adjustments = [], calculatedMacros = null) {
  const origName = originalRecipe.name || originalRecipe.title || 'Recipe';
  const s = Math.max(1, Number(serves) || 2);

  // Preserve ingredientSections if present
  let finalSections = [];
  let finalIngredients = [];

  if (Array.isArray(originalRecipe.ingredientSections) && originalRecipe.ingredientSections.length > 0) {
    let flatIdx = 0;
    finalSections = originalRecipe.ingredientSections.map(sec => {
      const updatedSecIngs = (sec.ingredients || []).map(ing => {
        const byIdx = adjustedIngredients[flatIdx++];
        const matchedAdj = (byIdx && ((byIdx.id && byIdx.id === ing.id) || byIdx._idx === flatIdx - 1))
          ? byIdx
          : adjustedIngredients.find(ai => (ai.id && ai.id === ing.id) || (ai.name && ing.name && ai.name.toLowerCase() === ing.name.toLowerCase()));
        if (matchedAdj) {
          const merged = {
            ...ing,
            name: matchedAdj.name || ing.name,
            qty: matchedAdj.qty,
            amount: matchedAdj.qty,
            unit: matchedAdj.unit || ing.unit,
            ingredientId: matchedAdj.ingredientId !== undefined ? matchedAdj.ingredientId : ing.ingredientId,
            subtypeId: matchedAdj.subtypeId !== undefined ? matchedAdj.subtypeId : ing.subtypeId,
            subtypeName: matchedAdj.subtypeName !== undefined ? matchedAdj.subtypeName : ing.subtypeName,
            categoryId: matchedAdj.categoryId !== undefined ? matchedAdj.categoryId : ing.categoryId,
            isCategoryDefault: matchedAdj.isCategoryDefault !== undefined ? matchedAdj.isCategoryDefault : ing.isCategoryDefault,
            ...(matchedAdj.category ? { category: matchedAdj.category } : {})
          };
          delete merged.productId;
          delete merged.bankId;
          return merged;
        }
        return { ...ing };
      });
      return { ...sec, ingredients: updatedSecIngs };
    });
    finalIngredients = finalSections.flatMap(s => s.ingredients);
  } else {
    finalIngredients = adjustedIngredients.map(ing => {
      const copy = { ...ing };
      delete copy._idx;
      delete copy._matchedProduct;
      delete copy._role;
      return copy;
    });
  }

  // Handle addition adjustments
  adjustments.filter(a => a.type === 'addition' && a.active !== false).forEach(addAdj => {
    const addedItem = {
      id: `enh_add_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: addAdj.ingredientName,
      qty: addAdj.proposedQty,
      amount: addAdj.proposedQty,
      unit: addAdj.unit || 'g',
      raw: `${addAdj.proposedQty}${addAdj.unit || 'g'} ${addAdj.ingredientName}`
    };
    finalIngredients.push(addedItem);
    if (finalSections.length > 0) {
      finalSections[0].ingredients.push(addedItem);
    }
  });

  // Handle swap adjustments (taxonomy-only; never persist productId/bankId)
  adjustments.filter(a => a.type === 'swap' && a.active !== false).forEach(swapAdj => {
    const targetName = String(swapAdj.ingredientName || '').toLowerCase().trim();
    const replaceName = (item) => {
      if (String(item.name || '').toLowerCase().trim() === targetName) {
        item.name = swapAdj.swapTo;
        item.raw = `${item.qty || 1}${item.unit || 'g'} ${swapAdj.swapTo}`;
        if (swapAdj.postTaxonomy) {
          delete item.productId;
          delete item.bankId;
          if (swapAdj.isCustom || 'ingredientId' in swapAdj.postTaxonomy) item.ingredientId = swapAdj.postTaxonomy.ingredientId || null;
          if (swapAdj.isCustom || 'subtypeId' in swapAdj.postTaxonomy) item.subtypeId = swapAdj.postTaxonomy.subtypeId || null;
          if (swapAdj.isCustom || 'subtype' in swapAdj.postTaxonomy) item.subtypeName = swapAdj.postTaxonomy.subtype || null;
          if (swapAdj.isCustom || 'categoryId' in swapAdj.postTaxonomy) item.categoryId = swapAdj.postTaxonomy.categoryId || null;
          if (swapAdj.isCustom || 'isCategoryDefault' in swapAdj.postTaxonomy) item.isCategoryDefault = Boolean(swapAdj.postTaxonomy.isCategoryDefault);
          if (swapAdj.postTaxonomy.category) item.category = swapAdj.postTaxonomy.category;
        }
      }
    };
    finalIngredients.forEach(replaceName);
    finalSections.forEach(sec => (sec.ingredients || []).forEach(replaceName));
  });

  const changesList = adjustments
    .filter(a => a.active !== false)
    .map(a => a.label)
    .join('; ');

  const perServing = calculatedMacros?.perServing || {
    calories: 0,
    protein: 0,
    carbs: 0,
    fat: 0,
    cal: 0,
    prot: 0
  };

  const total = calculatedMacros?.total || {
    cal: Math.round(perServing.calories * s),
    prot: Math.round(perServing.protein * s),
    carb: Math.round(perServing.carbs * s),
    fat: Math.round(perServing.fat * s)
  };

  const methodSteps = normalizeMethodSteps(originalRecipe);

  return {
    name: `${origName} (Enhanced)`,
    title: `${origName} (Enhanced)`,
    serves: s,
    servings: s,
    ...perServing,
    macros: perServing,
    nutrition: {
      total,
      perServing
    },
    fitScore: calculatedMacros?.fitScore ?? calculatedMacros?.liveScore ?? null,
    _computedFitScore: calculatedMacros?.fitScore ?? calculatedMacros?.liveScore ?? null,
    changes: changesList || 'Nutritionally optimized for household macro targets.',
    ingredientSections: finalSections,
    ingredients: finalIngredients,
    methodSteps,
    method: methodSteps,
    steps: methodSteps,
    instructions: methodSteps,
    updatedAt: new Date().toISOString()
  };
}

if (typeof window !== 'undefined') {
  window.RecipeEnhancementService = {
    quantizeQuantity,
    classifyIngredientRole,
    resolveRecipeTargets,
    resolvePantryTaxonomy,
    resolvePantryTaxonomyForSwap,
    generateEnhancementPlan,
    buildEnhancedRecipePayload
  };
}
