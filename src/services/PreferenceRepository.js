/**
 * src/services/PreferenceRepository.js
 * Repository for preference and advisory management.
 */
import { db, HOUSEHOLD_ID } from '../config/firebase.js';
import { NETWORK_TIMEOUT_MS } from '../config/systemConfig.js';
import { getState as getStoreState } from '../store/store.js';
import { isDbAvailable } from './RecipeFirestoreRepository.js';

export function whitelistPreferences(preferences) {
  if (!preferences || typeof preferences !== 'object') return {};
  const whitelisted = {};
  const allowedKeys = [
    'nutritionTargets', 'profiles', 'fitScoreParams', 'settings', 'mealPlanSettings', 'activeView',
    'dismissedQualityAdvisories', 'dismissedAdvisories', 'dismissed_advisories',
    'reviewedRecipeMetadata', 'swapPreferences',
    'autoDefaultStrategy', 'autoDefaultCriterion', 'productPriority', 'autoMappingStrategy',
    'gridTemplates', 'favouriteVariantIds', 'exclusions',
    'diet', 'glutenFree', 'dairyFree', 'nutFree',
    'macroTargets', 'fallbackProducts', 'ai', 'updatedAt'
  ];
  const source = { ...preferences };
  if (!Array.isArray(source.favouriteVariantIds) && Array.isArray(source.favoriteVariantIds)) {
    source.favouriteVariantIds = source.favoriteVariantIds;
  }
  Object.keys(source).forEach(key => {
    if (!allowedKeys.includes(key)) return;
    let val = source[key];
    if (val === undefined) return;
    if (key === 'settings' && val && typeof val === 'object') {
      const { theme: _localOnlyTheme, ...cloudSettings } = val;
      val = cloudSettings;
    }
    const serialized = JSON.stringify(val);
    if (serialized === undefined) return;
    const valSizeBytes = new Blob([serialized]).size;
    const maxKeyBytes = key === 'gridTemplates' ? 102400
      : (key === 'reviewedRecipeMetadata' || key === 'favouriteVariantIds' ? 51200 : 10240);
    if (valSizeBytes > maxKeyBytes) return;
    whitelisted[key] = val;
  });
  return whitelisted;
}

export function enforcePayloadSafetyValve(payload) {
  if (!payload || typeof payload !== 'object') return payload;
  let byteSize = new Blob([JSON.stringify(payload)]).size;
  if (byteSize > 819200) {
    const aggressivePurge = (obj) => {
      if (!obj || typeof obj !== 'object') return;
      delete obj.cachedSnapshots;
      delete obj.historyCache;
      delete obj.mealHistorySnapshots;
      Object.keys(obj).forEach(key => {
        if (/cache|snapshot|log/i.test(key)) {
          delete obj[key];
        } else if (key === 'dismissedQualityAdvisories' && Array.isArray(obj[key])) {
          obj[key] = obj[key].slice(-10);
        } else if (obj[key] && typeof obj[key] === 'object') {
          aggressivePurge(obj[key]);
        }
      });
    };
    aggressivePurge(payload);
    byteSize = new Blob([JSON.stringify(payload)]).size;
    if (byteSize > 819200) {
      const hardFallbackPurge = (obj) => {
        if (!obj || typeof obj !== 'object') return;
        delete obj.dismissedQualityAdvisories;
        delete obj.dismissedAdvisories;
        delete obj.dismissed_advisories;
        delete obj.advisoryHistory;
        delete obj.mealHistorySnapshots;
        delete obj.historyCache;
        delete obj.history;
        delete obj.logs;
        Object.keys(obj).forEach(key => {
          if (['dismissedQualityAdvisories', 'dismissedAdvisories', 'dismissed_advisories', 'advisoryHistory', 'history', 'logs'].includes(key)) {
            delete obj[key];
          } else if (obj[key] && typeof obj[key] === 'object') {
            hardFallbackPurge(obj[key]);
          }
        });
      };
      hardFallbackPurge(payload);
      byteSize = new Blob([JSON.stringify(payload)]).size;
    }
    if (byteSize > 819200) {
      throw new Error(`[PreferenceRepository] Emergency Truncation Failed! Payload remains larger than 819,200 bytes (${byteSize} bytes).`);
    }
  }
  return payload;
}

