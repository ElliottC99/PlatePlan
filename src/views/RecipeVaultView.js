import { getState } from '../store/coreState.js';
import store from "../store/store.js";
/**
 * src/views/RecipeVaultView.js (v3.20.15)
 * Atomic Recipe Vault Component & Actions Module.
 * Decoupled from direct Firestore SDK, pure reactive Store interactions.
 * Features real-time Cloud subscription synchronization and DocumentFragment rendering.
 */
import { savePreferences, saveRecipe } from '../services/HouseholdRepository.js';
import { showPrompt } from '../components/ui/DialogHelpers.js';
import { renderVaultRecipeCard, getNormalizedRecipeTypes } from '../components/vault/VaultRecipeCard.js';
import { renderVaultGridContainer } from '../components/vault/VaultGridContainer.js';
import * as VaultFilterToolbar from '../components/vault/VaultFilterToolbar.js';
import { calculateMealFitScore } from '../utils/fitScoreCalculator.js';
import { getSortedRecipes } from '../services/FitScoreService.js';
import { formatRecipeIngredientRow, renderRecipeIngredientsListHTML } from '../components/recipe/RecipeDetailModalUI.js';
import { subscribe, setPreferences, updateRecipeInStore } from '../store/store.js';
import { findDuplicateRecipeClusters, mergeDuplicateRecipeCluster } from '../services/RecipeFirestoreRepository.js';
import { normalizeSearchText, tokenizeSearchQuery, matchesSearchQuery } from '../utils/searchUtils.js';
import { escapeHtml, escapeAttr } from '../utils/stringUtils.js';

export { renderVaultRecipeCard, getNormalizedRecipeTypes, renderVaultGridContainer, VaultFilterToolbar, calculateMealFitScore, getSortedRecipes, formatRecipeIngredientRow, renderRecipeIngredientsListHTML, findDuplicateRecipeClusters, mergeDuplicateRecipeCluster };

let currentRecipeSearchQuery = '';
let vaultFilterNeedsFixingOnly = false;

export async function toggleRecipeNeedsFixing(recipeId, options = {}) {
  const recipes = getState()?.recipes || [];
  const recipe = recipes.find(r => String(r.id) === String(recipeId));
  if (!recipe) return null;

  const isCurrentlyFlagged = Boolean(recipe.needsFixing);
  let nextFlag = !isCurrentlyFlagged;
  let nextNote = '';
  const wasDetailModalOpen = Boolean(
    typeof document !== 'undefined' &&
    document.getElementById('view-modal-wrap')?.classList.contains('open') &&
    String(document.getElementById('modal-recipe-flag-btn')?.dataset.recipeId) === String(recipeId)
  );

  if (options.forceClear) {
    nextFlag = false;
  } else if (nextFlag) {
    if (options.note !== undefined) {
      nextNote = String(options.note || '').trim();
    } else if (options.prompt !== false && typeof showPrompt === 'function' && typeof document !== 'undefined') {
      const entered = await showPrompt({
        title: `Flag "${recipe.name || recipe.title || 'Recipe'}" for Update`,
        message: 'Optional note on what needs fixing (leave blank to flag immediately). Flagged recipes are excluded from meal plans until cleared.',
        defaultValue: recipe.needsFixingNote || ''
      });
      if (entered === null) {
        if (wasDetailModalOpen && typeof window !== 'undefined' && typeof window.refreshRecipePreview === 'function') {
          window.refreshRecipePreview(recipe);
        }
        return null;
      }
      nextNote = String(entered || '').trim();
    }
  }

  const updated = {
    ...recipe,
    needsFixing: nextFlag,
    needsFixingNote: nextFlag ? nextNote : '',
    needsFixingAt: nextFlag ? new Date().toISOString() : null,
    updatedAt: new Date().toISOString()
  };

  updateRecipeInStore(updated);
  try {
    await saveRecipe(updated);
  } catch (err) {
    console.warn('[RecipeVaultView] Failed saving needsFixing flag:', err);
  }

  if (typeof window !== 'undefined') {
    if (typeof window.renderRecipeVault === 'function') window.renderRecipeVault();
    if (typeof window.updateDataQualityBadge === 'function') window.updateDataQualityBadge();
    if (typeof window.renderDataQualityView === 'function' && document.getElementById('view-data')?.classList.contains('active')) {
      window.renderDataQualityView();
    }
    if (wasDetailModalOpen) {
      if (typeof window.refreshRecipePreview === 'function') {
        window.refreshRecipePreview(updated);
      } else if (typeof window.openRecipePreview === 'function') {
        window.openRecipePreview(recipeId);
      }
    }
    if (typeof window.showPlatePlanToast === 'function') {
      window.showPlatePlanToast(
        nextFlag
          ? `🚩 Flagged "${recipe.name || recipe.title}" for update (excluded from meal plans)`
          : `✅ Cleared fix flag on "${recipe.name || recipe.title}"`
      );
    }
  }

  return updated;
}

