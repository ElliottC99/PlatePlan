import { getState } from '../store/coreState.js';
import store, { setPreferences } from "../store/store.js";
/**
 * src/views/SettingsView.js (v3.39.3)
 * Componentised Settings & Preferences View Function.
 * Composes modular profile components and handles persistence through HouseholdRepository.
 */

import { savePreferences } from '../services/HouseholdRepository.js';
import { HOUSEHOLD_ID } from '../config/firebase.js';
import { hydrateHouseholdData } from '../services/HydrationService.js';
import { renderProfileAllocationCard } from '../components/settings/ProfileAllocationCard.js';
import { renderFitScoreTaperingCard, readFitScoreParamsFromDOM, bindFitScoreTaperingListeners } from '../components/settings/FitScoreTaperingCard.js';
import { renderDietaryExclusionManager } from '../components/settings/DietaryExclusionManager.js';
import { renderHouseholdSyncCard } from '../components/settings/HouseholdSyncCard.js';
import { renderSystemDisplayCard, renderSettingsContainer } from '../components/profile/ProfileSettingsModal.js';
import { renderMacroTargetsForm, renderFallbackProductsTable } from './SettingsRenderService.js';
import { calculateMealSplit } from '../utils/nutritionCalculator.js';
import { getProfileMealTargets } from '../store/coreState.js';



export function getLocalTheme() {
  try {
    return localStorage.getItem('plateplan-appearance')
      || localStorage.getItem('plateplan_appearance')
      || localStorage.getItem('plateplan-theme')
      || 'system';
  } catch (_e) {
    return 'system';
  }
}

