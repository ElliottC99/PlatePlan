/**
 * src/components/generator/GeneratorConstraintsForm.js (v3.19.77)
 * Modular UI component for Meal Plan Generator Constraint Controls:
 * - Target plan duration & start date selectors
 * - Meal repeat cadence & batch prep frequency toggles
 * - Macro target fit score tolerance & filter options
 * - Slot exclusions and pinned recipes
 */
import { getState } from '../../store/coreState.js';
import { setPreferences } from '../../store/store.js';
import { savePreferences } from '../../services/HouseholdRepository.js';

import { renderFitScoreScopeUI, renderSkeletonGridUI } from '../planner/PlannerSkeletonGridUI.js';
import store from '../../store/store.js';

function escapeAttr(str) {
  return String(str ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[ch]));
}

const DEFAULT_CADENCE = { breakfast: 1, lunch: 2, dinner: 2 };

export function normalizeMealRepeatCadence(rawCadence = null) {
  const src = (rawCadence && typeof rawCadence === 'object') ? rawCadence : {};
  return {
    breakfast: Number(src.breakfast) || DEFAULT_CADENCE.breakfast,
    lunch: Number(src.lunch) || DEFAULT_CADENCE.lunch,
    dinner: Number(src.dinner) || DEFAULT_CADENCE.dinner
  };
}

/**
 * Renders the full constraints configuration panel for Step 1 of the generator wizard.
 */
export function renderConstraintsForm({
  daysVal = 7,
  startVal = '',
  cadence = DEFAULT_CADENCE,
  minFitScore = 0,
  maxFitScore = 100,
  skeletonGrid = {}
} = {}) {
  const resolvedCadence = normalizeMealRepeatCadence(cadence);
  const curState = typeof window !== 'undefined' ? getState() : null;
  const planSettings = curState?.preferences?.mealPlanSettings || {};
  const currentMin = planSettings.minFitScore !== undefined
    ? planSettings.minFitScore
    : (curState?.prefs?.minFitScore !== undefined ? curState.prefs.minFitScore : minFitScore);
  const currentMax = planSettings.maxFitScore !== undefined
    ? planSettings.maxFitScore
    : (curState?.prefs?.maxFitScore !== undefined ? curState.prefs.maxFitScore : maxFitScore);
  const currentGrid = curState?.skeletonGrid ? curState.skeletonGrid : skeletonGrid;
  const gridTemplates = (curState?.preferences?.gridTemplates || curState?.userPrefs?.gridTemplates) || [];

  return `
    <div class="card pp-generator-constraints-card" style="padding:20px;display:flex;flex-direction:column;gap:18px">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap">
        <div>
          <h2 style="margin:0;font-size:18px;font-weight:700">Step 1: Configure Plan Requests</h2>
          <div style="font-size:13px;color:var(--text2);margin-top:4px">Define days, cadence, fit score scope, and anchor slots before generating.</div>
        </div>
        <button type="button" class="btn primary pp-gen-plan-btn" style="font-weight:700;padding:8px 18px">✨ Generate Plan</button>
      </div>

      <!-- Parameters Grid -->
      <div style="display:grid;grid-template-columns:repeat(auto-fit, minmax(200px, 1fr));gap:14px;background:var(--surface2);padding:14px;border-radius:12px;border:1px solid var(--border)">
        <div>
          <label for="wizard-plan-days" style="font-size:11px;font-weight:700;color:var(--text2);display:block;margin-bottom:4px;cursor:pointer">PLAN LENGTH</label>
          <select id="wizard-plan-days" name="plannerDays" aria-label="Plan duration in days" class="select pp-constraint-input" style="width:100%" data-key="plannerDays">
            ${[1,2,3,4,5,6,7,8,9,10,11,12,13,14].map(n => `<option value="${n}" ${n === daysVal ? 'selected' : ''}>${n} day${n > 1 ? 's' : ''}</option>`).join('')}
          </select>
        </div>
        <div>
          <label for="wizard-plan-start" style="font-size:11px;font-weight:700;color:var(--text2);display:block;margin-bottom:4px;cursor:pointer">START DATE</label>
          <input type="date" id="wizard-plan-start" name="plannerStartDate" aria-label="Plan start date" class="input pp-constraint-input" style="width:100%" value="${escapeAttr(startVal)}" data-key="plannerStartDate">
        </div>
        <div>
          <label for="wizard-cadence-breakfast" style="font-size:11px;font-weight:700;color:var(--text2);display:block;margin-bottom:4px;cursor:pointer">BREAKFAST REPEAT</label>
          <select id="wizard-cadence-breakfast" name="cadenceBreakfast" aria-label="Breakfast repeat cadence" class="select pp-constraint-input" style="width:100%" data-key="cadenceBreakfast">
            ${[1,2,3,4,5,6,7].map(n => `<option value="${n}" ${n === resolvedCadence.breakfast ? 'selected' : ''}>${n} day${n > 1 ? 's' : ''}</option>`).join('')}
          </select>
        </div>
        <div>
          <label for="wizard-cadence-lunch" style="font-size:11px;font-weight:700;color:var(--text2);display:block;margin-bottom:4px;cursor:pointer">LUNCH REPEAT</label>
          <select id="wizard-cadence-lunch" name="cadenceLunch" aria-label="Lunch repeat cadence" class="select pp-constraint-input" style="width:100%" data-key="cadenceLunch">
            ${[1,2,3,4,5,6,7].map(n => `<option value="${n}" ${n === resolvedCadence.lunch ? 'selected' : ''}>${n} day${n > 1 ? 's' : ''}</option>`).join('')}
          </select>
        </div>
        <div>
          <label for="wizard-cadence-dinner" style="font-size:11px;font-weight:700;color:var(--text2);display:block;margin-bottom:4px;cursor:pointer">DINNER REPEAT</label>
          <select id="wizard-cadence-dinner" name="cadenceDinner" aria-label="Dinner repeat cadence" class="select pp-constraint-input" style="width:100%" data-key="cadenceDinner">
            ${[1,2,3,4,5,6,7].map(n => `<option value="${n}" ${n === resolvedCadence.dinner ? 'selected' : ''}>${n} day${n > 1 ? 's' : ''}</option>`).join('')}
          </select>
        </div>
      </div>

      <!-- Dual-Dot Fit Score Scope Timeline -->
      ${renderFitScoreScopeUI({ minVal: currentMin, maxVal: currentMax })}

      <!-- Interactive Pre-Generation Skeleton Grid -->
      ${renderSkeletonGridUI({ days: daysVal, startDate: startVal, skeletonGrid: currentGrid, gridTemplates })}

      <div style="display:flex;justify-content:flex-end;margin-top:6px">
        <button type="button" class="btn primary pp-gen-plan-btn" style="font-weight:700;padding:10px 24px;font-size:14px">✨ Generate Meal Plan →</button>
      </div>
    </div>
  `;
}