if (typeof window !== 'undefined') {
  window.toggleRecipeNeedsFixing = toggleRecipeNeedsFixing;
}

export function hasVariantFavoritingInitialized() {
  const state = getState() || {};
  const prefs = state.preferences || state.userPrefs || state.prefs || {};
  const list = prefs.favouriteVariantIds || prefs.favoriteVariantIds;
  return Array.isArray(list);
}

export function ensureVariantFavoritingPrefs() {
  const state = getState() || {};
  if (!state.preferences) state.preferences = {};
  const prefs = state.preferences;
  const existing = prefs.favouriteVariantIds
    || prefs.favoriteVariantIds
    || state.userPrefs?.favouriteVariantIds
    || state.userPrefs?.favoriteVariantIds;

  if (!Array.isArray(existing)) {
    prefs.favouriteVariantIds = (state.recipes || [])
      .filter(r => r?.id && (r.isFavourite || r.isFavorite))
      .map(r => `${r.id}_original`);
  } else {
    prefs.favouriteVariantIds = existing;
  }

  state.userPrefs = prefs;
  return prefs.favouriteVariantIds;
}

export function isRecipeVariantFavourite(recipeId, variantKey = 'original') {
  const list = ensureVariantFavoritingPrefs();
  const key = `${recipeId}_${variantKey}`;
  return list.includes(key);
}

export async function toggleRecipeFavourite(recipeId, event, variantKey = 'original') {
  if (event) {
    event.stopPropagation();
    event.preventDefault();
  }
  const r = (getState()?.recipes || []).find(x => x.id === recipeId);
  if (!r) return;
  const currentList = [...ensureVariantFavoritingPrefs()];
  const key = `${recipeId}_${variantKey}`;
  const idx = currentList.indexOf(key);
  const willBeFav = (idx === -1);
  if (willBeFav) {
    currentList.push(key);
  } else {
    currentList.splice(idx, 1);
  }
  const updatedPrefs = {
    ...(getState()?.preferences || {}),
    favouriteVariantIds: currentList
  };
  setPreferences(updatedPrefs);

  const isNowFav = currentList.includes(`${r.id}_original`) || currentList.includes(`${r.id}_enhanced`);
  r.isFavourite = isNowFav;
  r.isFavorite = isNowFav;
  r.updatedAt = new Date().toISOString();

  try {
    await savePreferences(updatedPrefs);
  } catch (e) {
    console.warn('[RecipeVault] Failed to save favourite preferences:', e);
  }

  document.dispatchEvent(new CustomEvent('plateplan:state:recipes', { detail: getState()?.recipes }));
  renderRecipeVault();

  if (typeof window.previewBaseRecipe !== 'undefined' && window.previewBaseRecipe && window.previewBaseRecipe.id === recipeId) {
    window.previewBaseRecipe.isFavourite = r.isFavourite;
    window.previewBaseRecipe.isFavorite = r.isFavorite;
    const activeKey = (typeof window.currentViewTab !== 'undefined' && window.currentViewTab === 'enhanced') ? 'enhanced' : 'original';
    const isCurrentActiveFav = isRecipeVariantFavourite(recipeId, activeKey);
    const favBtn = document.getElementById('modal-recipe-fav-btn');
    if (favBtn) {
      favBtn.classList.toggle('active', isCurrentActiveFav);
      const svg = favBtn.querySelector('svg');
      if (svg) svg.setAttribute('fill', isCurrentActiveFav ? 'currentColor' : 'none');
      favBtn.setAttribute('aria-label', isCurrentActiveFav ? 'Remove from favourites' : 'Add to favourites');
      favBtn.setAttribute('title', isCurrentActiveFav ? 'Favourited' : 'Add to favourites');
    }
    const navSub = document.querySelector('.recipe-view-nav-subtitle');
    if (navSub) {
      const existingTag = navSub.querySelector('.fav-tag');
      if (isCurrentActiveFav && !existingTag) {
        navSub.insertAdjacentHTML('afterbegin', '<span class="tag fav-tag" style="background:#fee2e2;color:#ef4444;border-color:#fca5a5;font-weight:600">❤️ Favourite</span> ');
      } else if (!isCurrentActiveFav && existingTag) {
        existingTag.remove();
      }
    }
  }
  const variantLabel = variantKey === 'enhanced' ? 'Enhanced' : 'Original';
  if (typeof window.showPlatePlanToast === 'function') {
    window.showPlatePlanToast(willBeFav ? `Added "${r.name} (${variantLabel})" to favourites ❤️` : `Removed "${r.name} (${variantLabel})" from favourites`);
  }
}