// Setup global helpers for Settings interactive elements
if (typeof window !== 'undefined') {
  window.calcBudgets = function() {
    ['elliott', 'chloe'].forEach(pId => {
      const legacyPrefix = pId === 'elliott' ? 'e' : 'c';

      // Dynamic Calorie splits & remainder
      const calBf = Number(document.getElementById(`pp-profile-${pId}-cal-bf`)?.value ?? document.getElementById(`pp-macro-${legacyPrefix}-bf-cal`)?.value ?? 0);
      const calLu = Number(document.getElementById(`pp-profile-${pId}-cal-lu`)?.value ?? document.getElementById(`pp-macro-${legacyPrefix}-lu-cal`)?.value ?? 0);
      const calSn = Number(document.getElementById(`pp-profile-${pId}-cal-sn`)?.value ?? document.getElementById(`pp-macro-${legacyPrefix}-sn-cal`)?.value ?? 0);
      const calDi = Math.max(0, 100 - (calBf + calLu + calSn));
      
      const calDiEl = document.getElementById(`pp-profile-${pId}-cal-di`) || document.getElementById(`pp-macro-${legacyPrefix}-di-cal`);
      if (calDiEl) calDiEl.value = calDi;
      const calSumEl = document.getElementById(`pp-profile-${pId}-cal-sum`);
      if (calSumEl) calSumEl.textContent = `Sum: ${calBf + calLu + calSn + calDi}%`;

      // Dynamic Protein splits & remainder
      const protBf = Number(document.getElementById(`pp-profile-${pId}-prot-bf`)?.value ?? 0);
      const protLu = Number(document.getElementById(`pp-profile-${pId}-prot-lu`)?.value ?? 0);
      const protSn = Number(document.getElementById(`pp-profile-${pId}-prot-sn`)?.value ?? 0);
      const protDi = Math.max(0, 100 - (protBf + protLu + protSn));

      const protDiEl = document.getElementById(`pp-profile-${pId}-prot-di`);
      if (protDiEl) protDiEl.value = protDi;
      const protSumEl = document.getElementById(`pp-profile-${pId}-prot-sum`);
      if (protSumEl) protSumEl.textContent = `Sum: ${protBf + protLu + protSn + protDi}%`;
    });
  };

  window.handleAddExclusionFromInput = function() {
    const input = document.getElementById('pref-exclude-search-input');
    if (!input) return;
    const val = input.value.trim();
    if (!val) return;

    const curPrefs = getState().preferences || getState().userPrefs || {};
    const curShared = Array.isArray(curPrefs.exclusions?.shared) ? [...curPrefs.exclusions.shared] : [];

    const exists = curShared.some(x => {
      const name = typeof x === 'string' ? x : (x.name || '');
      return name.toLowerCase() === val.toLowerCase();
    });

    if (!exists) {
      curShared.push({ name: val });
      const updatedPrefs = {
        ...curPrefs,
        exclusions: { ...(curPrefs.exclusions || {}), shared: curShared }
      };
      setPreferences(updatedPrefs);
      input.value = '';
      renderSettingsView();
    }
  };

  window.handleRemoveExclusion = function(idx) {
    const curPrefs = getState()?.preferences || getState()?.userPrefs || {};
    if (!Array.isArray(curPrefs.exclusions?.shared)) return;
    const nextShared = curPrefs.exclusions.shared.filter((_, i) => i !== idx);
    const updatedPrefs = {
      ...curPrefs,
      exclusions: { ...(curPrefs.exclusions || {}), shared: nextShared }
    };
    setPreferences(updatedPrefs);
    renderSettingsView();
  };

  window.handleAutoDefaultCriterionChange = async function(val) {
    const curState = getState() || {};
    const curPrefs = curState.preferences || curState.userPrefs || {};
    const nextSettings = {
      ...(curState.settings || {}),
      ...(curPrefs.settings || {}),
      autoDefaultStrategy: val,
      autoDefaultCriterion: val
    };
    const updatedPrefs = {
      ...curPrefs,
      autoDefaultStrategy: val,
      autoDefaultCriterion: val,
      settings: nextSettings
    };
    setPreferences(updatedPrefs);

    try {
      await savePreferences(updatedPrefs);
    } catch (err) {
      console.warn('[SettingsView] Failed saving auto-default strategy preference:', err);
    }

    const labelMap = {
      'lowest_absolute_price': 'Lowest Absolute Price (£)',
      'lowest-price': 'Lowest Absolute Price (£)',
      'lowest_unit_price': 'Lowest Unit Price',
      'lowest-unit-price': 'Lowest Unit Price',
      'highest_protein_content': 'Highest Protein Content',
      'highest-protein': 'Highest Protein Content',
      'highest_protein_per_kcal': 'Highest Protein Density',
      'highest_protein_per_pound': 'Highest Protein Value',
      'lowest_calorie_count': 'Lowest Calorie Count',
      'lowest-calories': 'Lowest Calorie Count'
    };
    const label = labelMap[val] || val;

    if (typeof window.sweepAndRecalibrateIngredientDefaults === 'function') {
      try {
        await window.sweepAndRecalibrateIngredientDefaults();
        const { recalculateAllRecipeMacros } = await import('../services/MaintenanceService.js');
        const recResult = await recalculateAllRecipeMacros();
        if (typeof window.showPlatePlanToast === 'function') {
          window.showPlatePlanToast(`Pantry defaults & ${recResult.updatedCount || 0} recipes recalibrated to prioritise ${label}`);
        }
      } catch (err) {
        console.warn('[SettingsView] Recalibration failed on strategy change:', err);
      }
    }
  };

  window.handleManualRecalibrateDefaults = async function() {
    const btn = document.getElementById('btn-recalibrate-defaults');
    if (btn) { btn.disabled = true; btn.textContent = 'Recalibrating...'; }
    try {
      if (typeof window.sweepAndRecalibrateIngredientDefaults === 'function') {
        const updatedCount = await window.sweepAndRecalibrateIngredientDefaults();
        if (typeof window.showPlatePlanToast === 'function') {
          window.showPlatePlanToast(`Pantry defaults recalibrated (${updatedCount} updated).`);
        }
      }
    } catch (err) {
      console.error('[SettingsView] Failed to recalibrate defaults:', err);
      if (typeof window.showPlatePlanToast === 'function') {
        window.showPlatePlanToast('Recalibration failed.');
      }
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '⚡ Recalibrate Pantry Defaults'; }
    }
  };

  window.handleManualRecalibrateRecipeMacros = async function() {
    const btn = document.getElementById('btn-recalibrate-recipes');
    if (btn) { btn.disabled = true; btn.textContent = 'Recalibrating Recipes...'; }
    try {
      const { recalculateAllRecipeMacros } = await import('../services/MaintenanceService.js');
      const res = await recalculateAllRecipeMacros();
      if (res.success) {
        if (typeof window.showPlatePlanToast === 'function') {
          window.showPlatePlanToast(`Recalibrated macros for ${res.updatedCount || 0} recipes in Vault!`);
        }
      } else {
        if (typeof window.showPlatePlanToast === 'function') {
          window.showPlatePlanToast('Recipe recalibration failed: ' + (res.error || 'Unknown error'));
        }
      }
    } catch (err) {
      console.error('[SettingsView] Failed to recalculate recipe macros:', err);
      if (typeof window.showPlatePlanToast === 'function') {
        window.showPlatePlanToast('Recipe recalibration error.');
      }
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '⚡ Recalibrate Recipe Macros from Optimal Defaults'; }
    }
  };

}
  