export function prunePreferences(obj) {
  if (!obj || typeof obj !== 'object') return obj;
  const storeState = (typeof getStoreState === 'function') ? getStoreState() : {};
  const currentPreferences = storeState.preferences || storeState || {};
  let cloned;
  try {
    cloned = JSON.parse(JSON.stringify(obj));
  } catch (e) { cloned = obj; }
  const clean = (target) => {
    if (!target || typeof target !== 'object') return;
    for (const key of Object.keys(target)) {
      const val = target[key];
      if (
        (key === 'dismissedQualityAdvisories' || 
         key === 'dismissedAdvisories' || 
         key === 'dismissed_advisories' || 
         key === 'advisoryHistory' || 
         key === 'advisory_history') && 
        Array.isArray(val)
      ) {
        let filtered = val.filter(item => {
          const itemStr = typeof item === 'string' ? item : (item?.key || item?.id || '');
          return !itemStr.startsWith('advisory:recipe-macro-sync:') && !itemStr.startsWith('advisory:recipe-low-cal:');
        });
        if (filtered.length > 50) filtered = filtered.slice(-50);
        target[key] = filtered;
      }
      else if (
        key === 'logs' || 
        key === 'diagnostics' || 
        key === 'snapshots' || 
        key === 'stateSnapshots' || 
        key === 'history' || 
        key === 'telemetry' ||
        key === 'cachedState'
      ) {
        delete target[key];
      }
      else if (val && typeof val === 'object') {
        clean(val);
      }
    }
  };
  clean(cloned);
  if (cloned.userPrefs) {
    if (!cloned.userPrefs.nutritionTargets && currentPreferences.userPrefs?.nutritionTargets) {
      cloned.userPrefs.nutritionTargets = currentPreferences.userPrefs.nutritionTargets;
    }
    if (!cloned.userPrefs.profiles && currentPreferences.userPrefs?.profiles) {
      cloned.userPrefs.profiles = currentPreferences.userPrefs.profiles;
    }
    if (!cloned.userPrefs.activeView && currentPreferences.userPrefs?.activeView) {
      cloned.userPrefs.activeView = currentPreferences.userPrefs.activeView;
    }
  }
  if (!cloned.profiles && currentPreferences.profiles) {
    cloned.profiles = currentPreferences.profiles;
  }
  if (!cloned.nutritionTargets && currentPreferences.nutritionTargets) {
    cloned.nutritionTargets = currentPreferences.nutritionTargets;
  }
  if (!cloned.fitScoreParams && currentPreferences.fitScoreParams) {
    cloned.fitScoreParams = currentPreferences.fitScoreParams;
  }
  if (!cloned.settings && currentPreferences.settings) {
    cloned.settings = currentPreferences.settings;
  }
  let size = 0;
  try {
    size = new TextEncoder().encode(JSON.stringify(cloned)).length;
  } catch (e) {}
  if (size > 400 * 1024) {
    const aggressiveClean = (target) => {
      if (!target || typeof target !== 'object') return;
      for (const key of Object.keys(target)) {
        if (key === 'dismissedQualityAdvisories' || key === 'dismissedAdvisories' || key === 'dismissed_advisories') {
          target[key] = (target[key] || []).slice(-20);
        } else if (key.toLowerCase().includes('cache') || key.toLowerCase().includes('snapshot') || key.toLowerCase().includes('log')) {
          delete target[key];
        } else if (target[key] && typeof target[key] === 'object') {
          aggressiveClean(target[key]);
        }
      }
    };
    aggressiveClean(cloned);
  }
  return cloned;
}

export async function savePreferencesWithAutoPrune(preferences) {
  if (!preferences) return { byteSize: 0, preferences: {} };
  if (preferences.cachedSnapshots) delete preferences.cachedSnapshots;
  if (preferences.historyCache) preferences.historyCache = [];
  if (preferences.mealHistorySnapshots) preferences.mealHistorySnapshots = [];
  if (Array.isArray(preferences.dismissedQualityAdvisories)) {
    preferences.dismissedQualityAdvisories = preferences.dismissedQualityAdvisories.slice(-20);
  }
  const whitelistedPrefs = whitelistPreferences({ ...preferences, updatedAt: new Date().toISOString() });
  const safePrefs = enforcePayloadSafetyValve(whitelistedPrefs);
  if (typeof window !== 'undefined' && window.Store && typeof window.Store.setState === 'function') {
    window.Store.setState({ preferences: safePrefs, userPrefs: safePrefs });
  }
  const storeState = (typeof getStoreState === 'function') ? getStoreState() : {};
  if (storeState) {
    storeState.preferences = safePrefs;
    storeState.userPrefs = safePrefs;
  }
  let finalSize = 0;
  if (isDbAvailable()) {
    const prefRef = db.collection('households').doc(HOUSEHOLD_ID).collection('settings').doc('preferences');
    finalSize = new Blob([JSON.stringify(safePrefs)]).size;
    await prefRef.set(safePrefs, { merge: true });
  }
  return { byteSize: finalSize, preferences: safePrefs };
}