export function toggleVaultFavouritesFilter() {
  if (typeof window.vaultFilterFavouritesOnly !== 'undefined') {
    window.vaultFilterFavouritesOnly = !window.vaultFilterFavouritesOnly;
  } else {
    window.vaultFilterFavouritesOnly = true;
  }
  renderRecipeVault();
}

let _lastVaultGridContext = { mealType: 'all', activeProfile: 'everyone' };

export function renderRecipeGrid(recipesToRender) {
  const list = document.getElementById('vault-list');
  if (!list) return;

  const ftEl = document.getElementById('filter-type');
  const fwEl = document.getElementById('filter-who');
  const ft = ftEl ? ftEl.value : 'all';
  const fw = fwEl ? fwEl.value : 'all';
  const fwNorm = String(fw || 'all').toLowerCase();
  const activeProfile = (fwNorm === 'elliott' || fwNorm === 'chloe') ? fwNorm : 'everyone';
  const sort = document.getElementById('vault-sort')?.value || 'fit-desc';
  const selectedMealType = ft !== 'all' ? ft : 'all';

  const sortedRecipes = getSortedRecipes(recipesToRender || [], sort, selectedMealType, { activeProfile });
  _lastVaultGridContext = { mealType: selectedMealType, activeProfile };

  if (!sortedRecipes.length) {
    list.innerHTML = renderVaultGridContainer({ recipes: [] });
    return;
  }

  list.innerHTML = renderVaultGridContainer({ recipes: sortedRecipes, mealType: selectedMealType, activeProfile });

  if (!list.hasAttribute('data-delegated')) {
    list.addEventListener('click', (e) => {
      const target = e.target.closest('[data-action]');
      if (!target) return;
      const action = target.dataset.action;
      const recipeId = target.dataset.recipeId;
      const variant = target.dataset.variant || 'original';
      
      if (action === 'view-recipe') {
        if (typeof window.viewRecipe === 'function') window.viewRecipe(recipeId, null, variant, _lastVaultGridContext.activeProfile, target.dataset.mealType || _lastVaultGridContext.mealType);
      } else if (action === 'toggle-favorite') {
        if (typeof window.toggleRecipeFavourite === 'function') window.toggleRecipeFavourite(recipeId, e, variant);
      } else if (action === 'open-recipe-actions') {
        if (typeof window.openRecipeActions === 'function') window.openRecipeActions(e, recipeId, variant);
      } else if (action === 'open-enhanced-recipe-actions') {
        if (typeof window.openEnhancedRecipeActions === 'function') window.openEnhancedRecipeActions(e, recipeId);
      } else if (action === 'open-fit-details') {
        if (typeof window.openRecipePreview === 'function') window.openRecipePreview(recipeId, variant);
      }
    });
    list.setAttribute('data-delegated', 'true');
  }
}

export function handleRecipeSearch(query) {
  currentRecipeSearchQuery = (query || '').toLowerCase().trim();
  renderRecipeVault();
}

let _dedupCacheRef = null;
let _dedupCacheLen = -1;
let _dedupCacheCount = 0;
const _recipeSearchTextCache = new WeakMap();

