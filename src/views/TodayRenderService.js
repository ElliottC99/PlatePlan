/**
 * src/views/TodayRenderService.js
 * Apple HIG Compliant Render Service for Today Dashboard.
 * Renders Apple Health-style horizontal progress bars and elevated meal cards.
 */

import { escapeAttr, escapeHtml } from '../utils/stringUtils.js';
import { renderFitScoreBadge } from '../components/FitScoreBadge.js';
import { extractSlotProductOverrides } from '../services/MealPlanGeneratorService.js';
import { extractRecipeMacros } from '../utils/macroScoringUtils.js';
import { getState } from '../store/store.js';
import { isMealEatenOnDate } from '../services/TodayViewService.js';

/**
 * Formats a recipe time or prepTime value safely regardless of whether it's
 * an object ({ hours, minutes }, { prep, cook }, { total }), number, or string.
 */
export function formatRecipeTime(timeVal) {
  if (!timeVal) return '';
  if (typeof timeVal === 'object') {
    const hours = Number(timeVal.hours) || 0;
    const minutes = Number(timeVal.minutes) || 0;
    if (hours > 0 || minutes > 0) {
      return hours > 0 ? (minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`) : `${minutes}m`;
    }
    const mins = timeVal.total || timeVal.prep || timeVal.cook || timeVal.time || '';
    if (!mins) return '';
    const minsStr = String(mins).trim();
    return minsStr.endsWith('m') || minsStr.includes('min') || minsStr.endsWith('h') ? minsStr : `${minsStr}m`;
  }
  const str = String(timeVal).trim();
  if (!str) return '';
  return str.endsWith('m') || str.includes('min') || str.endsWith('h') ? str : `${str}m`;
}

/**
 * Renders Apple Health-style stacked per-person macro progress bars (Calories & Protein).
 *
 * @param {Object} totals - Per-person daily totals { elliott: { calories, protein }, chloe: { calories, protein } }
 * @param {Object} targets - Per-person daily targets { elliott: { calories, protein }, chloe: { calories, protein } }
 * @param {Object} profileNames - Display names { elliott: 'Elliott', chloe: 'Chloe' }
 * @returns {string} HTML markup
 */
export function renderTodayMacrosCard(totals = {}, targets = {}, profileNames = {}) {
  const eTot = totals.elliott || totals.e || { calories: totals.calories || 0, protein: totals.protein || 0 };
  const cTot = totals.chloe || totals.c || { calories: totals.calories || 0, protein: totals.protein || 0 };

  const eTgt = targets.elliott || targets.e || { calories: targets.calories || 0, protein: targets.protein || 0 };
  const cTgt = targets.chloe || targets.c || { calories: targets.calories || 0, protein: targets.protein || 0 };

  const eName = profileNames.elliott || profileNames.e || 'Elliott';
  const cName = profileNames.chloe || profileNames.c || 'Chloe';

  const renderPersonRow = (name, personTotals, personTargets, isLast = false) => {
    const cal = Math.round(Number(personTotals.calories || personTotals.cal || 0));
    const prot = Math.round(Number(personTotals.protein || personTotals.prot || 0));
    const targetCal = Math.round(Number(personTargets.calories || personTargets.cal || 0));
    const targetProt = Math.round(Number(personTargets.protein || personTargets.prot || 0));
    const hasTargets = targetCal > 0 && targetProt > 0;

    const dividerStyle = isLast
      ? ''
      : 'padding-bottom: 12px; margin-bottom: 12px; border-bottom: 0.5px solid var(--separator);';

    if (!hasTargets) {
      return `
        <div style="${dividerStyle}">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
            <span style="font-size:14px; font-weight:700; color:var(--label);">${escapeHtml(name)}</span>
            <button type="button" class="btn xs secondary" data-action="show-view" data-view="prefs" style="font-size:11px; font-weight:700; padding:4px 10px;">Set macro targets in Settings →</button>
          </div>
          <div style="font-size:12px; color:var(--secondary-label); margin-top:4px;">Today: ${cal} kcal · ${prot}g protein (no daily targets set)</div>
        </div>
      `;
    }

    const calRawPct = Math.round((cal / targetCal) * 100);
    const protRawPct = Math.round((prot / targetProt) * 100);
    const calBarPct = Math.min(100, Math.max(0, calRawPct));
    const protBarPct = Math.min(100, Math.max(0, protRawPct));

    return `
      <div style="${dividerStyle}">
        <div style="display:flex; justify-content:space-between; align-items:baseline; margin-bottom: 8px;">
          <span style="font-size:14px; font-weight:700; color:var(--label);">${escapeHtml(name)}</span>
          <span style="font-size:12px; font-weight:600; color:var(--secondary-label);">${calRawPct}% kcal · ${protRawPct}% prot</span>
        </div>
        <div style="display:grid; grid-template-columns:1fr 1fr; gap:12px;">
          <div>
            <div style="display:flex; justify-content:space-between; font-size:12px; margin-bottom:4px; font-weight:600;">
              <span style="color:var(--label);">Calories</span>
              <span style="color:var(--secondary-label);">${cal.toLocaleString('en-GB')} / ${targetCal.toLocaleString('en-GB')}</span>
            </div>
            <div style="height:8px; border-radius:4px; background:var(--system-gray5); overflow:hidden;">
              <div style="height:100%; width:${calBarPct}%; background:var(--tint-color); border-radius:4px; transition:width 0.4s ease;"></div>
            </div>
          </div>
          <div>
            <div style="display:flex; justify-content:space-between; font-size:12px; margin-bottom:4px; font-weight:600;">
              <span style="color:var(--label);">Protein</span>
              <span style="color:var(--secondary-label);">${prot} / ${targetProt}g</span>
            </div>
            <div style="height:8px; border-radius:4px; background:var(--system-gray5); overflow:hidden;">
              <div style="height:100%; width:${protBarPct}%; background:var(--system-blue); border-radius:4px; transition:width 0.4s ease;"></div>
            </div>
          </div>
        </div>
      </div>
    `;
  };

  return `
    <div class="ios-grouped-card" style="padding: 16px; margin-bottom: 16px;">
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom: 12px;">
        <span class="ios-headline" style="color:var(--label); font-weight:700;">Daily Nutrition</span>
        <span style="font-size:12px; font-weight:600; color:var(--secondary-label);">Planned Today</span>
      </div>
      ${renderPersonRow(eName, eTot, eTgt, false)}
      ${renderPersonRow(cName, cTot, cTgt, true)}
    </div>
  `;
}

/**
 * Renders an elevated Apple Health summary card for a planned meal slot.
 */
export function renderTodayMealCard(slot, { info: slotInfo, person }, eatenMeals, dayKey, currentDateStr) {
  const recipe = slotInfo.active;
  const isEatenE = isMealEatenOnDate(eatenMeals, currentDateStr, slot.type, 'e');
  const isEatenC = isMealEatenOnDate(eatenMeals, currentDateStr, slot.type, 'c');
  const isEaten = person === 'e' ? isEatenE
    : person === 'c' ? isEatenC
    : isMealEatenOnDate(eatenMeals, currentDateStr, slot.type, 'both');
  const personLabel = person === 'e' ? ' · Elliott' : person === 'c' ? ' · Chloe' : '';
  const activeProfile = person === 'e' ? 'elliott' : person === 'c' ? 'chloe' : 'everyone';
  const currentPlan = typeof getState === 'function' ? (getState()?.currentPlan || null) : null;
  const resolveNumericDay = (plan, dk) => {
    if (!dk) return null;
    if (plan?.dayDates && typeof plan.dayDates === 'object') {
      for (const [k, v] of Object.entries(plan.dayDates)) {
        if (String(v) === String(dk)) return parseInt(String(k).replace(/\D/g, ''), 10) || null;
      }
    }
    const n = parseInt(String(dk).replace(/\D/g, ''), 10);
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  const numericDay = resolveNumericDay(currentPlan, dayKey);
  const matchingPrepGroup = Array.isArray(currentPlan?.mealPrepGroups)
    ? currentPlan.mealPrepGroups.find(g => {
        if (!g || !Array.isArray(g.days) || g.days.length <= 1) return false;
        if (slotInfo.instanceId && g.instanceId && String(g.instanceId) === String(slotInfo.instanceId)) return true;
        return String(g.recipeId) === String(recipe.id)
          && String(g.mealType || '').toLowerCase() === String(slot.type || '').toLowerCase()
          && (numericDay ? g.days.includes(numericDay) : false);
      })
    : null;
  const targetServesForCard = matchingPrepGroup && Number(matchingPrepGroup.servings) > 0
    ? Number(matchingPrepGroup.servings)
    : (person === 'both' || !person ? 2 : 1);
  const prepChipHtml = matchingPrepGroup
    ? `<span style="font-size:11px;font-weight:700;padding:2px 7px;border-radius:999px;background:var(--amber-bg,rgba(245,158,11,0.16));color:var(--amber,#b45309);">🍲 Meal Prep (${targetServesForCard} srv)</span>`
    : '';
  const candidateEventIds = (person === 'e')
    ? [slotInfo.instanceId, dayKey ? `${dayKey}_${slot.type}E` : null, dayKey ? `${dayKey}_${slot.type}_E` : null].filter(Boolean)
    : (person === 'c')
      ? [slotInfo.instanceId, dayKey ? `${dayKey}_${slot.type}C` : null, dayKey ? `${dayKey}_${slot.type}_C` : null].filter(Boolean)
      : [
          slotInfo.instanceId,
          dayKey ? `${dayKey}_${slot.type}E` : null,
          dayKey ? `${dayKey}_${slot.type}C` : null,
          dayKey ? `${dayKey}_${slot.type}` : null
        ].filter(Boolean);
  const productOverrides = extractSlotProductOverrides(currentPlan, candidateEventIds);
  const fitBadge = renderFitScoreBadge(slotInfo.recipe || recipe, slot.type, {
    activeProfile,
    variant: slotInfo.variant || 'original',
    showLabel: true,
    ...(productOverrides ? { productOverrides } : {})
  });

  const eatenLabel = isEaten ? '✓ Eaten' : 'Mark Eaten';

  const mainTick = `
    <button class="ios-nav-btn ${isEaten ? 'bold' : ''}" type="button" data-action="toggle-meal-eaten" data-meal-type="${slot.type}" data-person="${person}" style="color:${isEaten ? 'var(--tint-color)' : 'var(--secondary-label)'}; font-size:14px;">
      ${eatenLabel}
    </button>`;

  const personTicks = person !== 'both' ? '' : `
    <div style="display:flex; gap:4px;">
      <button class="btn xs ${isEatenE ? 'primary' : 'ghost'}" type="button" data-action="toggle-meal-eaten" data-meal-type="${slot.type}" data-person="e" style="padding:2px 7px; font-size:11px;" title="Toggle Elliott">
        ${isEatenE ? '✓ E' : 'E'}
      </button>
      <button class="btn xs ${isEatenC ? 'primary' : 'ghost'}" type="button" data-action="toggle-meal-eaten" data-meal-type="${slot.type}" data-person="c" style="padding:2px 7px; font-size:11px;" title="Toggle Chloe">
        ${isEatenC ? '✓ C' : 'C'}
      </button>
    </div>`;

  const swapBtn = dayKey ? `
    <button class="ios-nav-btn" type="button" data-action="open-today-rearrange-modal" data-day-key="${escapeAttr(dayKey)}" data-meal-type="${escapeAttr(slot.type)}" title="Swap with another day" style="font-size:14px; color:var(--tint-color);">
      ⇄ Swap
    </button>` : '';

  const liveMacros = extractRecipeMacros(slotInfo.recipe || recipe, slotInfo.variant || 'original', {
    mealType: slot.type,
    activeProfile,
    ...(productOverrides ? { productOverrides } : {})
  });
  const cal = Math.round(liveMacros?.cal ?? recipe.nutrition?.perServing?.cal ?? recipe.macros?.calories ?? 0);
  const prot = Math.round(liveMacros?.prot ?? recipe.nutrition?.perServing?.prot ?? recipe.macros?.protein ?? 0);

  return `
    <div class="ios-grouped-card" style="padding: 16px; margin-bottom: 14px; opacity:${isEaten ? '0.78' : '1'}; transition:opacity 0.2s ease;">
      <!-- Slot Header Row -->
      <div style="display:flex; align-items:center; justify-content:space-between; margin-bottom: 8px;">
        <span style="font-size:11.5px; font-weight:700; text-transform:uppercase; letter-spacing:0.04em; color:var(--secondary-label);">
          ${slot.icon} ${slot.label}${personLabel}
        </span>
        <div data-action="open-math-provenance" data-recipe-id="${escapeAttr(recipe.id)}" data-variant="${escapeAttr(slotInfo.variant || 'original')}" data-meal-type="${escapeAttr(slot.type || 'all')}" data-active-profile="${escapeAttr(activeProfile || 'everyone')}" data-day-key="${escapeAttr(dayKey || '')}" data-instance-id="${escapeAttr(slotInfo.instanceId || '')}" style="cursor:pointer;" title="Tap to inspect Math Provenance">${fitBadge}</div>
      </div>

      <!-- Meal Title and Details -->
      <div style="display:flex; align-items:flex-start; justify-content:space-between; gap:12px; margin-bottom:12px;">
        <div style="flex:1;">
          <h4 style="margin:0 0 6px 0; font-size:17px; font-weight:600; color:var(--label); letter-spacing:-0.024em;">
            ${escapeHtml(recipe.name || 'Untitled Recipe')}
          </h4>
          <div style="font-size:13px; color:var(--secondary-label); display:flex; gap:10px; align-items:center; flex-wrap:wrap;">
            <span>🔥 ${cal} kcal</span>
            <span>💪 ${prot}g P</span>
            ${formatRecipeTime(recipe.prepTime || recipe.time) ? `<span>⏱️ ${escapeHtml(formatRecipeTime(recipe.prepTime || recipe.time))}</span>` : ''}
            ${prepChipHtml}
          </div>
        </div>
        <button class="btn sm" type="button" data-action="view-recipe" data-recipe-id="${escapeAttr(recipe.id)}" data-instance-id="${escapeAttr(slotInfo.instanceId || '')}" data-day-key="${escapeAttr(dayKey || '')}" data-variant="${escapeAttr(slotInfo.variant || 'original')}" data-target-person="${escapeAttr(person || 'both')}" data-meal-type="${escapeAttr(slot.type || '')}" data-target-serves="${targetServesForCard}" style="font-size:13px; font-weight:600; border-radius:var(--radius-control); padding:6px 12px; white-space:nowrap;">
          View
        </button>
      </div>

      <!-- Actions Divider & Buttons -->
      <div style="display:flex; justify-content:space-between; align-items:center; border-top:0.5px solid var(--separator); padding-top:10px; margin-top:4px;">
        <div style="display:flex; align-items:center; gap:8px;">
          ${mainTick}
          ${personTicks}
        </div>
        <div>
          ${swapBtn}
        </div>
      </div>
    </div>
  `;
}