export function bindConstraintEvents(container, onRender) {
  const inputs = container.querySelectorAll('.pp-constraint-input');
  inputs.forEach(input => {
    input.onchange = (e) => {
      const key = e.target.dataset.key;
      const val = e.target.value;
      const state = getState();
      if (!state) return;

      if (key === 'plannerDays') state.currentPlannerDays = parseInt(val) || 7;
      if (key === 'plannerStartDate') state.currentPlannerStartDate = val;
      if (key === 'cadenceBreakfast' || key === 'cadenceLunch' || key === 'cadenceDinner') {
        const curPrefs = state.preferences || {};
        const curPlanSettings = curPrefs.mealPlanSettings || {};
        const nextCadence = normalizeMealRepeatCadence(curPlanSettings.mealRepeatCadence || state.prefs?.mealRepeatCadence);
        if (key === 'cadenceBreakfast') nextCadence.breakfast = parseInt(val, 10) || DEFAULT_CADENCE.breakfast;
        if (key === 'cadenceLunch') nextCadence.lunch = parseInt(val, 10) || DEFAULT_CADENCE.lunch;
        if (key === 'cadenceDinner') nextCadence.dinner = parseInt(val, 10) || DEFAULT_CADENCE.dinner;
        const updatedPrefs = {
          ...curPrefs,
          mealPlanSettings: {
            ...curPlanSettings,
            mealRepeatCadence: nextCadence
          }
        };
        setPreferences(updatedPrefs);
        Promise.resolve(savePreferences(updatedPrefs)).catch(err =>
          console.warn('[GeneratorConstraintsForm] Failed saving cadence preference:', err)
        );
      }

      if (onRender) onRender();
    };
  });
  container.querySelectorAll('.pp-gen-plan-btn').forEach(btn => {
    btn.onclick = () => {
      if (typeof window.generatePlan === 'function') window.generatePlan();
    };
  });
}