function getFastRecipeSearchText(r, types) {
  const cached = _recipeSearchTextCache.get(r);
  if (cached !== undefined) return cached;
  const enh = r.enhanced;
  const collectIngText = (list) => (Array.isArray(list) ? list : []).map(ing => {
    if (!ing) return '';
    if (typeof ing === 'string') return ing;
    return [ing.name, ing.ingredientName, ing.family, ing.subtypeName, ing.subtype, ing.productName, ing.brand, ing.raw].filter(Boolean).join(' ');
  });
  const text = normalizeSearchText([
    r.name,
    r.title,
    r.category,
    r.source,
    r.sourceBook,
    r.notes,
    r.who,
    ...(types || []),
    ...(Array.isArray(r.tags) ? r.tags : []),
    ...collectIngText(r.ingredients),
    ...(Array.isArray(r.ingredientSections) ? r.ingredientSections.flatMap(s => collectIngText(s?.ingredients)) : []),
    enh?.name,
    enh?.title,
    enh?.changes,
    ...collectIngText(enh?.ingredients),
    ...(Array.isArray(enh?.ingredientSections) ? enh.ingredientSections.flatMap(s => collectIngText(s?.ingredients)) : [])
  ].filter(Boolean).join(' '));
  _recipeSearchTextCache.set(r, text);
  return text;
}

