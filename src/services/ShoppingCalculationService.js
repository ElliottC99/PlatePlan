import { convertToStrictUnit, resolveSwapWeightOrVolume } from './UnitConversionService.js';
import { getState } from '../store/store.js';
import { showCustomConfirm, showCustomCopyModal } from '../components/ui/DialogHelpers.js';
import { resolveDynamicProductForIngredient } from './PantryTaxonomyService.js';
import { buildRecipeLineKeys, solveOptimalRecipeProducts } from './RecipeProductSolver.js';

function formatUnitQtyPart(qty, unit) {
  const rounded = Math.round(Number(qty || 0) * 10) / 10;
  const u = String(unit || '').toLowerCase().trim();
  if (!u || u === 'qty' || u === 'item' || u === 'x') return `${rounded} qty`;
  if (['g', 'ml', 'kg', 'l'].includes(u)) return `${rounded}${u}`;
  return `${rounded} ${u}`;
}

function formatUnitTotalsMap(unitTotals = {}) {
  const unitOrder = { g: 1, kg: 2, ml: 3, l: 4, qty: 5 };
  const entries = Object.entries(unitTotals)
    .filter(([, q]) => Number(q) > 0)
    .sort(([uA], [uB]) => (unitOrder[uA] || 99) - (unitOrder[uB] || 99) || uA.localeCompare(uB));
  if (entries.length === 0) return '';
  return entries.map(([u, q]) => formatUnitQtyPart(q, u)).join(' + ');
}

/**
 * src/services/ShoppingCalculationService.js (v3.31.31)
 * Precision unit pricing, pack weight normalisation, and robust fallbacks
 * for household shopping list generation.
 */


const DEFAULT_ITEM_PACK_GRAMS = {
  tofu: 350, tempeh: 200, cucumber: 350, onion: 150, shallot: 250, garlic: 60,
  carrot: 500, potato: 1000, parsnip: 500, broccoli: 350, cauliflower: 500, cabbage: 600,
  spinach: 200, lettuce: 200, tomato: 400, pepper: 160, chilli: 50, mushroom: 250,
  celery: 350, egg: 350, milk: 1136, cream: 300, cheese: 250, yogurt: 500,
  butter: 250, chicken: 500, beef: 500, mince: 500, pork: 500, salmon: 240,
  cod: 260, tuna: 145, prawn: 180, noodles: 300, pasta: 500, rice: 500, stock: 80, sauce: 150, oil: 500
};

export function getFallbackProductData(rawName = '') {
  const clean = String(rawName || '').toLowerCase().trim();
  const state = getState();
  const fallbackProducts = state.preferences?.fallbackProducts || [];
  for (const item of fallbackProducts) {
    if (clean.includes(item.match)) return { ...item };
  }
  return { name: rawName || 'Pantry Essential', brand: 'Generic', price: 1.25, packSize: 250, packUnit: 'g', cat: 'Store Cupboard' };
}

export function normalizeProductPackGrams(product, itemName = '') {
  if (!product && !itemName) return 250;
  const pSize = Number(product?.packSize || product?.pack_size || 0);
  const pUnit = String(product?.packUnit || product?.pack_unit || 'g').toLowerCase().trim();
  const itemWeight = Number(product?.itemWeight || product?.item_weight || 0);

  if (pUnit === 'kg' && pSize > 0) return pSize * 1000;
  if (pUnit === 'l' && pSize > 0) return pSize * 1000;
  if ((pUnit === 'g' || pUnit === 'ml') && pSize >= 20) return pSize;
  if (itemWeight > 0 && (pSize > 0 ? pSize : 1) * itemWeight >= 20) return (pSize > 0 ? pSize : 1) * itemWeight;

  const name = String(product?.name || itemName || '').toLowerCase();
  for (const [kw, defaultG] of Object.entries(DEFAULT_ITEM_PACK_GRAMS)) {
    if (name.includes(kw)) return (pSize > 1 && pSize <= 12) ? pSize * (defaultG / 2) : defaultG;
  }
  return pSize >= 20 ? pSize : 250;
}