export function generateHouseholdInviteLink() {
  const householdId = window.activeHouseholdId || HOUSEHOLD_ID;
  const url = `${window.location.origin}${window.location.pathname}?household=${encodeURIComponent(householdId)}`;
  navigator.clipboard.writeText(url).then(() => {
    if (typeof window.showPlatePlanToast === 'function') {
      window.showPlatePlanToast('Household invite link copied to clipboard!');
    }
  }).catch(() => {
    import('../components/pantry/ReorganiseModalUI.js').then(m => m.showCustomCopyModal?.('Household Invite Link', url));
  });
}

export function renderSettingsView() {
  const container = document.getElementById('view-prefs') || document.getElementById('view-settings');
  if (!container) return;

  const prefs = getState()?.preferences || getState()?.userPrefs || {};
  const settings = getState()?.settings || {};

  // Delegate directly to ES6 modular components
  const householdHtml = renderHouseholdSyncCard(settings);
  const dietaryHtml = renderDietaryExclusionManager(prefs, settings);
  const profileHtml = renderProfileAllocationCard(prefs);
  const taperingHtml = renderFitScoreTaperingCard(prefs);
  const systemHtml = renderSystemDisplayCard(getLocalTheme(), 'v3.39.6 (ES6 Modern)');
  const macrosHtml = renderMacroTargetsForm(prefs.macroTargets);
  const fallbackHtml = renderFallbackProductsTable(prefs.fallbackProducts);

  container.innerHTML = renderSettingsContainer(householdHtml, dietaryHtml, `${profileHtml}${taperingHtml}`, systemHtml, macrosHtml, fallbackHtml);
  bindFitScoreTaperingListeners(container);

  // Attach Recipe Audit modal listener
  const recipeAuditBtn = container.querySelector('#pp-recipe-audit-btn');
  if (recipeAuditBtn) {
    recipeAuditBtn.onclick = () => {
      if (typeof window.openRecipeAuditModal === 'function') {
        window.openRecipeAuditModal();
      }
    };
  }

  // Attach Save listener
  const saveBtn = container.querySelector('#pp-save-settings-btn');
  if (saveBtn) {
    saveBtn.onclick = async () => {
      saveBtn.disabled = true;
      saveBtn.textContent = 'Saving...';

      const autoDefCrit = container.querySelector('#auto-default-strategy')?.value || container.querySelector('#pp-setting-auto-default-criterion')?.value || 'lowest_absolute_price';

      const profiles = {};
      ['elliott', 'chloe'].forEach(pId => {
        const legacyPrefix = pId === 'elliott' ? 'e' : 'c';
        const calInput = container.querySelector(`#pp-profile-${pId}-cal`) || container.querySelector(`#pp-macro-${legacyPrefix}-cal`);
        const protInput = container.querySelector(`#pp-profile-${pId}-prot`) || container.querySelector(`#pp-macro-${legacyPrefix}-prot`);
        
        const dailyKcal = Number(calInput?.value || 0);
        const dailyProtein = Number(protInput?.value || 0);

        const calBf = Number(container.querySelector(`#pp-profile-${pId}-cal-bf`)?.value ?? container.querySelector(`#pp-macro-${legacyPrefix}-bf-cal`)?.value ?? 0);
        const calLu = Number(container.querySelector(`#pp-profile-${pId}-cal-lu`)?.value ?? container.querySelector(`#pp-macro-${legacyPrefix}-lu-cal`)?.value ?? 0);
        const calSn = Number(container.querySelector(`#pp-profile-${pId}-cal-sn`)?.value ?? container.querySelector(`#pp-macro-${legacyPrefix}-sn-cal`)?.value ?? 0);
        const calDi = Math.max(0, 100 - (calBf + calLu + calSn));

        const protBf = Number(container.querySelector(`#pp-profile-${pId}-prot-bf`)?.value ?? 0);
        const protLu = Number(container.querySelector(`#pp-profile-${pId}-prot-lu`)?.value ?? 0);
        const protSn = Number(container.querySelector(`#pp-profile-${pId}-prot-sn`)?.value ?? 0);
        const protDi = Math.max(0, 100 - (protBf + protLu + protSn));

        profiles[pId] = {
          enabled: true,
          name: pId.charAt(0).toUpperCase() + pId.slice(1),
          dailyKcal,
          dailyProtein,
          calorieSplits: { breakfast: calBf, lunch: calLu, snack: calSn, dinner: calDi },
          proteinSplits: { breakfast: protBf, lunch: protLu, snack: protSn, dinner: protDi }
        };
      });

      const nutritionTargets = {};
      for (const [pId, pData] of Object.entries(profiles)) {
        const bfK = Math.round((pData.calorieSplits.breakfast / 100) * pData.dailyKcal);
        const luK = Math.round((pData.calorieSplits.lunch / 100) * pData.dailyKcal);
        const snK = Math.round((pData.calorieSplits.snack / 100) * pData.dailyKcal);
        const diK = Math.max(0, pData.dailyKcal - (bfK + luK + snK));

        const bfP = Math.round((pData.proteinSplits.breakfast / 100) * pData.dailyProtein);
        const luP = Math.round((pData.proteinSplits.lunch / 100) * pData.dailyProtein);
        const snP = Math.round((pData.proteinSplits.snack / 100) * pData.dailyProtein);
        const diP = Math.max(0, pData.dailyProtein - (bfP + luP + snP));

        nutritionTargets[pId] = {
          dailyKcal: pData.dailyKcal,
          dailyProtein: pData.dailyProtein,
          meals: {
            breakfast: { kcal: bfK, protein: bfP },
            lunch: { kcal: luK, protein: luP },
            dinner: { kcal: diK, protein: diP },
            snacking: { kcal: snK, protein: snP }
          }
        };
      }

      const fitScoreParams = readFitScoreParamsFromDOM(container);
      const newTheme = container.querySelector('#pp-setting-theme')?.value || 'system';
      applyTheme(newTheme);

      const curPrefs = getState().preferences || getState().userPrefs || {};
      const nextSettings = {
        ...(getState().settings || {}),
        ...(curPrefs.settings || {}),
        autoDefaultStrategy: autoDefCrit,
        autoDefaultCriterion: autoDefCrit
      };
      delete nextSettings.theme;

      const updatedPrefs = {
        ...curPrefs,
        diet: container.querySelector('#pp-setting-diet')?.value || 'none',
        glutenFree: !!container.querySelector('#pp-setting-gf')?.checked,
        dairyFree: !!container.querySelector('#pp-setting-df')?.checked,
        nutFree: !!container.querySelector('#pp-setting-nutfree')?.checked,
        autoDefaultStrategy: autoDefCrit,
        autoDefaultCriterion: autoDefCrit,
        profiles,
        nutritionTargets,
        fitScoreParams,
        settings: nextSettings
      };

      setPreferences(updatedPrefs);

      // Persist to Firestore (settings/preferences only; theme stays device-local in localStorage)
      await savePreferences(updatedPrefs);

      // Dispatch CustomEvent to notify PlannerView and all reactive listeners
      document.dispatchEvent(new CustomEvent('plateplan:state-changed', { detail: { type: 'preferences', data: updatedPrefs } }));
      window.dispatchEvent(new CustomEvent('plateplan:preferences-updated', { detail: updatedPrefs }));

      if (typeof window.renderPlanner === 'function') {
        try { window.renderPlanner(); } catch(_e) {}
      } else if (typeof window.renderPlan === 'function') {
        try { window.renderPlan(); } catch(_e) {}
      }

      saveBtn.disabled = false;
      saveBtn.textContent = '✓ Preferences Saved';
      saveBtn.style.background = 'var(--tint-color)';
      setTimeout(() => {
        saveBtn.textContent = 'Save Preferences';
        saveBtn.style.background = 'var(--tint-color)';
      }, 1800);
    };
  }

  // Attach immediate theme change listener
  const themeSelect = container.querySelector('#pp-setting-theme');
  if (themeSelect) {
    themeSelect.onchange = (e) => {
      const selectedTheme = e.target.value || 'system';
      applyTheme(selectedTheme);
    };
  }

  // Attach Refresh Data listener
  const refreshBtn = container.querySelector('#pp-refresh-data-btn');
  if (refreshBtn) {
    refreshBtn.onclick = () => {
      console.log('[Settings v3.14.3] Triggering household data refresh...');
      hydrateHouseholdData();
    };
  }

  // Attach Invite Link listener
  const inviteBtn = container.querySelector('[data-action="generate-invite-link"]');
  if (inviteBtn) {
    inviteBtn.onclick = () => generateHouseholdInviteLink();
  }
}