export async function getHouseholdData() {
  if (!isDbAvailable()) return null;
  try {
    const safeGet = async (ref) => {
      if (!ref || typeof ref.get !== 'function') return null;
      try {
        const netPromise = ref.get();
        const timeoutPromise = new Promise((_, reject) =>
          setTimeout(() => reject(new Error('Firestore timeout')), NETWORK_TIMEOUT_MS)
        );
        return await Promise.race([netPromise, timeoutPromise]);
      } catch (_e) {
        try { return await ref.get({ source: 'cache' }); } catch (_ce) { return null; }
      }
    };

    const [rootSnap, taxonomySnap, prefSnap] = await Promise.all([
      safeGet(db.collection('households').doc(HOUSEHOLD_ID)),
      safeGet(db.collection('households').doc(HOUSEHOLD_ID).collection('metadata').doc('taxonomy')),
      safeGet(db.collection('households').doc(HOUSEHOLD_ID).collection('settings').doc('preferences'))
    ]);
    const rootData = rootSnap && rootSnap.exists ? rootSnap.data() : {};
    const taxonomyData = taxonomySnap && taxonomySnap.exists ? taxonomySnap.data() : {};
    const prefData = prefSnap && prefSnap.exists ? prefSnap.data() : {};
    // One-way cold-boot fallback: legacy rootData / rootData.preferences / nested userPrefs fill only fields absent on prefData.
    const mergedSettings = {
      ...(rootData.settings || {}),
      ...(rootData.preferences?.settings || {}),
      ...(prefData.settings || {})
    };
    delete mergedSettings.theme;
    const merged = {
      ...(rootData || {}),
      ...(rootData.preferences || {}),
      ...(rootData.userPrefs || {}),
      ...(taxonomyData || {}),
      ...(prefData.userPrefs || {}),
      ...(prefData || {}),
      settings: mergedSettings
    };
    delete merged.theme;
    delete merged.preferences;
    delete merged.userPrefs;
    return merged;
  } catch (err) {
    console.warn('[PreferenceRepository] Error fetching household data:', err);
    return null;
  }
}

export async function getPreferences() {
  return getHouseholdData();
}

export async function savePreferences(preferences) {
  return savePreferencesWithAutoPrune(preferences);
}

export async function saveHouseholdSwapPreference(ingredientKey, swapData) {
  if (!ingredientKey || !swapData) return;
  const storeState = (typeof getStoreState === 'function') ? getStoreState() : {};
  const currentPreferences = storeState.preferences || {};
  const currentSwaps = currentPreferences.swapPreferences || {};

  const updatedSwaps = {
    ...currentSwaps,
    [ingredientKey]: {
      ...swapData,
      updatedAt: new Date().toISOString()
    }
  };

  const updatedPreferences = {
    ...currentPreferences,
    swapPreferences: updatedSwaps
  };

  return savePreferencesWithAutoPrune(updatedPreferences);
}

export function getHouseholdSwapPreferences() {
  const storeState = (typeof getStoreState === 'function') ? getStoreState() : {};
  return storeState.preferences?.swapPreferences || {};
}

/**
 * Replaces the reviewedRecipeMetadata map with {} in Firestore.
 * Uses update() so Firestore replaces the map field rather than recursively merging {} over existing keys.
 */
export async function clearReviewedRecipeMetadataInDb() {
  if (!isDbAvailable()) return false;
  const prefRef = db.collection('households').doc(HOUSEHOLD_ID).collection('settings').doc('preferences');
  const ts = new Date().toISOString();
  try {
    await prefRef.update({ reviewedRecipeMetadata: {}, updatedAt: ts });
    return true;
  } catch (err) {
    try {
      await prefRef.set({ reviewedRecipeMetadata: {}, updatedAt: ts }, { mergeFields: ['reviewedRecipeMetadata', 'updatedAt'] });
      return true;
    } catch (fallbackErr) {
      console.warn('[PreferenceRepository] clearReviewedRecipeMetadataInDb failed:', fallbackErr);
      return false;
    }
  }
}
