/**
 * src/views/PlannerRenderService.js (v3.38.66)
 * Pure template generation service for the Meal Planner Wizard.
 * Isolates HTML string building from the main PlannerView controller.
 */
import { formatTodayDateLabel } from '../services/TodayViewService.js';

/**
 * Renders the Step 2 review screen for the planner wizard.
 * @param {Object} plan - The current plan state.
 * @returns {string} HTML string.
 */
export function renderWizardStep2(plan) {
  const rawSlots = plan.slots;
  const safeSlots = Array.isArray(rawSlots) ? rawSlots : (rawSlots && typeof rawSlots === 'object' ? Object.values(rawSlots) : []);
  const days = plan.days || safeSlots.length || 0;
  const prepGroups = Array.isArray(plan.mealPrepGroups) ? plan.mealPrepGroups : [];

  let cardsHtml = '';
  for (let d = 1; d <= days; d++) {
    // The day card prints "Day N" itself, so it takes only the date, or '' when the day has none.
    const dateLabel = formatTodayDateLabel(plan.dayDates?.[d]);
    const daySlots = plan.slots?.[d] || {};
    let eCal = 0, eProt = 0, cCal = 0, cProt = 0;

    ['breakfast', 'lunch', 'dinner'].forEach(m => {
      const sE = daySlots[m + 'E'];
      const sC = daySlots[m + 'C'];
      if (sE && typeof window.getPlanSlotInfo === 'function' && typeof window.getPlannedSlotNutrition === 'function') {
        const info = window.getPlanSlotInfo(sE);
        const nut = window.getPlannedSlotNutrition(info?.active, m + 'E', info?.instanceId, plan, d);
        if (nut) { eCal += nut.cal || 0; eProt += nut.prot || 0; }
      }
      if (sC && typeof window.getPlanSlotInfo === 'function' && typeof window.getPlannedSlotNutrition === 'function') {
        const info = window.getPlanSlotInfo(sC);
        const nut = window.getPlannedSlotNutrition(info?.active, m + 'C', info?.instanceId, plan, d);
        if (nut) { cCal += nut.cal || 0; cProt += nut.prot || 0; }
      }
    });

    const dayPreps = prepGroups.filter(g => (Array.isArray(g?.days) ? g.days : []).includes(d));
    const mealsHtml = ['breakfast', 'lunch', 'dinner'].map(meal => {
      const slotKeyE = meal + 'E';
      const slotKeyC = meal + 'C';
      const sE = daySlots[slotKeyE];
      const sC = daySlots[slotKeyC];
      const infoE = sE && typeof window.getPlanSlotInfo === 'function' ? window.getPlanSlotInfo(sE) : null;
      const infoC = sC && typeof window.getPlanSlotInfo === 'function' ? window.getPlanSlotInfo(sC) : null;
      const rE = infoE?.active;
      const rC = infoC?.active;
      const isShared = rE && rC && infoE.id === infoC.id && infoE.variant === infoC.variant;
      return window.PlannerMealSlot?.renderDensePlanMealRow({ meal, isShared, rE, rC, infoE, infoC, day: d, slotKeyE, slotKeyC }) || '';
    }).join('');

    cardsHtml += window.PlannerDayCard?.renderDenseDayCard({
      day: d, dateLabel, eCal, eProt, cCal, cProt, dayPreps, mealsHtml
    }) || '';
  }

  return `
    <div style="display:flex;flex-direction:column;gap:16px">
      <div class="card" style="padding:16px 20px;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap">
        <div>
          <h2 style="margin:0;font-size:18px;font-weight:700">Step 2: Review Generated Meal Plan</h2>
          <div style="font-size:13px;color:var(--text2);margin-top:4px">Review daily macro fits and swap any meal directly inline.</div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button type="button" class="btn ghost sm" data-action="set-step" data-step="1">← Edit Requests</button>
          <button type="button" class="btn ghost sm" data-action="rebalance-unlocked-plan" title="Re-balance all unlocked meals while keeping pinned and swapped slots">⚖️ Rebalance Unlocked</button>
          <button type="button" class="btn primary sm" style="font-weight:700" data-action="set-step" data-step="3">Proceed to Shopping List →</button>
        </div>
      </div>
      <div class="dense-plan-grid">${cardsHtml}</div>
      <div class="card" style="padding:16px 20px;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap">
        <button type="button" class="btn ghost" data-action="set-step" data-step="1">← Back to Configure</button>
        <button type="button" class="btn primary" style="font-weight:700;padding:10px 24px" data-action="set-step" data-step="3">Proceed to Shopping List &amp; Substitutions →</button>
      </div>
    </div>
  `;
}

/**
 * Renders the Step 3 shopping toolbar + category list markup.
 * @param {Object} plan - The current plan.
 * @returns {string} HTML string.
 */
export function renderWizardStep3Content(plan) {
  const agg = typeof window.computeWizardShoppingAgg === 'function' ? window.computeWizardShoppingAgg(plan) : { items: [], totalCost: 0 };
  const items = agg.items || [];
  const totalCost = agg.totalCost || 0;
  const topToolbarHtml = window.ShoppingBatchToolbar?.renderShoppingBatchToolbar?.({ totalCost, items }) || '';
  const listHtml = window.ShoppingCategoryGroup?.renderShoppingCategoriesList?.(items) || '';
  return `${topToolbarHtml}${listHtml}`;
}

/**
 * Patches only the Step 3 shopping container when mounted, preserving scroll and Steps 1-2.
 * Falls back to a full Planner Wizard render if the container is not mounted.
 * @param {Object} plan - The current plan.
 * @returns {boolean} True when patched in place.
 */
export function patchWizardStep3Shopping(plan) {
  const container = (typeof document !== 'undefined' && typeof document.getElementById === 'function')
    ? document.getElementById('planner-step3-shopping-content')
    : null;
  if (container) {
    const scrollX = typeof window !== 'undefined' ? (window.scrollX || 0) : 0;
    const scrollY = typeof window !== 'undefined' ? (window.scrollY || 0) : 0;
    container.innerHTML = renderWizardStep3Content(plan);
    if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
      window.scrollTo(scrollX, scrollY);
    }
    return true;
  }
  if (typeof window !== 'undefined' && typeof window.renderPlannerWizard === 'function') {
    window.renderPlannerWizard();
  }
  return false;
}

if (typeof window !== 'undefined') {
  window.patchWizardStep3Shopping = patchWizardStep3Shopping;
}

/**
 * Renders the Step 3 shopping list review screen.
 * @param {Object} plan - The current plan.
 * @returns {string} HTML string.
 */
export function renderWizardStep3(plan) {
  return `
    <div style="display:flex;flex-direction:column;gap:16px">
      <div id="planner-step3-shopping-content" style="display:flex;flex-direction:column;gap:16px">
        ${renderWizardStep3Content(plan)}
      </div>
      <div class="card" style="padding:16px 20px;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap">
        <button type="button" class="btn ghost" data-action="set-step" data-step="2">← Back to Review Plan</button>
        <button type="button" class="btn primary" style="font-weight:700;padding:10px 24px" data-action="commit-plan">✓ Save Shopping List &amp; Plan (Commit to Today) →</button>
      </div>
    </div>
  `;
}