export function calculateShoppingItemCost(item, bankIng = null) {
  const effectiveProduct = bankIng || item?.bankIng || getFallbackProductData(item?.name);
  const rawPrice = Number(effectiveProduct?.price || effectiveProduct?.cost || 0);
  const price = rawPrice > 0 ? rawPrice : Number(getFallbackProductData(item?.name).price);
  const isItemUnit = item?.needUnit === 'item' || String(item?.unit || '').toLowerCase().includes('qty') || String(item?.unit || '').toLowerCase().includes('item');
  const requiredQty = Number(item?.needQty ?? item?.buyQty ?? item?.qty ?? 1);
  const requiredGrams = Number(item?.grams ?? item?.weight ?? 0);

  const itemWeightG = Number(effectiveProduct?.itemWeight || effectiveProduct?.item_weight || 0);
  const itemCount = Number(effectiveProduct?.itemCount || 0);
  const packUnit = String(effectiveProduct?.packUnit || effectiveProduct?.pack_unit || 'g').toLowerCase().trim();
  const isWeightPack = ['g', 'kg', 'ml', 'l'].includes(packUnit) || normalizeProductPackGrams(effectiveProduct, item?.name) >= 20;

  let packsNeeded = 1;
  if (isItemUnit && requiredQty > 0) {
    if (itemCount > 0) {
      packsNeeded = Math.ceil(requiredQty / itemCount);
    } else if (itemWeightG > 0 && isWeightPack) {
      const totalGrams = requiredQty * itemWeightG;
      packsNeeded = Math.ceil(totalGrams / Math.max(20, normalizeProductPackGrams(effectiveProduct, item?.name)));
    } else {
      packsNeeded = Math.ceil(requiredQty / Math.max(1, Number(effectiveProduct?.packSize || 1)));
    }
  } else {
    const grams = requiredGrams > 0 ? requiredGrams : (requiredQty > 0 ? requiredQty * 100 : 250);
    packsNeeded = Math.ceil(grams / Math.max(20, normalizeProductPackGrams(effectiveProduct, item?.name)));
  }

  packsNeeded = Math.max(1, packsNeeded);
  let totalCost = price * packsNeeded;
  if (totalCost > 45) {
    const safeGrams = requiredGrams > 0 ? requiredGrams : 250;
    totalCost = Math.min(totalCost, price * Math.max(1, Math.ceil(safeGrams / Math.max(50, normalizeProductPackGrams(effectiveProduct, item?.name)))));
  }

  return {
    cost: Math.round(totalCost * 100) / 100,
    price: Math.round(price * 100) / 100,
    packsNeeded,
    packGrams: normalizeProductPackGrams(effectiveProduct, item?.name)
  };
}

export function formatShoppingItemQuantity(item) {
  if (!item) return '1x';
  if (item.quantity && !['0g', '0', '0 g'].includes(item.quantity) && !item.quantity.startsWith('0')) return item.quantity;
  const qty = Number(item.buyQty ?? item.needQty ?? item.qty ?? item.count ?? 0);
  const unit = String(item.unit ?? item.needUnit ?? '').toLowerCase().trim();
  if (unit === 'qty' || unit === 'item' || unit === 'x' || !unit) return `${qty}x`;
  if (['g', 'ml', 'kg', 'l'].includes(unit)) return `${qty}${unit}`;
  return `${qty} ${unit}`;
}

export function getCanonicalIngredientId(item, ingredientsBank = []) {
  if (!item) return null;
  if (item.ingredientId) return String(item.ingredientId);
  if (item.bankId) return String(item.bankId);
  if (item.groupId) {
    const cleanGroup = String(item.groupId).replace(/^grp_/, '');
    if (cleanGroup.startsWith('ing')) return cleanGroup;
    return String(item.groupId);
  }
  if (item.familyId) return String(item.familyId);
  if (item.id && String(item.id).startsWith('ing')) return String(item.id);

  const rawName = String(item.name || item.ingredient || item.productName || item.raw || '').toLowerCase().trim();
  if (Array.isArray(ingredientsBank) && ingredientsBank.length && rawName) {
    const matched = ingredientsBank.find(b => 
      (item.id && b.id && String(b.id) === String(item.id)) ||
      (item.groupId && b.groupId && String(b.groupId) === String(item.groupId)) ||
      (rawName && String(b.name || '').toLowerCase().trim() === rawName)
    );
    if (matched) return String(matched.id);
  }
  return String(item.id || rawName.replace(/\s+/g, '_'));
}