export function renderRecipeVault() {
  if (typeof window !== 'undefined') window.renderRecipeVault = renderRecipeVault;
  const ftEl = document.getElementById('filter-type');
  const fwEl = document.getElementById('filter-who');
  const ft = ftEl ? ftEl.value : 'all';
  const fw = fwEl ? fwEl.value : 'all';
  const searchInput = document.getElementById('recipe-search-input') || document.getElementById('vault-search');
  if (searchInput && searchInput.value && !currentRecipeSearchQuery) {
    currentRecipeSearchQuery = searchInput.value.trim().toLowerCase();
  }
  const q = currentRecipeSearchQuery;
  const list = document.getElementById('vault-list');

  const allRecipesForDedup = getState()?.recipes || (window.Store && typeof window.Store.getState === 'function' ? window.Store.getState().recipes : []) || [];
  const favListForDedup = ensureVariantFavoritingPrefs();
  if (_dedupCacheRef !== allRecipesForDedup || _dedupCacheLen !== allRecipesForDedup.length) {
    _dedupCacheRef = allRecipesForDedup;
    _dedupCacheLen = allRecipesForDedup.length;
    _dedupCacheCount = findDuplicateRecipeClusters(allRecipesForDedup, favListForDedup).length;
  }
  const clusterCount = _dedupCacheCount;

  // Inject Recipe Actions Bar once and update deduplicate count in place
  let actionsBar = list?.parentElement?.querySelector('.recipe-actions-bar');
  if (!actionsBar && list?.parentElement) {
    actionsBar = document.createElement('div');
    actionsBar.className = 'recipe-actions-bar';
    actionsBar.style.display = 'flex';
    actionsBar.style.gap = '6px';
    actionsBar.style.marginBottom = '10px';
    actionsBar.style.flexWrap = 'wrap';
    actionsBar.innerHTML = `
      <button id="btn-manual-recipe" class="btn primary sm">Create Recipe</button>
      <button id="btn-import-recipe" class="btn secondary sm">Paste & Parse Recipes</button>
      <button id="btn-dedup-recipe" class="btn ghost sm" style="font-weight:600; color:var(--text);">
        🧹 Deduplicate Recipes
      </button>
      <button id="btn-filter-needs-fixing" class="btn ghost sm" aria-pressed="false" style="font-weight:700;">
        🚩 Needs Fixing (0)
      </button>
    `;
    list.parentElement.insertBefore(actionsBar, list);

    const btnNeedsFixing = actionsBar.querySelector('#btn-filter-needs-fixing');
    if (btnNeedsFixing) {
      btnNeedsFixing.addEventListener('click', () => {
        vaultFilterNeedsFixingOnly = !vaultFilterNeedsFixingOnly;
        renderRecipeVault();
      });
    }

    const btnManual = actionsBar.querySelector('#btn-manual-recipe');
    if (btnManual) {
      btnManual.addEventListener('click', () => {
        if (typeof window.openRecipeWizard === 'function') window.openRecipeWizard('manual');
        else if (typeof window.openRecipeEditor === 'function') window.openRecipeEditor();
      });
    }
    const btnImport = actionsBar.querySelector('#btn-import-recipe');
    if (btnImport) {
      btnImport.addEventListener('click', () => {
        if (typeof window.openRecipeWizard === 'function') window.openRecipeWizard('bulk');
        else if (typeof window.openBulkRecipeImporterModal === 'function') window.openBulkRecipeImporterModal();
      });
    }
    const btnDedup = actionsBar.querySelector('#btn-dedup-recipe');
    if (btnDedup) {
      btnDedup.addEventListener('click', () => {
        openRecipeDeduplicationModal();
      });
    }
  }
  const btnDedup = actionsBar?.querySelector('#btn-dedup-recipe');
  if (btnDedup) {
    const nextLabel = `🧹 Deduplicate Recipes ${clusterCount > 0 ? `(${clusterCount})` : ''}`.trim();
    if (btnDedup.textContent.trim() !== nextLabel) {
      btnDedup.textContent = nextLabel;
    }
    btnDedup.style.background = clusterCount > 0 ? 'var(--surface2)' : '';
  }



  const flaggedCount = allRecipesForDedup.filter(r => r && r.needsFixing).length;
  const btnNeedsFixing = actionsBar?.querySelector('#btn-filter-needs-fixing');
  if (btnNeedsFixing) {
    btnNeedsFixing.textContent = `🚩 Needs Fixing (${flaggedCount})`;
    btnNeedsFixing.setAttribute('aria-pressed', vaultFilterNeedsFixingOnly ? 'true' : 'false');
    btnNeedsFixing.style.display = (flaggedCount > 0 || vaultFilterNeedsFixingOnly) ? '' : 'none';
    btnNeedsFixing.style.background = vaultFilterNeedsFixingOnly ? 'var(--badge-amber-bg, #fef3c7)' : '';
    btnNeedsFixing.style.color = vaultFilterNeedsFixingOnly ? 'var(--badge-amber-text, #92400e)' : 'var(--text)';
    btnNeedsFixing.style.border = vaultFilterNeedsFixingOnly ? '1px solid var(--badge-amber-border, #fcd34d)' : '';
  }

  const favFilterBtn = document.getElementById('vault-filter-fav');
  const isFavOnly = typeof window.vaultFilterFavouritesOnly !== 'undefined' ? window.vaultFilterFavouritesOnly : false;
  if (favFilterBtn) {
    favFilterBtn.classList.toggle('active', !!isFavOnly);
    favFilterBtn.setAttribute('aria-pressed', isFavOnly ? 'true' : 'false');
  }

  ensureVariantFavoritingPrefs();
  const fwNorm = String(fw || 'all').toLowerCase();

  const allRecipes = getState()?.recipes || (window.Store && typeof window.Store.getState === 'function' ? window.Store.getState().recipes : []) || [];
  const ftNorm = String(ft || 'all').toLowerCase();
  const searchTokens = q ? tokenizeSearchQuery(q) : [];
  const recipes = allRecipes.filter(r => {
    if (vaultFilterNeedsFixingOnly && !r.needsFixing) return false;
    if (isFavOnly) {
      const hasAnyFav = isRecipeVariantFavourite(r.id, 'original') || isRecipeVariantFavourite(r.id, 'enhanced') || (!hasVariantFavoritingInitialized() && (r.isFavourite || r.isFavorite));
      if (!hasAnyFav) return false;
    }
    const rWhoNorm = String(r.who || 'both').toLowerCase();
    const matchesWho = fwNorm === 'all' || rWhoNorm === fwNorm || (fwNorm === 'both' && (rWhoNorm === 'both' || !r.who));
    if (!matchesWho) return false;

    const types = getNormalizedRecipeTypes(r);
    if (ftNorm !== 'all' && !types.includes(ftNorm)) return false;

    if (searchTokens.length === 0) return true;
    return matchesSearchQuery(searchTokens, '', getFastRecipeSearchText(r, types));
  });

  renderRecipeGrid(recipes);
  bindSearchListeners();
  
  if (!window.__vaultGlobalListener) {
    window.__vaultGlobalListener = true;
    
    // Handle Filter Changes
    document.addEventListener('change', (e) => {
      if (e.target.matches('#filter-type, #filter-who, #vault-sort, .pp-vault-filter-input')) {
        if (typeof window.renderRecipeVault === 'function') window.renderRecipeVault();
      }
    });

    // Handle Dropdown Clipping (Bottom Viewport Collision)
    document.addEventListener('click', (e) => {
      const moreBtn = e.target.closest('.btn-more, [data-action="toggle-menu"]');
      if (moreBtn) {
        const menu = moreBtn.parentElement.querySelector('.dropdown-menu, .menu-options');
        if (menu) {
          const rect = moreBtn.getBoundingClientRect();
          // If button is within 150px of the bottom of the screen, pop upwards
          if (rect.bottom > window.innerHeight - 150) {
            menu.style.top = 'auto';
            menu.style.bottom = '100%';
          } else {
            menu.style.top = '100%';
            menu.style.bottom = 'auto';
          }
        }
      }
    });
  }
}

