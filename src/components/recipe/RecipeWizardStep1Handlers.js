/**
 * src/components/recipe/RecipeWizardStep1Handlers.js (v3.32.6)
 * Event bindings for Wizard Step 0, Step 1A (Manual), Step 1B (Bulk), and Step 1.5 (Queue Review).
 */

import { unpackAndSplitRecipeBlocks, parseSingleRecipeText, unpackCollapsedSteps } from '../../services/RecipeParserService.js';
import { parseIngredientString, detectZestedCitrus, matchIngredientTaxonomy, extractRecipeFromHtml, assessParseConfidence } from '../../services/RecipeImporter.js';
import { parseRecipeWithGemini, getAiImportConfig, downscaleImageFileToBase64 } from '../../services/RecipeAiParserService.js';
import { toTitleCase } from '../../utils/stringUtils.js';
import { saveRecipe } from '../../services/HouseholdRepository.js';
import { findExistingRecipeByTitle } from '../../services/RecipeFirestoreRepository.js';
import { getState, updateState, reorderDraftRecipes, updateRecipeInStore } from '../../store/store.js';
import { wizardState, stashActiveVariantSnapshot, abortActiveWizardAiRequest } from './RecipeWizardState.js';

export function bindStep01Events(modalWrap, { renderWizardModal, showWizardNotice, loadNextRecipeFromQueue, closeRecipeWizard }) {
  if (!modalWrap) return;

  // Step 0: Choice buttons
  const btnManual = modalWrap.querySelector('#btn-choice-manual');
  if (btnManual) {
    btnManual.onclick = () => {
      wizardState.choice = 'manual';
      wizardState.currentStep = 1;
      renderWizardModal();
    };
  }

  const btnBulk = modalWrap.querySelector('#btn-choice-bulk');
  if (btnBulk) {
    btnBulk.onclick = () => {
      wizardState.choice = 'bulk';
      wizardState.currentStep = 1;
      renderWizardModal();
    };
  }

  // Step 1A: Meal tag toggles
  modalWrap.querySelectorAll('.wiz-meal-tag').forEach(cb => {
    cb.onchange = () => {
      const selected = Array.from(modalWrap.querySelectorAll('.wiz-meal-tag:checked')).map(i => i.value);
      wizardState.activeRecipe.mealSuitability = selected;
      wizardState.activeRecipe.types = selected.map(t => String(t).toLowerCase());
      wizardState.activeRecipe.mealType = wizardState.activeRecipe.types[0] || 'dinner';
      const parentLabel = cb.closest('label');
      if (parentLabel) {
        parentLabel.style.background = cb.checked ? 'var(--purple-bg, #eef2ff)' : 'var(--surface, #fff)';
        parentLabel.style.color = cb.checked ? 'var(--purple, #4f46e5)' : 'var(--text, #333)';
      }
    };
  });

  // Step 1A: Source type radios
  modalWrap.querySelectorAll('.wiz-source-type-radio').forEach(radio => {
    radio.onchange = () => {
      const selectedType = radio.value || '';
      wizardState.activeRecipe.sourceType = selectedType;
      modalWrap.querySelectorAll('.wiz-source-type-pill').forEach(lbl => {
        const inp = lbl.querySelector('input');
        const isSel = inp && inp.checked;
        lbl.style.background = isSel ? 'var(--purple-bg, #eef2ff)' : 'var(--surface, #fff)';
        lbl.style.color = isSel ? 'var(--purple, #4f46e5)' : 'var(--text, #333)';
        lbl.style.fontWeight = isSel ? '600' : '500';
      });
      const onlineDiv = modalWrap.querySelector('#wiz-source-online-fields');
      const bookDiv = modalWrap.querySelector('#wiz-source-book-fields');
      if (onlineDiv) onlineDiv.style.display = selectedType === 'online' ? 'block' : 'none';
      if (bookDiv) bookDiv.style.display = selectedType === 'book' ? 'grid' : 'none';
    };
  });

  // Step 1A: Next
  const btnNext1A = modalWrap.querySelector('#btn-next-step1a');
  if (btnNext1A) {
    btnNext1A.onclick = () => {
      const selectedMealTags = Array.from(modalWrap.querySelectorAll('.wiz-meal-tag:checked')).map(i => i.value);
      wizardState.activeRecipe.mealSuitability = selectedMealTags;
      wizardState.activeRecipe.types = selectedMealTags.map(t => String(t).toLowerCase());
      wizardState.activeRecipe.mealType = wizardState.activeRecipe.types[0] || 'dinner';
      if (selectedMealTags.length === 0) {
        showWizardNotice('Please select at least one Meal Suitability tag (e.g. Breakfast, Lunch, Dinner, or Snacking) before proceeding.', 'warning');
        return;
      }

      const rawTitle = modalWrap.querySelector('#wiz-title')?.value.trim() || 'Untitled Recipe';
      const title = toTitleCase(rawTitle);
      const serv = parseInt(modalWrap.querySelector('#wiz-servings')?.value, 10) || 4;
      const rawPrepH = modalWrap.querySelector('#wiz-prep-hours')?.value?.trim() ?? '';
      const rawPrepM = modalWrap.querySelector('#wiz-prep-mins')?.value?.trim() ?? '';
      const rawCookH = modalWrap.querySelector('#wiz-cook-hours')?.value?.trim() ?? '';
      const rawCookM = modalWrap.querySelector('#wiz-cook-mins')?.value?.trim() ?? '';
      const prepH = rawPrepH === '' ? '' : (parseInt(rawPrepH, 10) || 0);
      const prepM = rawPrepM === '' ? '' : (parseInt(rawPrepM, 10) || 0);
      const cookH = rawCookH === '' ? '' : (parseInt(rawCookH, 10) || 0);
      const cookM = rawCookM === '' ? '' : (parseInt(rawCookM, 10) || 0);
      const srcType = modalWrap.querySelector('input[name="wiz_source_type"]:checked')?.value ?? (wizardState.activeRecipe.sourceType || '');
      const srcUrl = modalWrap.querySelector('#wiz-source-url')?.value?.trim() || '';
      const srcBook = modalWrap.querySelector('#wiz-source-book')?.value?.trim() || '';
      const srcPage = modalWrap.querySelector('#wiz-source-page')?.value?.trim() || '';
      const ingRaw = modalWrap.querySelector('#wiz-ingredients-raw')?.value.trim() || '';
      const metRaw = modalWrap.querySelector('#wiz-method-raw')?.value.trim() || '';

      const rawSections = parseSectionedIngredients(ingRaw);
      const storeState = getState();
      const ingredientsBank = storeState.rootItems || storeState.ingredients || [];

      const existingIngs = (wizardState.activeRecipe?.ingredientSections || []).flatMap(s => s.ingredients || []);
      const zestedCitrus = detectZestedCitrus(rawSections.flatMap(sec => sec.lines || []));

      const parsedSections = rawSections.map(sec => ({
        sectionTitle: toTitleCase(sec.sectionTitle),
        ingredients: sec.lines.map(line => {
          const parsed = parseIngredientString(line, { zestedCitrus });
          if (!parsed) return null;
          const matched = matchIngredientTaxonomy(parsed, ingredientsBank);
          const existing = existingIngs.find(e => 
            (e.raw && e.raw.trim().toLowerCase() === line.trim().toLowerCase()) ||
            (e.name && parsed.name && e.name.trim().toLowerCase() === parsed.name.trim().toLowerCase())
          );
          return {
            raw: line,
            qty: parsed.qty,
            scaledQty: parsed.qty,
            unit: parsed.unit,
            name: parsed.name,
            notes: parsed.notes,
            waterMl: parsed.waterMl ?? null,
            isFallbackWeight: parsed.isFallbackWeight,
            isCloveCount: !!parsed.isCloveCount,
            ingredientId: existing?.ingredientId || matched?.ingredientId || null,
            subtypeId: existing?.subtypeId || matched?.subtypeId || null,
            productId: existing?.productId || matched?.productId || null,
            defaultProductId: existing?.defaultProductId || null,
            isNewTaxonomyItem: existing ? !!existing.isNewTaxonomyItem : !matched
          };
        }).filter(Boolean)
      }));

      const methodSteps = unpackCollapsedSteps(metRaw);

      wizardState.activeRecipe.title = title;
      wizardState.activeRecipe.servings = serv;
      wizardState.activeRecipe.serves = serv;
      wizardState.activeRecipe.prepTime = { hours: prepH, minutes: prepM };
      wizardState.activeRecipe.cookTime = { hours: cookH, minutes: cookM };
      wizardState.activeRecipe.sourceType = srcType;
      wizardState.activeRecipe.sourceUrl = srcUrl;
      const notesVal = modalWrap.querySelector('#wiz-notes')?.value?.trim() || '';
      wizardState.activeRecipe.sourceBook = srcBook;
      wizardState.activeRecipe.sourcePage = srcPage;
      wizardState.activeRecipe.notes = notesVal;
      wizardState.activeRecipe.ingredientsRaw = ingRaw;
      wizardState.activeRecipe.methodRaw = metRaw;
      wizardState.activeRecipe.ingredientSections = parsedSections.length ? parsedSections : [{ sectionTitle: 'Main Ingredients', ingredients: [] }];
      wizardState.activeRecipe.methodSteps = methodSteps;
      stashActiveVariantSnapshot();

      wizardState.currentStep = 2;
      renderWizardModal();
    };
  }

  // Step 1B: Rich Clipboard Paste (HTML + Images) & Photo Picker
  const bulkTextarea = modalWrap.querySelector('#wiz-bulk-text');
  if (bulkTextarea) {
    bulkTextarea.addEventListener('paste', async (e) => {
      const cd = e.clipboardData;
      if (!cd) return;
      const htmlData = cd.getData('text/html') || '';
      if (htmlData && /<(?:script|div|section|article|ul|ol|li|h[1-3])\b/i.test(htmlData)) {
        wizardState.pastedHtml = htmlData;
        if (!modalWrap.querySelector('#wiz-html-badge')) {
          const badge = document.createElement('div');
          badge.id = 'wiz-html-badge';
          badge.style.cssText = 'display:inline-flex;align-items:center;gap:6px;font-size:11.5px;font-weight:600;padding:3px 9px;border-radius:999px;background:var(--badge-green-bg,#dcfce7);color:var(--badge-green-text,#166534);margin-bottom:8px;';
          badge.textContent = '🌐 Rich webpage HTML detected (will extract structured recipe locally)';
          bulkTextarea.parentNode?.insertBefore(badge, bulkTextarea);
        }
      } else {
        wizardState.pastedHtml = '';
        modalWrap.querySelector('#wiz-html-badge')?.remove();
      }

      const items = Array.from(cd.items || []);
      const imgItems = items.filter(it => it.type && it.type.startsWith('image/'));
      if (imgItems.length > 0) {
        const current = Array.isArray(wizardState.pendingImages) ? [...wizardState.pendingImages] : [];
        for (const it of imgItems) {
          if (current.length >= 2) break;
          const file = it.getAsFile();
          if (!file) continue;
          try {
            const scaled = await downscaleImageFileToBase64(file);
            current.push(scaled);
          } catch (_err) {}
        }
        if (!modalWrap.classList.contains('open') || wizardState.currentStep !== 1 || wizardState.choice !== 'bulk') return;
        wizardState.pendingImages = current.slice(0, 2);
        wizardState.bulkText = bulkTextarea.value;
        renderWizardModal();
      }
    });

    bulkTextarea.addEventListener('input', () => {
      if (!bulkTextarea.value.trim()) {
        wizardState.pastedHtml = '';
        modalWrap.querySelector('#wiz-html-badge')?.remove();
      }
    });
  }

  const photoInput = modalWrap.querySelector('#wiz-photo-input');
  if (photoInput) {
    photoInput.onchange = async (e) => {
      const files = Array.from(e.target.files || []).slice(0, 2);
      if (!files.length) return;
      const current = Array.isArray(wizardState.pendingImages) ? [...wizardState.pendingImages] : [];
      for (const file of files) {
        if (current.length >= 2) current.shift();
        try {
          const scaled = await downscaleImageFileToBase64(file);
          current.push(scaled);
        } catch (_err) {
          showWizardNotice('Could not read one of the selected photos.', 'warning');
        }
      }
      if (!modalWrap.classList.contains('open') || wizardState.currentStep !== 1 || wizardState.choice !== 'bulk') return;
      wizardState.pendingImages = current.slice(0, 2);
      wizardState.bulkText = modalWrap.querySelector('#wiz-bulk-text')?.value || '';
      renderWizardModal();
    };
  }

  modalWrap.querySelectorAll('.wiz-remove-photo-btn').forEach(btn => {
    btn.onclick = () => {
      const idx = parseInt(btn.dataset.pidx, 10);
      if (!isNaN(idx) && Array.isArray(wizardState.pendingImages)) {
        wizardState.pendingImages.splice(idx, 1);
        wizardState.bulkText = modalWrap.querySelector('#wiz-bulk-text')?.value || '';
        renderWizardModal();
      }
    };
  });

  const runStep1BCapture = async ({ forceAi = false } = {}) => {
    const text = modalWrap.querySelector('#wiz-bulk-text')?.value.trim() || '';
    const images = Array.isArray(wizardState.pendingImages) ? wizardState.pendingImages : [];
    const pastedHtml = String(wizardState.pastedHtml || '').trim();
    wizardState.bulkText = text;

    if (!text && images.length === 0 && !pastedHtml) {
      showWizardNotice('Paste a recipe, TikTok caption, or add a cookbook photo first.', 'warning');
      return;
    }

    const storeState = getState();
    const ingredientsBank = storeState.ingredients || storeState.rootItems || [];
    const aiCfg = getAiImportConfig(storeState);
    const btnNext = modalWrap.querySelector('#btn-next-step1b');
    const btnAi = modalWrap.querySelector('#btn-parse-ai-step1b');
    const progressEl = modalWrap.querySelector('#wiz-parse-progress');

    const setBusy = (busy, statusMsg = '') => {
      if (btnNext) btnNext.disabled = busy;
      if (btnAi) btnAi.disabled = busy;
      if (progressEl) {
        progressEl.style.display = statusMsg ? 'block' : 'none';
        progressEl.textContent = statusMsg;
      }
    };

    const finishWithRecipes = (parsedRecipes, fallbackNotice = '') => {
      if (!modalWrap.classList.contains('open')) return;
      if (!parsedRecipes.length) {
        showWizardNotice('Could not detect any valid recipes. Check the input or try Parse with AI.', 'warning');
        return;
      }
      wizardState.processingQueue = parsedRecipes;
      wizardState.currentQueueTotal = parsedRecipes.length;
      wizardState.initialQueueTotal = parsedRecipes.length;
      wizardState.currentQueueIndex = 0;
      wizardState.pastedHtml = '';
      wizardState.pendingImages = [];
      updateState({ draftRecipes: parsedRecipes });

      if (parsedRecipes.length > 1) {
        wizardState.currentStep = 1.5;
      } else {
        loadNextRecipeFromQueue();
        wizardState.currentStep = 2;
      }
      renderWizardModal();
      if (fallbackNotice) showWizardNotice(fallbackNotice, 'info');
    };

    abortActiveWizardAiRequest();
    const controller = new AbortController();
    wizardState.activeAiAbortController = controller;

    try {
      // Path A: Cookbook Photo / Screenshot OR explicit "Parse with AI"
      if (images.length > 0 || forceAi) {
        if (!aiCfg.apiKey) {
          showWizardNotice('Add a free Google AI Studio API key in Settings → Smart Recipe Import to use AI / photo parsing.', 'warning');
          return;
        }
        setBusy(true, images.length > 0
          ? `Reading ${images.length} recipe photo${images.length > 1 ? 's' : ''} with Gemini Flash...`
          : 'Parsing recipe with Gemini Flash...');
        const aiRes = await parseRecipeWithGemini({
          text,
          images,
          ingredientsBank,
          sourceHint: images.length > 0 ? 'book' : '',
          signal: controller.signal
        });
        setBusy(false);
        if (controller.signal.aborted || !modalWrap.classList.contains('open')) return;
        if (aiRes.ok && aiRes.recipe) {
          finishWithRecipes([aiRes.recipe]);
          return;
        }
        if (images.length > 0 && !text) {
          showWizardNotice(aiRes.message || 'Could not extract recipe from photo.', 'warning');
          return;
        }
        // Fall through to local text parse on AI error if text is present
        const localBlocks = unpackAndSplitRecipeBlocks(text);
        const localParsed = localBlocks.map(b => parseSingleRecipeText(b, ingredientsBank)).filter(r => r && (r.title || (r.ingredientSections && r.ingredientSections.length)));
        finishWithRecipes(localParsed, aiRes.message || 'Parsed locally after AI fallback.');
        return;
      }

      // Path B: Rich Clipboard HTML (JSON-LD / Microdata / Recipe-Card DOM) — zero AI calls
      if (pastedHtml) {
        const htmlRecipe = extractRecipeFromHtml(pastedHtml, '', ingredientsBank);
        if (htmlRecipe) {
          const conf = assessParseConfidence(htmlRecipe, text);
          if (!conf.needsAiRescue) {
            finishWithRecipes([htmlRecipe]);
            return;
          }
        }
      }

      // Path C: Deterministic local text parse + confidence-gated sequential AI rescue
      const blocks = unpackAndSplitRecipeBlocks(text);
      const parsedRecipes = [];
      let fallbackNotice = '';
      let aiRescuedCount = 0;

      for (let i = 0; i < blocks.length; i++) {
        const block = blocks[i];
        const localRec = parseSingleRecipeText(block, ingredientsBank);
        const conf = assessParseConfidence(localRec, block);

        if (conf.needsAiRescue && aiCfg.apiKey) {
          setBusy(true, blocks.length > 1
            ? `Cleaning recipe ${i + 1} of ${blocks.length} with free Gemini Flash...`
            : 'Cleaning messy recipe with free Gemini Flash...');
          const aiRes = await parseRecipeWithGemini({
            text: block,
            ingredientsBank,
            signal: controller.signal
          });
          if (controller.signal.aborted || !modalWrap.classList.contains('open')) return;
          if (aiRes.ok && aiRes.recipe) {
            parsedRecipes.push(aiRes.recipe);
            aiRescuedCount++;
            continue;
          }
          if (aiRes.errorCode === 'QUOTA_EXCEEDED' || aiRes.errorCode === 'NETWORK_ERROR' || aiRes.errorCode === 'INVALID_KEY') {
            fallbackNotice = aiRes.message;
          }
        } else if (conf.needsAiRescue && !aiCfg.apiKey && !fallbackNotice) {
          fallbackNotice = 'Parsed locally — add a free Gemini key in Settings for smarter TikTok/book parsing.';
        }

        if (localRec && (localRec.title || (localRec.ingredientSections && localRec.ingredientSections.length))) {
          parsedRecipes.push(localRec);
        }
      }

      setBusy(false);
      if (controller.signal.aborted || !modalWrap.classList.contains('open')) return;
      finishWithRecipes(
        parsedRecipes,
        fallbackNotice || (aiRescuedCount > 0 ? `✨ Cleaned ${aiRescuedCount} recipe${aiRescuedCount > 1 ? 's' : ''} with free Gemini Flash.` : '')
      );
    } finally {
      if (wizardState.activeAiAbortController === controller) {
        wizardState.activeAiAbortController = null;
      }
      setBusy(false);
    }
  };

  // Step 1B: Smart Parse & Manual AI Buttons
  const btnNext1B = modalWrap.querySelector('#btn-next-step1b');
  if (btnNext1B) {
    btnNext1B.onclick = () => runStep1BCapture({ forceAi: false });
  }
  const btnAi1B = modalWrap.querySelector('#btn-parse-ai-step1b');
  if (btnAi1B) {
    btnAi1B.onclick = () => runStep1BCapture({ forceAi: true });
  }

  // Step 1.5: Queue Review Events
  if (wizardState.currentStep === 1.5) {
    // Remove individual dish from queue
    modalWrap.querySelectorAll('.wiz-queue-remove-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const qIdx = parseInt(btn.dataset.qidx, 10);
        if (!isNaN(qIdx) && wizardState.processingQueue[qIdx]) {
          wizardState.processingQueue.splice(qIdx, 1);
          wizardState.currentQueueTotal = wizardState.processingQueue.length;
          updateState({ draftRecipes: [...wizardState.processingQueue] });
          renderWizardModal();
        }
      });
    });

    // Move Up
    modalWrap.querySelectorAll('.move-up').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = parseInt(btn.dataset.index, 10);
        if (idx > 0) {
          reorderDraftRecipes(idx, idx - 1);
          // Sync back to wizardState for internal logic
          wizardState.processingQueue = [...getState().draftRecipes];
          renderWizardModal();
        }
      });
    });

    // Move Down
    modalWrap.querySelectorAll('.move-down').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = parseInt(btn.dataset.index, 10);
        const recipes = getState().draftRecipes || [];
        if (idx < recipes.length - 1) {
          reorderDraftRecipes(idx, idx + 1);
          // Sync back to wizardState for internal logic
          wizardState.processingQueue = [...getState().draftRecipes];
          renderWizardModal();
        }
      });
    });

    // Re-paste text
    const btnRepaste = modalWrap.querySelector('#btn-repaste-text');
    if (btnRepaste) {
      btnRepaste.onclick = () => {
        wizardState.currentStep = 1;
        renderWizardModal();
      };
    }

    // Import all directly
    const btnImportAll = modalWrap.querySelector('#btn-import-all-direct');
    if (btnImportAll) {
      btnImportAll.onclick = async () => {
        const recipes = [...wizardState.processingQueue];
        if (!recipes.length) return;

        btnImportAll.disabled = true;
        btnImportAll.textContent = 'Importing...';

        try {
          for (const rec of recipes) {
            const allIngredients = (rec.ingredientSections || []).flatMap(s => s.ingredients || []);
            const safeTitle = toTitleCase(rec.title || 'Untitled Recipe');
            const cleanTitle = safeTitle.replace(/\s*\(enhanced\)\s*$/i, '');
            const existingMatch = findExistingRecipeByTitle(getState()?.recipes || [], cleanTitle);

            const suitability = rec.mealSuitability && rec.mealSuitability.length ? rec.mealSuitability : ['Dinner'];
            const combinedSuitability = existingMatch && Array.isArray(existingMatch.mealSuitability)
              ? Array.from(new Set([...existingMatch.mealSuitability, ...suitability]))
              : suitability;
            const normTypes = combinedSuitability.map(t => String(t).toLowerCase());

            const recipeToSave = {
              id: existingMatch?.id || ((typeof crypto !== 'undefined' && crypto.randomUUID) ? crypto.randomUUID() : `recipe_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`),
              name: cleanTitle,
              title: cleanTitle,
              servings: rec.servings || 4,
              serves: rec.servings || 4,
              prepTime: rec.prepTime || { hours: '', minutes: '' },
              cookTime: rec.cookTime || { hours: '', minutes: '' },
              time: (Number(rec.prepTime?.hours) || 0) * 60 + (Number(rec.prepTime?.minutes) || 0) + (Number(rec.cookTime?.hours) || 0) * 60 + (Number(rec.cookTime?.minutes) || 0),
              sourceType: rec.sourceType || '',
              sourceUrl: rec.sourceUrl || '',
              sourceBook: rec.sourceBook || '',
              sourcePage: rec.sourcePage || '',
              notes: String(rec.notes || existingMatch?.notes || '').trim(),
              mealSuitability: combinedSuitability,
              types: normTypes,
              mealType: normTypes[0] || 'dinner',
              ingredientSections: rec.ingredientSections,
              ingredients: allIngredients.map(i => ({
                name: i.name,
                qty: i.qty || 1,
                unit: i.unit || 'qty',
                raw: i.raw || i.name,
                ingredientId: i.ingredientId || null,
                subtypeId: i.subtypeId || null,
                categoryId: i.categoryId || null,
                isCategoryDefault: i.isCategoryDefault || false,
                displayName: i.displayName || null,
                waterMl: i.waterMl || null,
                isCloveCount: !!i.isCloveCount,
                isNewTaxonomyItem: !!i.isNewTaxonomyItem
              })),
              instructions: rec.instructions || rec.methodSteps || [],
              method: rec.instructions || rec.methodSteps || [],
              macros: rec.macros || null,
              createdAt: existingMatch?.createdAt || new Date().toISOString()
            };
            if (existingMatch?.enhanced) {
              recipeToSave.enhanced = existingMatch.enhanced;
              recipeToSave.enhancedFitScore = existingMatch.enhancedFitScore;
              recipeToSave._scoreEnhanced = existingMatch._scoreEnhanced;
            }
            if (existingMatch?.isFavourite || existingMatch?.isFavorite) {
              recipeToSave.isFavourite = true;
              recipeToSave.isFavorite = true;
            }
            await saveRecipe(recipeToSave);
            updateRecipeInStore(recipeToSave);
          }
          wizardState.processingQueue = [];
          closeRecipeWizard();
          if (typeof window !== 'undefined' && typeof window.showPlatePlanToast === 'function') {
            window.showPlatePlanToast(`Successfully imported ${recipes.length} recipes!`, 'success');
          }
        } catch (err) {
          console.error('[RecipeWizard] Error importing recipes directly:', err);
          showWizardNotice(`Failed to import all recipes: ${err.message}`, 'error');
          btnImportAll.disabled = false;
          btnImportAll.textContent = '⚡ Import All Recipes Directly';
        }
      };
    }

    // Start Step-by-Step Queue Review
    const btnStartReview = modalWrap.querySelector('#btn-start-queue-review');
    if (btnStartReview) {
      btnStartReview.onclick = () => {
        wizardState.initialQueueTotal = wizardState.processingQueue.length;
        wizardState.currentQueueIndex = 0;
        loadNextRecipeFromQueue();
        wizardState.currentStep = 2;
        renderWizardModal();
      };
    }
  }
}