export function aggregateShoppingListFromPlan(plan = null, state = null, maybeIngredients = null, maybeProducts = null) {
  let appState = {};
  let vaultRecipes = [];
  let ingredientsBank = [];
  let productsBank = [];

  if (Array.isArray(state)) {
    // Interop signature: aggregateShoppingListFromPlan(plan, recipes, ingredients, products)
    vaultRecipes = state;
    ingredientsBank = Array.isArray(maybeIngredients) ? maybeIngredients : [];
    productsBank = Array.isArray(maybeProducts) ? maybeProducts : [];
  } else {
    const storeState = getState ? getState() : {};
    appState = state || storeState || (typeof window !== 'undefined' ? getState() : {}) || {};
    vaultRecipes = (Array.isArray(appState.recipes) && appState.recipes.length ? appState.recipes : null)
      || (typeof window !== 'undefined' && Array.isArray(window.recipes) ? window.recipes : []);
    ingredientsBank = (Array.isArray(maybeIngredients) && maybeIngredients.length)
      ? maybeIngredients
      : (Array.isArray(appState.ingredients) ? appState.ingredients : []);
    productsBank = (Array.isArray(maybeProducts) && maybeProducts.length)
      ? maybeProducts
      : (Array.isArray(appState.products) ? appState.products : []);
  }

  const activePlan = plan || appState.plan || {};
  const atHomeMap = activePlan.shoppingAtHome || {};
  const prepGroups = Array.isArray(activePlan.mealPrepGroups)
    ? activePlan.mealPrepGroups
    : (Array.isArray(activePlan.prepGroups) ? activePlan.prepGroups : []);

  const aggregatedMap = new Map();
  const rawSlots = activePlan.slots && typeof activePlan.slots === 'object' ? activePlan.slots : {};

  const processSlotNode = (slotNode, personCount = 1, dayNum = 1, mealType = 'meal', dayKey = null, slotKey = null, profileOverride = null) => {
    if (!slotNode || slotNode.isSkipped || slotNode.skipped) return;
    if (slotNode.isSplit && (slotNode.elliott || slotNode.chloe)) {
      if (slotNode.elliott) processSlotNode(slotNode.elliott, 1, dayNum, mealType, dayKey, slotKey ? `${slotKey}_E` : `${mealType}_E`, 'elliott');
      if (slotNode.chloe) processSlotNode(slotNode.chloe, 1, dayNum, mealType, dayKey, slotKey ? `${slotKey}_C` : `${mealType}_C`, 'chloe');
      return;
    }
    const rawRecipeId = typeof slotNode === 'string' ? slotNode : (slotNode.recipeId || slotNode.id);
    if (!rawRecipeId) return;
    const [baseRecipeId, variantFromId] = String(rawRecipeId).split('::');
    const recipeId = baseRecipeId;

    const fullRecipe = vaultRecipes.find(r => r && String(r.id) === String(recipeId));
    if (!fullRecipe) return;

    const variant = (typeof slotNode === 'object' && slotNode.variant) ? slotNode.variant : (variantFromId || 'original');
    const recipeServes = variant === 'enhanced'
      ? (fullRecipe.enhanced?.servings || fullRecipe.enhanced?.serves || fullRecipe.servings || fullRecipe.serves || 2)
      : (fullRecipe.servings || fullRecipe.serves || 2);
    const baseServings = Math.max(1, Number(recipeServes) || 2);
    const targetServings = Number(slotNode?.servings || personCount || 1) || 1;
    const scaleMultiplier = targetServings / baseServings;

    const extractIngredientsList = (obj) => {
      if (!obj || typeof obj !== 'object') return [];
      if (Array.isArray(obj.ingredientSections) && obj.ingredientSections.length > 0) {
        const fromSections = obj.ingredientSections.flatMap(sec => Array.isArray(sec?.ingredients) ? sec.ingredients : []);
        if (fromSections.length > 0) return fromSections;
      }
      return Array.isArray(obj.ingredients) ? obj.ingredients : [];
    };
    const enhancedIngs = (variant === 'enhanced' && fullRecipe.enhanced) ? extractIngredientsList(fullRecipe.enhanced) : [];
    const rawIngs = enhancedIngs.length > 0 ? enhancedIngs : extractIngredientsList(fullRecipe);

    const recipeName = fullRecipe.title || fullRecipe.name || 'Recipe';
    const matchedPrep = prepGroups.find(g =>
      String(g.recipeId).split('::')[0] === String(recipeId) &&
      (!g.mealType || String(g.mealType).toLowerCase() === String(mealType).toLowerCase()) &&
      Array.isArray(g.days) && g.days.some(d => Number(d) === Number(dayNum))
    );
    const prepGroupId = matchedPrep?.id || matchedPrep?.prepGroupId || matchedPrep?.key || (matchedPrep ? `prep_${matchedPrep.recipeId}` : null);
    const slotInstanceId = (typeof slotNode === 'object' && slotNode.instanceId) ? slotNode.instanceId : `instance_${recipeId}_d${dayNum}_${mealType}`;
    const cookingEventId = prepGroupId || slotInstanceId;
    const candidateEventIds = [
      cookingEventId,
      dayKey && slotKey ? `${dayKey}_${slotKey}` : null,
      dayKey ? `${dayKey}_${mealType}` : null,
      `${dayNum}_${mealType}`,
      `d${dayNum}_${mealType}`
    ].filter(Boolean);

    const lineKeys = buildRecipeLineKeys(rawIngs);
    const activeProfile = profileOverride || (
      (String(slotKey || '').endsWith('E') || String(slotKey || '').endsWith('_E'))
        ? 'elliott'
        : ((String(slotKey || '').endsWith('C') || String(slotKey || '').endsWith('_C')) ? 'chloe' : 'everyone')
    );
    const normMealType = ['breakfast', 'lunch', 'dinner', 'snack', 'snacking'].includes(String(mealType || '').toLowerCase())
      ? (String(mealType).toLowerCase() === 'snacking' ? 'snack' : String(mealType).toLowerCase())
      : 'dinner';
    // Build manual swap overrides for this slot (plan.substitutions + instanceProductOverrides ONLY — never stale auto-frozen plan.productSelections)
    const stateOverrides = appState.overrides || {};
    const instanceProductOverrides = stateOverrides?.[cookingEventId]?.productOverrides || stateOverrides?.[cookingEventId]?.substitutions || {};
    const planSubstitutions = activePlan.substitutions || {};

    const slotManualOverrides = {};
    // 1. Unscoped global manual swaps (keys without ':')
    for (const [k, v] of Object.entries(planSubstitutions)) {
      if (!v || k.includes(':')) continue;
      slotManualOverrides[k] = v;
    }
    // 2. Event-scoped manual swaps (iterate lowest-to-highest priority so candidateEventIds[0] wins, matching line lookup precedence)
    for (const evId of [...candidateEventIds].reverse()) {
      const prefix = `${evId}:`;
      for (const [k, v] of Object.entries(planSubstitutions)) {
        if (!v || !k.startsWith(prefix)) continue;
        slotManualOverrides[k.slice(prefix.length)] = v;
      }
    }
    for (const [k, v] of Object.entries(instanceProductOverrides)) {
      if (!v) continue;
      slotManualOverrides[k] = v;
    }

    const solvedForSlot = (productsBank.length > 0 && typeof solveOptimalRecipeProducts === 'function')
      ? solveOptimalRecipeProducts(fullRecipe, {
          variant,
          mealType: normMealType,
          activeProfile,
          products: productsBank,
          ingredients: ingredientsBank,
          preferences: appState.preferences || appState.userPrefs || appState.settings || {},
          ...(Object.keys(slotManualOverrides).length > 0 ? { productOverrides: slotManualOverrides } : {})
        })
      : null;

    rawIngs.forEach((ing, ingIdx) => {
      if (!ing) return;
      const lineKey = lineKeys[ingIdx];
      const ingId = typeof ing === 'object' ? (ing.id || ing.ingredientId || ing.groupId || null) : null;
      const subId = typeof ing === 'object' ? (ing.subtypeId || ing.subTypeId || null) : null;
      const catId = typeof ing === 'object' ? (ing.categoryId || ing.category || ing.cat || null) : null;
      const prodId = typeof ing === 'object' ? (ing.productId || ing.bankId || null) : null;

      let rawName = typeof ing === 'string' ? ing : (ing.name || ing.ingredient || ing.title || ing.item || ing.raw || '');
      if (!rawName && (ingId || subId)) {
        const fallbackRoot = ingredientsBank.find(i => String(i.id) === String(ingId) || (subId && (i.subtypes || []).some(s => String(s.id) === String(subId))));
        const fallbackSub = subId ? fallbackRoot?.subtypes?.find(s => String(s.id) === String(subId)) : null;
        rawName = fallbackSub?.name || fallbackRoot?.name || '';
      }
      if (!rawName) return;

      const canonicalIngId = getCanonicalIngredientId(ing, ingredientsBank);

      const lookupKeys = subId
        ? [lineKey, subId, ing.subtypeId, ing.subTypeId, ing.bankId, ing.productId].filter(Boolean).map(String)
        : [
            lineKey, canonicalIngId,
            (!canonicalIngId && catId) ? `cat:${String(catId).trim().toLowerCase()}` : null,
            ing.bankId, ing.productId, ing.id, ing.ingredientId, ing.groupId, ingId, rawName
          ].filter(Boolean).map(String);
      // Never allow broad category keys in globalLookupKeys, and keep sub-type lines isolated from unscoped root keys.
      const globalLookupKeys = subId
        ? [subId, ing.subtypeId, ing.subTypeId, ing.bankId, ing.productId].filter(Boolean).map(String)
        : [canonicalIngId, ing.bankId, ing.productId, ing.id, ing.ingredientId, ing.groupId, ingId, rawName].filter(Boolean).map(String);

      // Manual swaps only (instanceProductOverrides > scoped plan.substitutions > global plan.substitutions).
      // Automatic picks always come live from solveOptimalRecipeProducts so Pantry/Recipe fixes propagate immediately.
      let overriddenProductId = null;
      let matchedSubMeta = null;
      for (const evId of candidateEventIds) {
        for (const k of lookupKeys) {
          if (instanceProductOverrides?.[k]) {
            const ov = instanceProductOverrides[k];
            overriddenProductId = typeof ov === 'object' ? (ov.productId || ov.id) : ov;
            matchedSubMeta = typeof ov === 'object' ? ov : null;
            break;
          }
          const scopedSub = planSubstitutions?.[`${evId}:${k}`];
          if (scopedSub) {
            overriddenProductId = typeof scopedSub === 'object' ? (scopedSub.productId || scopedSub.id) : scopedSub;
            matchedSubMeta = typeof scopedSub === 'object' ? scopedSub : null;
            break;
          }
        }
        if (overriddenProductId) break;
      }
      if (!overriddenProductId) {
        for (const k of globalLookupKeys) {
          const globalSub = planSubstitutions?.[k];
          if (globalSub) {
            overriddenProductId = typeof globalSub === 'object' ? (globalSub.productId || globalSub.id) : globalSub;
            matchedSubMeta = typeof globalSub === 'object' ? globalSub : null;
            break;
          }
        }
      }

      const matchedIng = ingredientsBank.find(i =>
        (canonicalIngId && String(i.id) === String(canonicalIngId)) ||
        (ingId && String(i.id) === String(ingId)) ||
        String(i.name || '').toLowerCase() === String(rawName).toLowerCase()
      ) || null;

      let overriddenProduct = null;
      if (overriddenProductId) {
        overriddenProduct = productsBank.find(p => String(p.id) === String(overriddenProductId) || String(p.name).toLowerCase() === String(overriddenProductId).toLowerCase())
          || ingredientsBank.find(i => String(i.id) === String(overriddenProductId) || String(i.name).toLowerCase() === String(overriddenProductId).toLowerCase());
      }

      const solvedProd = !overriddenProduct ? (solvedForSlot?.selections?.get(lineKey) || null) : null;
      const matchedProd = overriddenProduct || solvedProd || resolveDynamicProductForIngredient(ing, {
        products: productsBank,
        ingredients: ingredientsBank,
        preferences: appState.preferences || appState.settings || {}
      }) || getFallbackProductData(rawName);

      const effectiveSubId = subId || ing.subtypeId || ing.subTypeId || matchedProd?.subtypeId || matchedProd?.subTypeId || null;
      const rootOrIngId = canonicalIngId || matchedIng?.id || ingId || null;
      const isProductlessSubtypeFallback = Boolean(
        subId &&
        !overriddenProduct &&
        matchedProd &&
        String(matchedProd.subtypeId || matchedProd.subTypeId || '') !== String(subId)
      );
      const validOverrideId = overriddenProduct ? (overriddenProduct.id || overriddenProductId) : null;
      const resolvedId = isProductlessSubtypeFallback
        ? `sub_${subId}`
        : (validOverrideId || matchedProd?.id || canonicalIngId || rawName);

      const rawQtyInput = ing.qty ?? ing.quantity ?? ing.amount;
      let rawQty = 1;
      if (typeof rawQtyInput === 'number' && Number.isFinite(rawQtyInput)) {
        rawQty = rawQtyInput;
      } else if (typeof rawQtyInput === 'string' && rawQtyInput.trim()) {
        const fracMatch = rawQtyInput.trim().match(/^(\d+)\s*\/\s*(\d+)$/);
        if (fracMatch && Number(fracMatch[2]) > 0) {
          rawQty = Number(fracMatch[1]) / Number(fracMatch[2]);
        } else {
          const parsed = Number(rawQtyInput);
          rawQty = Number.isFinite(parsed) ? parsed : 1;
        }
      }
      const rawUnit = String(ing.unit || '').trim();

      const strict = convertToStrictUnit(rawQty, rawUnit, rawName);
      let slotQty = strict.qty * scaleMultiplier;
      let canonicalUnit = strict.unit || 'qty';

      if (overriddenProduct && matchedSubMeta?.convertToWeightVolume) {
        const baselineProd = resolveDynamicProductForIngredient(ing, {
          products: productsBank,
          ingredients: ingredientsBank,
          preferences: appState.preferences || appState.settings || {}
        });
        const converted = resolveSwapWeightOrVolume({
          qty: rawQty * scaleMultiplier,
          unit: rawUnit || canonicalUnit,
          ingredientName: rawName,
          originalProduct: baselineProd,
          sourceItemWeightG: matchedSubMeta.sourceItemWeightG || 0,
          targetProduct: overriddenProduct
        });
        if (converted.converted && converted.qty > 0) {
          slotQty = converted.qty;
          canonicalUnit = converted.unit;
        }
      }

      // Combine same product across different recorded units into one shopping list row
      const key = String(resolvedId).toLowerCase().replace(/\s+/g, '_');
      // At-home ticks are anchored to the recipe line's authored taxonomy (not matchedProd.subtypeId),
      // so cross-subtype combo optimization never drops ticks while legacy ticks remain readable.
      const authoredSubId = subId || ing.subtypeId || ing.subTypeId || null;
      const rawAtHomeBase = authoredSubId
        ? `${rootOrIngId || 'ing'}:${authoredSubId}`
        : (rootOrIngId || rawName);
      const atHomeKey = String(rawAtHomeBase).toLowerCase().replace(/\s+/g, '_');
      const legacyAtHomeKey = (!authoredSubId && effectiveSubId)
        ? String(`${rootOrIngId || 'ing'}:${effectiveSubId}`).toLowerCase().replace(/\s+/g, '_')
        : null;
      const isAtHomeChecked = Boolean(atHomeMap[atHomeKey] || (legacyAtHomeKey && atHomeMap[legacyAtHomeKey]));

      const displayName = isProductlessSubtypeFallback
        ? (matchedIng?.subtypes?.find(s => String(s.id) === String(subId))?.name || rawName)
        : (matchedProd?.name || matchedIng?.name || rawName);

      const existing = aggregatedMap.get(key) || {
        key,
        id: key,
        groupId: canonicalIngId || matchedIng?.id || ingId || key,
        ingredientId: canonicalIngId || matchedIng?.id || ingId,
        subtypeId: effectiveSubId || null,
        name: displayName,
        brand: isProductlessSubtypeFallback ? 'Pantry' : (matchedProd?.brand || 'Tesco'),
        cat: matchedIng?.category || ing.categoryId || ing.category || matchedProd?.category || matchedProd?.cat || 'General Groceries',
        category: matchedIng?.category || ing.categoryId || ing.category || matchedProd?.category || matchedProd?.cat || 'General Groceries',
        bankIng: isProductlessSubtypeFallback ? null : matchedProd,
        buyQty: 0,
        requiredQty: 0,
        inStockQty: 0,
        unit: canonicalUnit,
        unitTotals: {},
        recipeBreakdown: [],
        atHomeKey,
        isAtHome: isAtHomeChecked,
        checked: isAtHomeChecked
      };

      if (!existing.unit && canonicalUnit) existing.unit = canonicalUnit;

      existing.buyQty += slotQty;
      existing.requiredQty += slotQty;
      existing.unitTotals[canonicalUnit] = (existing.unitTotals[canonicalUnit] || 0) + slotQty;
      const slotEventId = (dayKey && slotKey) ? `${dayKey}_${slotKey}` : null;
      existing.recipeBreakdown.push({
        cookingEventId,
        slotEventId,
        candidateEventIds,
        recipeId,
        variant,
        activeProfile,
        lineKey,
        recipeName,
        day: dayNum,
        mealType: normMealType,
        servings: targetServings,
        qty: Math.round(slotQty * 100) / 100,
        unit: canonicalUnit
      });

      aggregatedMap.set(key, existing);
    });
  };

  Object.entries(rawSlots).forEach(([dayKey, dayObj], dayIdx) => {
    if (!dayObj || typeof dayObj !== 'object') return;
    const dayNum = dayIdx + 1;
    const sharedMealBases = new Set();
    for (const meal of ['breakfast', 'lunch', 'dinner', 'snack']) {
      const sE = dayObj[`${meal}E`];
      const sC = dayObj[`${meal}C`];
      if (sE && sC && !sE.isSkipped && !sC.isSkipped && !sE.isSplit && !sC.isSplit) {
        const idE = typeof sE === 'string' ? sE : (sE.recipeId || sE.id);
        const idC = typeof sC === 'string' ? sC : (sC.recipeId || sC.id);
        const varE = sE.variant || 'original';
        const varC = sC.variant || 'original';
        if (idE && idE === idC && varE === varC) {
          sharedMealBases.add(meal);
        }
      }
    }
    Object.entries(dayObj).forEach(([slotKey, slotVal]) => {
      const personCount = (slotKey.endsWith('E') || slotKey.endsWith('C')) ? 1 : 2;
      const mealType = slotKey.replace(/[EC]$/, '');
      const profileOverride = sharedMealBases.has(mealType) ? 'everyone' : null;
      processSlotNode(slotVal, personCount, dayNum, mealType, dayKey, slotKey, profileOverride);
    });
  });

  const items = [];
  const groupsMap = new Map();
  let totalCost = 0;

  aggregatedMap.forEach(entry => {
    const unitKeys = Object.keys(entry.unitTotals || {}).filter(u => Number(entry.unitTotals[u]) > 0);
    const isMixedUnits = unitKeys.length > 1;
    entry.isMixedUnits = isMixedUnits;
    entry.buyQty = Math.round(entry.buyQty * 10) / 10;
    entry.requiredQty = Math.round(entry.requiredQty * 10) / 10;

    const recipeSummaryMap = new Map();
    (entry.recipeBreakdown || []).forEach(b => {
      const groupKey = b.cookingEventId || b.recipeName || 'Recipe';
      if (!recipeSummaryMap.has(groupKey)) {
        recipeSummaryMap.set(groupKey, {
          cookingEventId: b.cookingEventId || '',
          candidateEventIds: b.candidateEventIds || [],
          recipeId: b.recipeId || '',
          lineKey: b.lineKey || '',
          recipeName: b.recipeName,
          unit: b.unit || entry.unit || 'qty',
          unitTotals: {},
          totalQty: 0,
          usages: []
        });
      }
      const sumEntry = recipeSummaryMap.get(groupKey);
      const u = b.unit || entry.unit || 'qty';
      sumEntry.totalQty += b.qty;
      sumEntry.unitTotals[u] = (sumEntry.unitTotals[u] || 0) + b.qty;
      sumEntry.usages.push({ day: b.day, mealType: b.mealType, servings: b.servings, qty: b.qty, unit: u });
    });

    entry.recipeSummary = Array.from(recipeSummaryMap.values()).map(rs => {
      const roundedTotal = Math.round(rs.totalQty * 10) / 10;
      const formattedQty = formatUnitTotalsMap(rs.unitTotals) || formatUnitQtyPart(roundedTotal, rs.unit);
      return {
        ...rs,
        totalQty: roundedTotal,
        formattedQty
      };
    });

    entry.needQty = entry.buyQty;
    entry.needUnit = entry.unit;
    const prodItemWeight = Number(entry.bankIng?.itemWeight || entry.bankIng?.item_weight || 0);
    if (isMixedUnits) {
      let totalGrams = 0;
      for (const [u, q] of Object.entries(entry.unitTotals)) {
        if (u === 'g' || u === 'ml') totalGrams += Number(q || 0);
        else if (u === 'kg' || u === 'l') totalGrams += Number(q || 0) * 1000;
        else totalGrams += Number(q || 0) * (prodItemWeight > 0 ? prodItemWeight : 100);
      }
      entry.grams = Math.round(totalGrams * 10) / 10;
      entry.formattedRecordedTotals = formatUnitTotalsMap(entry.unitTotals);
    } else {
      entry.grams = ['g', 'ml'].includes(entry.unit)
        ? entry.buyQty
        : (prodItemWeight > 0 ? entry.buyQty * prodItemWeight : entry.buyQty * 100);
      entry.formattedRecordedTotals = formatUnitQtyPart(entry.buyQty, entry.unit);
    }

    const costInput = isMixedUnits ? { ...entry, unit: 'g', needUnit: 'g' } : entry;
    const costInfo = calculateShoppingItemCost(costInput, entry.bankIng);
    entry.cost = costInfo.cost;
    entry.price = costInfo.price;
    entry.packsNeeded = costInfo.packsNeeded;
    entry.quantity = isMixedUnits ? entry.formattedRecordedTotals : formatShoppingItemQuantity(entry);
    if (!entry.isAtHome) totalCost += entry.cost;
    items.push(entry);

    const cat = entry.category || 'General Groceries';
    if (!groupsMap.has(cat)) groupsMap.set(cat, { key: cat, name: cat, category: cat, items: [] });
    groupsMap.get(cat).items.push(entry);
  });

  items.sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'en', { sensitivity: 'base' }));
  const sortedGroups = Array.from(groupsMap.values())
    .sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'en', { sensitivity: 'base' }))
    .map(g => ({
      ...g,
      items: [...g.items].sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'en', { sensitivity: 'base' }))
    }));

  return {
    items,
    groups: sortedGroups,
    totalCost: Math.round(totalCost * 100) / 100
  };
}

if (typeof window !== 'undefined') {
  window.ShoppingCalculationService = {
    normalizeProductPackGrams, calculateShoppingItemCost, getFallbackProductData,
    formatShoppingItemQuantity, getCanonicalIngredientId, aggregateShoppingListFromPlan
  };
  window.calculateShoppingItemCost = calculateShoppingItemCost;
  window.normalizeProductPackGrams = normalizeProductPackGrams;
  window.formatShoppingItemQuantity = formatShoppingItemQuantity;
  window.getCanonicalIngredientId = getCanonicalIngredientId;
  window.aggregateShoppingListFromPlan = aggregateShoppingListFromPlan;
  window.computeWizardShoppingAgg = aggregateShoppingListFromPlan;
}
