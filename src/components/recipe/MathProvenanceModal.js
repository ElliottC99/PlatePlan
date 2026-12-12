/**
 * src/components/recipe/MathProvenanceModal.js
 * Tap-to-inspect "Math Provenance" receipt & 1-tap inline coverage repair modal.
 * Shows exact RecipeProductSolver product selections, +3pt churn-gate switches,
 * UnitConversionService gram conversions, asymmetric Fit-Score band, and inline fixes.
 */

import { getState, setProducts, updateRecipeInStore } from '../../store/store.js';
import { solveOptimalRecipeProducts, invalidateSolverCache } from '../../services/RecipeProductSolver.js';
import { calculateMealFitScore } from '../../utils/fitScoreCalculator.js';
import { extractSlotProductOverrides } from '../../services/MealPlanGeneratorService.js';
import { saveProduct } from '../../services/ProductRepository.js';
import { saveRecipe } from '../../services/HouseholdRepository.js';
import { matchesSearchQuery } from '../../utils/searchUtils.js';

function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[ch]));
}

function escapeAttr(str) {
  return escapeHtml(str).replace(/`/g, '&#96;');
}

export function buildMathProvenanceReport(recipe, context = {}) {
  const state = context.state || (typeof getState === 'function' ? getState() : {}) || {};
  const products = context.products || state.products || [];
  const ingredients = context.ingredients || state.ingredients || state.rootItems || [];
  const preferences = context.preferences || state.preferences || state.userPrefs || {};
  const variant = context.variant === 'enhanced' && recipe?.enhanced ? 'enhanced' : 'original';
  const mealType = context.mealType || 'all';
  const activeProfile = context.activeProfile || 'everyone';

  let productOverrides = context.productOverrides || null;
  if (!productOverrides && context.dayKey && state.currentPlan) {
    const eventIds = Array.from(new Set([
      context.instanceId || null,
      context.slotKey ? `${context.dayKey}_${context.slotKey}` : null,
      mealType && mealType !== 'all' ? `${context.dayKey}_${mealType}` : null
    ].filter(Boolean).map(String)));
    if (eventIds.length > 0) {
      productOverrides = extractSlotProductOverrides(state.currentPlan, eventIds);
    }
  }

  const solved = solveOptimalRecipeProducts(recipe, {
    variant,
    mealType,
    activeProfile,
    products,
    ingredients,
    preferences,
    ...(productOverrides ? { productOverrides } : {})
  });
  const fit = calculateMealFitScore(recipe, mealType, {
    variant,
    activeProfile,
    products,
    ingredients,
    preferences,
    ...(productOverrides ? { productOverrides } : {})
  });

  const lineTrace = Array.isArray(solved?.lineTrace) ? solved.lineTrace : [];
  const missingItems = lineTrace.filter(row => Boolean(row.missingReason));
  const mappedCount = lineTrace.length - missingItems.length;

  let bandLabel = 'Optimal';
  const score = Math.round(Number(fit?.score ?? solved?.score ?? 0));
  if (score >= 85) bandLabel = 'Optimal (85–100%)';
  else if (score >= 70) bandLabel = 'Grace Band (70–84%)';
  else if (score >= 50) bandLabel = 'Taper Band (50–69%)';
  else bandLabel = 'Deficit / Surplus Penalty (<50%)';

  return {
    recipe,
    variant,
    mealType: solved?.mealType || mealType,
    activeProfile,
    score,
    baselineScore: Math.round(Number(solved?.baselineScore ?? score)),
    fitLift: Math.round(Number(solved?.fitLift ?? 0)),
    bandLabel,
    tierColor: fit?.color || (score >= 85 ? '#16a34a' : (score >= 70 ? '#d97706' : '#dc2626')),
    macros: solved?.macros || { cal: 0, prot: 0, carbs: 0, fat: 0 },
    usedCombo: Boolean(solved?.usedCombo),
    lineTrace,
    missingItems,
    mappedCount,
    totalCount: lineTrace.length
  };
}

function ensureProvenanceModalDOM() {
  let wrap = document.getElementById('math-provenance-modal-wrap');
  if (!wrap) {
    wrap = document.createElement('div');
    wrap.id = 'math-provenance-modal-wrap';
    wrap.className = 'modal-wrap';
    document.body.appendChild(wrap);
  }
  wrap.style.setProperty('position', 'fixed', 'important');
  wrap.style.setProperty('inset', '0', 'important');
  wrap.style.setProperty('z-index', '55000', 'important');
  wrap.style.setProperty('background', 'rgba(0,0,0,0.58)', 'important');
  wrap.style.setProperty('display', 'flex', 'important');
  wrap.style.setProperty('align-items', 'center', 'important');
  wrap.style.setProperty('justify-content', 'center', 'important');
  wrap.style.setProperty('padding', '16px', 'important');
  wrap.classList.add('open');
  return wrap;
}

export function closeMathProvenanceModal() {
  const wrap = document.getElementById('math-provenance-modal-wrap');
  if (wrap) wrap.remove();
}

function refreshActiveViewsAfterRepair() {
  invalidateSolverCache();
  if (typeof window === 'undefined') return;
  if (typeof window.renderRecipeVault === 'function') { try { window.renderRecipeVault(); } catch (_e) {} }
  if (typeof window.renderToday === 'function') { try { window.renderToday(); } catch (_e) {} }
  if (typeof window.renderPlanner === 'function') { try { window.renderPlanner(); } catch (_e) {} }
  if (typeof window.renderRecipePreview === 'function') { try { window.renderRecipePreview(); } catch (_e) {} }
}

export function openMathProvenanceModal(opts = {}) {
  const state = (typeof getState === 'function' ? getState() : {}) || {};
  const recipes = state.recipes || [];
  const recipe = opts.recipe || recipes.find(r => String(r.id) === String(opts.recipeId));
  if (!recipe || typeof document === 'undefined') return null;

  const report = buildMathProvenanceReport(recipe, { ...opts, state });
  const wrap = ensureProvenanceModalDOM();

  const coverageBadge = report.missingItems.length > 0
    ? `<span style="font-size:11.5px;font-weight:700;padding:3px 9px;border-radius:999px;background:#fef3c7;color:#92400e;">⚠ ${report.mappedCount}/${report.totalCount} mapped · ${report.missingItems.length} need repair</span>`
    : `<span style="font-size:11.5px;font-weight:700;padding:3px 9px;border-radius:999px;background:#dcfce7;color:#166534;">✓ ${report.mappedCount}/${report.totalCount} mapped</span>`;

  const rowsHtml = report.lineTrace.map((row, idx) => {
    const prodLabel = row.chosenProductName
      ? `${escapeHtml(row.chosenProductName)}${row.isChurnGateSwitch ? ' <span style="font-size:10px;font-weight:700;padding:1px 5px;border-radius:4px;background:#e0f2fe;color:#075985;">+3pt Solver</span>' : ''}`
      : `<span style="color:#b91c1c;font-weight:600;">${row.missingReason === 'no_product_in_pantry' ? 'No Pantry product' : 'Unmapped ingredient'}</span>`;

    let repairHtml = '';
    if (row.missingReason === 'missing_item_weight' && row.chosenProductId) {
      repairHtml = `
        <div style="margin-top:6px;display:flex;align-items:center;gap:6px;">
          <input type="number" class="prov-weight-input" data-prod-id="${escapeAttr(row.chosenProductId)}" min="1" step="1" placeholder="g per item" style="width:92px;padding:4px 6px;font-size:11.5px;border:1px solid var(--border,#ccc);border-radius:6px;background:var(--surface,#fff);color:var(--text,#111);" />
          <button type="button" class="btn xs primary prov-save-weight-btn" data-prod-id="${escapeAttr(row.chosenProductId)}" style="font-size:11px;padding:4px 8px;">Save Weight</button>
        </div>
      `;
    } else if (row.missingReason === 'unmapped_ingredient') {
      repairHtml = `
        <div style="margin-top:6px;position:relative;">
          <input type="text" class="prov-map-search" data-line-idx="${row.index}" placeholder="1-tap repair: search Pantry item..." autocomplete="off" style="width:100%;padding:4px 8px;font-size:11.5px;border:1px solid #f59e0b;border-radius:6px;background:var(--surface,#fff);color:var(--text,#111);box-sizing:border-box;" />
          <div class="prov-map-dd" data-line-idx="${row.index}" style="display:none;position:absolute;top:100%;left:0;right:0;max-height:150px;overflow-y:auto;background:var(--surface,#fff);border:1px solid var(--border,#ccc);border-radius:6px;box-shadow:0 6px 18px rgba(0,0,0,0.16);z-index:20;"></div>
        </div>
      `;
    }

    return `
      <div style="padding:10px 12px;border-bottom:${idx === report.lineTrace.length - 1 ? 'none' : '1px solid var(--border,#eee)'};background:${row.missingReason ? 'rgba(254,243,199,0.28)' : 'transparent'};">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;">
          <div style="min-width:0;flex:1;">
            <div style="font-size:13px;font-weight:600;color:var(--text,#1c1917);">${escapeHtml(row.ingredientName)}</div>
            <div style="font-size:11.5px;color:var(--text2,#57534e);margin-top:2px;">→ ${prodLabel}</div>
          </div>
          <div style="text-align:right;white-space:nowrap;">
            <div style="font-size:12.5px;font-weight:700;color:var(--text,#1c1917);">${row.kcal} kcal · ${row.prot}g P</div>
            <div style="font-size:11px;color:var(--text2,#57534e);">${escapeHtml(row.qty)}${escapeHtml(row.unit)}${row.grams > 0 ? ` (${row.grams}g)` : ''}</div>
          </div>
        </div>
        ${repairHtml}
      </div>
    `;
  }).join('');

  wrap.innerHTML = `
    <div class="modal" style="background:var(--surface,#fff);border-radius:18px;max-width:540px;width:100%;max-height:86vh;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 24px 48px rgba(0,0,0,0.35);border:1px solid var(--border,#ddd);">
      <div style="padding:14px 18px;border-bottom:1px solid var(--border,#eee);display:flex;align-items:center;justify-content:space-between;background:var(--surface2,#fafaf9);">
        <div style="min-width:0;flex:1;">
          <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;color:var(--tint-color,#0f766e);">Math Provenance Receipt</div>
          <h3 style="margin:2px 0 0 0;font-size:16px;font-weight:700;color:var(--text,#1c1917);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(recipe.name || recipe.title || 'Recipe')} ${report.variant === 'enhanced' ? '· ✨ Enhanced' : ''}</h3>
        </div>
        <button type="button" id="btn-close-math-prov" aria-label="Close" style="width:30px;height:30px;border-radius:50%;border:none;background:var(--surface,#fff);color:var(--text2,#666);font-size:18px;cursor:pointer;">&times;</button>
      </div>

      <div style="padding:14px 18px;overflow-y:auto;flex:1;">
        <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;padding:12px 14px;border-radius:12px;background:var(--surface2,#fafaf9);border:1px solid var(--border,#e5e5e5);margin-bottom:14px;">
          <div>
            <div style="font-size:22px;font-weight:800;color:${report.tierColor};">${report.score}% Fit · ${report.macros.cal} kcal · ${report.macros.prot}g P</div>
            <div style="font-size:12px;color:var(--text2,#57534e);margin-top:2px;">${escapeHtml(report.bandLabel)}${report.usedCombo ? ` · Solver lift +${report.fitLift}pts` : ''} · C ${report.macros.carbs}g · F ${report.macros.fat}g</div>
          </div>
          <div>${coverageBadge}</div>
        </div>

        <div style="border:1px solid var(--border,#e5e5e5);border-radius:12px;overflow:hidden;background:var(--surface,#fff);">
          ${rowsHtml || '<div style="padding:16px;text-align:center;font-size:13px;color:var(--text2);">No nutrition lines found.</div>'}
        </div>
      </div>
    </div>
  `;

  wrap.onclick = (e) => {
    if (e.target === wrap) closeMathProvenanceModal();
  };
  const closeBtn = wrap.querySelector('#btn-close-math-prov');
  if (closeBtn) closeBtn.onclick = closeMathProvenanceModal;

  // Wire 1-tap product itemWeight repair
  wrap.querySelectorAll('.prov-save-weight-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      const prodId = btn.getAttribute('data-prod-id');
      const input = btn.closest('div')?.querySelector('.prov-weight-input');
      const grams = Number(input?.value || 0);
      if (!(grams > 0)) return;
      const curState = getState() || {};
      const prods = [...(curState.products || [])];
      const idx = prods.findIndex(p => String(p.id) === String(prodId));
      if (idx === -1) return;
      const updatedProd = { ...prods[idx], itemWeight: grams, item_weight: grams };
      prods[idx] = updatedProd;
      btn.disabled = true;
      btn.textContent = 'Saving...';
      try {
        await saveProduct(updatedProd);
        setProducts(prods);
        refreshActiveViewsAfterRepair();
        openMathProvenanceModal({ ...opts, recipe });
      } catch (_err) {
        btn.disabled = false;
        btn.textContent = 'Retry';
      }
    });
  });

  // Wire 1-tap unmapped ingredient taxonomy repair
  const allIngs = state.ingredients || state.rootItems || [];
  wrap.querySelectorAll('.prov-map-search').forEach(inp => {
    const lineIdx = parseInt(inp.getAttribute('data-line-idx'), 10);
    const dd = wrap.querySelector(`.prov-map-dd[data-line-idx="${lineIdx}"]`);
    if (!dd || isNaN(lineIdx)) return;

    const renderDd = (q = '') => {
      const hits = allIngs.filter(i => !q.trim() || matchesSearchQuery(`${i.name || ''} ${(i.aliases || []).join(' ')}`, q)).slice(0, 12);
      dd.innerHTML = hits.map(h => `
        <div class="prov-map-opt" data-ing-id="${escapeAttr(h.id)}" style="padding:7px 10px;font-size:12px;cursor:pointer;border-bottom:1px solid var(--border,#eee);color:var(--text,#111);">
          <strong>${escapeHtml(h.name)}</strong> <span style="font-size:11px;color:var(--text2,#666);">(${escapeHtml(h.category || 'Pantry')})</span>
        </div>
      `).join('');
      dd.style.display = hits.length ? 'block' : 'none';
      dd.querySelectorAll('.prov-map-opt').forEach(opt => {
        opt.onmousedown = async (e) => {
          e.preventDefault();
          const chosenId = opt.getAttribute('data-ing-id');
          const chosen = allIngs.find(i => String(i.id) === String(chosenId));
          if (!chosen) return;
          const updatedRecipe = JSON.parse(JSON.stringify(recipe));
          const targetObj = (report.variant === 'enhanced' && updatedRecipe.enhanced) ? updatedRecipe.enhanced : updatedRecipe;
          const flat = Array.isArray(targetObj.ingredients) ? targetObj.ingredients : [];
          if (flat[lineIdx]) {
            flat[lineIdx].ingredientId = chosen.id;
            flat[lineIdx].subtypeId = null;
            delete flat[lineIdx].productId;
          }
          if (Array.isArray(targetObj.ingredientSections)) {
            let flatPos = 0;
            targetObj.ingredientSections.forEach(sec => {
              (sec.ingredients || []).forEach(si => {
                if (flatPos === lineIdx) {
                  si.ingredientId = chosen.id;
                  si.subtypeId = null;
                  delete si.productId;
                }
                flatPos++;
              });
            });
          }
          updateRecipeInStore(updatedRecipe);
          try { await saveRecipe(updatedRecipe); } catch (_err) {}
          refreshActiveViewsAfterRepair();
          openMathProvenanceModal({ ...opts, recipe: updatedRecipe });
        };
      });
    };
    inp.onfocus = () => renderDd(inp.value);
    inp.oninput = () => renderDd(inp.value);
    inp.onblur = () => setTimeout(() => { dd.style.display = 'none'; }, 150);
  });

  return report;
}

if (typeof window !== 'undefined') {
  window.openMathProvenanceModal = openMathProvenanceModal;
  window.closeMathProvenanceModal = closeMathProvenanceModal;
}