function parseSectionedIngredients(rawText) {
  if (!rawText) return [];
  const lines = rawText.split('\n').map(l => l.trim()).filter(Boolean);
  const sections = [];
  const toServeLines = [];
  let currentSection = { sectionTitle: 'Main Ingredients', lines: [] };

  lines.forEach(line => {
    if (line.endsWith(':') || line.startsWith('#') || line.startsWith('For ')) {
      if (currentSection.lines.length > 0) {
        sections.push(currentSection);
      }
      currentSection = {
        sectionTitle: line.replace(/[:#]/g, '').trim(),
        lines: []
      };
    } else {
      const isServing = /(?:,\s*|\s*\()(?:\b(?:to\s+serve|for\s+serving|to\s+garnish|for\s+garnish|to\s+finish|for\s+finishing)\b)\)?$/i.test(line);
      if (isServing && currentSection.sectionTitle.toLowerCase() !== 'to serve') {
        toServeLines.push(line);
      } else {
        currentSection.lines.push(line);
      }
    }
  });

  if (currentSection.lines.length > 0) {
    sections.push(currentSection);
  }

  if (toServeLines.length > 0) {
    const existing = sections.find(s => s.sectionTitle.toLowerCase() === 'to serve');
    if (existing) {
      existing.lines.push(...toServeLines);
    } else {
      sections.push({ sectionTitle: 'To Serve', lines: toServeLines });
    }
  }

  return sections;
}