let _recipeSearchDebounceTimer = null;

function bindSearchListeners() {
  const searchEl = document.getElementById('recipe-search-input') || document.getElementById('vault-search') || document.getElementById('global-search-input');
  if (searchEl && !searchEl.__recipeSearchBound) {
    searchEl.__recipeSearchBound = true;
    searchEl.addEventListener('input', (e) => {
      const val = e.target.value;
      clearTimeout(_recipeSearchDebounceTimer);
      _recipeSearchDebounceTimer = setTimeout(() => {
        handleRecipeSearch(val);
      }, 120);
    });
    searchEl.addEventListener('search', (e) => {
      clearTimeout(_recipeSearchDebounceTimer);
      handleRecipeSearch(e.target.value);
    });
  }
}

// Global Aliases Mount removed for migration to module-based interaction


let vaultUnsub = null;
let vaultTimer = null;

function handlePreferencesUpdated() {
  if (getState()?.recipes) {
    getState().recipes.forEach(r => {
      delete r._computedFitScore;
      delete r._computedFitResult;
    });
  }
  if (typeof renderRecipeVault === 'function') {
    renderRecipeVault();
  }
}

export function mount(container) {
  if (typeof renderRecipeVault === 'function') {
    renderRecipeVault();
  }
  bindSearchListeners();

  if (container && !container.__vaultFilterDelegated) {
    container.__vaultFilterDelegated = true;
    container.addEventListener('change', (e) => {
      if (e.target.matches('.pp-vault-filter-input')) {
        renderRecipeVault();
      }
    });
  }

  // Note: recipes subscription is handled centrally in main.js (gated on #view-vault.active)
  // to avoid rendering the Vault twice on every recipe state update.

  // Re-render on hydration or preference changes
  document.addEventListener('plateplan:state:preferences', handlePreferencesUpdated);
  document.addEventListener('plateplan:state:hydrated', handlePreferencesUpdated);
  window.addEventListener('plateplan:preferences-updated', handlePreferencesUpdated);
}

export function handleVaultSortChange(val) {
  const sortSelect = document.getElementById('vault-sort');
  if (sortSelect && val) {
    sortSelect.value = val;
  }
  renderRecipeVault();
}

export function closeRecipeDeduplicationModal() {
  const wrap = document.getElementById('view-modal-wrap');
  if (wrap) {
    wrap.classList.remove('open');
    document.body.style.overflow = '';
  }
}