export function applyTheme(theme = 'system') {
  if (typeof document === 'undefined') return;
  if (theme === 'system') {
    delete document.documentElement.dataset.theme;
    document.documentElement.classList.remove('theme-dark', 'theme-light');
    if (document.documentElement.style) {
      document.documentElement.style.colorScheme = 'light dark';
    }
  } else {
    document.documentElement.dataset.theme = theme;
    document.documentElement.classList.remove('theme-dark', 'theme-light');
    document.documentElement.classList.add(`theme-${theme}`);
    if (document.documentElement.style) {
      document.documentElement.style.colorScheme = theme;
    }
  }
  try {
    localStorage.setItem('plateplan-appearance', theme);
    localStorage.setItem('plateplan_appearance', theme);
    localStorage.setItem('plateplan-theme', theme);
  } catch (_e) {}
}

import { subscribe } from '../store/store.js';

let settingsUnsub = null;
let settingsTimer = null;

export function mount(container) {
  if (typeof renderSettingsView === 'function') {
    renderSettingsView();
  }
  settingsUnsub = subscribe('preferences', (prefs) => {
    if (typeof renderSettingsView === 'function') {
      renderSettingsView();
    }
  });
}

export function unmount() {
  if (typeof settingsUnsub === 'function') {
    settingsUnsub();
    settingsUnsub = null;
  }
  if (settingsTimer) {
    clearTimeout(settingsTimer);
    settingsTimer = null;
  }
}