export function openRecipeDeduplicationModal() {
  let wrap = document.getElementById('view-modal-wrap');
  let content = document.getElementById('view-modal-content');
  if (!wrap) {
    wrap = document.createElement('div');
    wrap.id = 'view-modal-wrap';
    wrap.className = 'modal-wrap';
    document.body.appendChild(wrap);
  }
  if (!content) {
    content = document.createElement('div');
    content.id = 'view-modal-content';
    content.className = 'modal';
    wrap.appendChild(content);
  }

  const state = getState() || {};
  const allRecipes = state.recipes || (window.Store && typeof window.Store.getState === 'function' ? window.Store.getState().recipes : []) || [];
  const favList = ensureVariantFavoritingPrefs();
  const clusters = findDuplicateRecipeClusters(allRecipes, favList);

  if (clusters.length === 0) {
    content.innerHTML = `
      <div style="padding:28px 24px; max-width:480px; width:100%; margin:0 auto; background:var(--surface,#fff); border-radius:14px; position:relative; box-shadow:0 10px 25px rgba(0,0,0,0.15); text-align:center;">
        <div style="font-size:36px; margin-bottom:8px;">🎉</div>
        <h3 style="margin:0 0 8px 0; font-size:1.15rem; font-weight:750; color:var(--text,#1c1917);">All Recipes Unique</h3>
        <p style="font-size:12.5px; color:var(--text2,#78716c); margin:0 0 20px 0;">No duplicate recipe clusters detected across your Recipe Vault.</p>
        <button type="button" class="btn sm primary" id="btn-rec-dedup-done" style="padding:6px 18px; font-weight:650;">Done</button>
      </div>
    `;
    wrap.style.setProperty('z-index', '25005', 'important');
    content.style.setProperty('z-index', '25005', 'important');
    wrap.classList.add('open');
    document.body.style.overflow = 'hidden';

    const doneBtn = content.querySelector('#btn-rec-dedup-done');
    if (doneBtn) doneBtn.onclick = closeRecipeDeduplicationModal;
    return;
  }

  content.innerHTML = `
    <div style="padding:24px; max-width:620px; width:100%; margin:0 auto; background:var(--surface,#fff); border-radius:14px; position:relative; box-shadow:0 10px 25px rgba(0,0,0,0.15); max-height:85vh; display:flex; flex-direction:column;">
      <div style="display:flex; align-items:center; justify-content:space-between; margin-bottom:12px; border-bottom:1px solid var(--border,#e7e5e4); padding-bottom:10px;">
        <h3 style="margin:0; font-size:1.15rem; font-weight:750; color:var(--text,#1c1917); display:flex; align-items:center; gap:6px;">
          <span>🧹</span> Deduplicate Recipes
        </h3>
        <button type="button" class="btn xs ghost" id="btn-rec-dedup-close" style="font-weight:700;">✕</button>
      </div>

      <p style="font-size:12.5px; color:var(--text2,#78716c); margin:0 0 14px 0;">
        Found <strong>${clusters.length}</strong> duplicate recipe cluster${clusters.length === 1 ? '' : 's'}. Select the canonical version to keep for each dish. Any enhanced variant, favourite status, tags, and active Meal Plan slots will be consolidated into the chosen recipe before duplicates are removed.
      </p>

      <div id="rec-clusters-list" style="overflow-y:auto; flex:1; margin-bottom:16px; padding-right:4px;">
        ${clusters.map((cluster, cIdx) => `
          <div class="rec-cluster-card" data-cidx="${cIdx}" style="background:var(--surface2,#f8fafc); border:1px solid var(--border,#e2e8f0); border-radius:10px; padding:12px 14px; margin-bottom:12px;">
            <div style="font-size:11px; font-weight:700; color:var(--text2,#64748b); text-transform:uppercase; letter-spacing:0.5px; margin-bottom:8px;">
              Cluster: "${escapeHtml(cluster.title)}" (${cluster.variants.length} copies)
            </div>
            ${cluster.variants.map((v, vIdx) => {
              const hasEnh = Boolean(v.enhanced);
              const ingCount = Array.isArray(v.ingredients) ? v.ingredients.length : 0;
              const serves = v.servings || v.serves || 4;
              const isFav = Boolean(v.isFavourite || v.isFavorite || favList.includes(`${v.id}_original`));
              const tags = Array.isArray(v.mealSuitability) && v.mealSuitability.length ? v.mealSuitability.join(', ') : (Array.isArray(v.types) ? v.types.join(', ') : 'Dinner');

              return `
                <label style="display:flex; align-items:center; justify-content:space-between; padding:9px 12px; background:var(--surface,#fff); border:1px solid var(--border,#eee); border-radius:8px; margin-bottom:6px; cursor:pointer;">
                  <div style="display:flex; align-items:flex-start; gap:10px; min-width:0;">
                    <input type="radio" name="rec_cluster_${cIdx}" value="${escapeAttr(v.id)}" ${vIdx === 0 ? 'checked' : ''} style="margin-top:3px; cursor:pointer;" />
                    <div style="min-width:0;">
                      <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
                        <strong style="font-size:13px; color:var(--text,#1c1917);">${escapeHtml(v.name || v.title)}</strong>
                        ${vIdx === 0 ? '<span style="font-size:10px; background:var(--badge-green-bg); color:var(--badge-green-text); font-weight:700; padding:1px 6px; border-radius:4px;">Recommended</span>' : ''}
                        ${hasEnh ? '<span style="font-size:10px; background:var(--badge-blue-bg); color:var(--badge-blue-text); font-weight:700; padding:1px 6px; border-radius:4px;">✨ Enhanced</span>' : ''}
                        ${isFav ? '<span style="font-size:10px; color:#ef4444;">❤️</span>' : ''}
                      </div>
                      <div style="font-size:11.5px; color:var(--text2,#64748b); margin-top:2px;">
                        Tags: ${escapeHtml(tags)} · ${ingCount} ingredients · Serves ${serves}
                      </div>
                    </div>
                  </div>
                  <span style="font-size:11px; color:var(--text2,#64748b); background:var(--surface2,#f1f5f9); padding:2px 8px; border-radius:6px; white-space:nowrap; margin-left:8px;">
                    ${v._stats?.linkedIngCount || 0} mapped
                  </span>
                </label>
              `;
            }).join('')}
          </div>
        `).join('')}
      </div>

      <div style="display:flex; justify-content:flex-end; gap:8px; border-top:1px solid var(--border,#e7e5e4); padding-top:12px;">
        <button type="button" class="btn sm ghost" id="btn-rec-dedup-cancel">Cancel</button>
        <button type="button" class="btn sm primary" id="btn-rec-dedup-apply" style="font-weight:650; background:#6366f1; color:#fff;">⚡ Merge Selected (${clusters.length})</button>
      </div>
    </div>
  `;

  wrap.style.setProperty('z-index', '25005', 'important');
  content.style.setProperty('z-index', '25005', 'important');
  wrap.classList.add('open');
  document.body.style.overflow = 'hidden';

  const closeBtn = content.querySelector('#btn-rec-dedup-close');
  const cancelBtn = content.querySelector('#btn-rec-dedup-cancel');
  const applyBtn = content.querySelector('#btn-rec-dedup-apply');

  if (closeBtn) closeBtn.onclick = closeRecipeDeduplicationModal;
  if (cancelBtn) cancelBtn.onclick = closeRecipeDeduplicationModal;

  if (applyBtn) {
    applyBtn.onclick = async () => {
      applyBtn.disabled = true;
      applyBtn.textContent = 'Merging recipes...';

      try {
        let totalMerged = 0;
        for (let cIdx = 0; cIdx < clusters.length; cIdx++) {
          const cluster = clusters[cIdx];
          const checkedRadio = content.querySelector(`input[name="rec_cluster_${cIdx}"]:checked`);
          const targetId = checkedRadio ? checkedRadio.value : cluster.variants[0].id;
          const res = await mergeDuplicateRecipeCluster(cluster.variants, targetId);
          if (res?.success) totalMerged++;
        }

        closeRecipeDeduplicationModal();
        if (typeof window.showPlatePlanToast === 'function') {
          window.showPlatePlanToast(`Recipe deduplication complete! (${totalMerged} cluster${totalMerged === 1 ? '' : 's'} consolidated)`, 'success');
        }
        if (typeof renderRecipeVault === 'function') renderRecipeVault();
        if (typeof window.renderDataQualityView === 'function') window.renderDataQualityView();
      } catch (err) {
        console.error('[RecipeDeduplication] Error merging recipes:', err);
        applyBtn.disabled = false;
        applyBtn.textContent = `⚡ Merge Selected (${clusters.length})`;
        if (typeof window.showPlatePlanToast === 'function') {
          window.showPlatePlanToast(`Error merging recipes: ${err.message}`, 'error');
        }
      }
    };
  }
}

export function unmount() {
  if (typeof vaultUnsub === 'function') {
    vaultUnsub();
    vaultUnsub = null;
  }
  document.removeEventListener('plateplan:state:preferences', handlePreferencesUpdated);
  document.removeEventListener('plateplan:state:hydrated', handlePreferencesUpdated);
  window.removeEventListener('plateplan:preferences-updated', handlePreferencesUpdated);
  if (vaultTimer) {
    clearTimeout(vaultTimer);
    vaultTimer = null;
  }
}

if (typeof window !== 'undefined') {
  window.toggleRecipeFavourite = toggleRecipeFavourite;
  window.toggleVaultFavouritesFilter = toggleVaultFavouritesFilter;
  window.handleVaultSortChange = handleVaultSortChange;
  window.openRecipeDeduplicationModal = openRecipeDeduplicationModal;
  window.closeRecipeDeduplicationModal = closeRecipeDeduplicationModal;
}
