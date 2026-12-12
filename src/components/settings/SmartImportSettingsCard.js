/**
 * src/components/settings/SmartImportSettingsCard.js
 * Settings card for Household Free-Tier Gemini AI Recipe Import & 1-Tap Web Clipper Bookmarklet.
 */

import { DEFAULT_GEMINI_MODEL, testGeminiApiKey } from '../../services/RecipeAiParserService.js';
import { buildBookmarkletCode } from '../../services/RecipeImporter.js';

function escapeAttr(str) {
  return String(str ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[ch]));
}

export function renderSmartImportSettingsCard(prefs = {}) {
  const ai = prefs?.ai || {};
  const apiKey = String(ai.geminiApiKey || '');
  const model = String(ai.geminiModel || DEFAULT_GEMINI_MODEL);
  const appUrl = (typeof window !== 'undefined' && window.location)
    ? `${window.location.origin}${window.location.pathname}`
    : 'https://elliottc99.github.io/PlatePlan/';
  const bookmarkletHref = buildBookmarkletCode(appUrl);

  return `
    <div class="pp-settings-card" id="pp-smart-import-card">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:8px;">
        <h3 class="pp-settings-title" style="margin:0;">✨ Smart Recipe Import (Free Gemini AI &amp; Web Clipper)</h3>
        <span class="pp-badge-status" style="${apiKey ? '' : 'background:var(--tertiary-system-grouped-bg);color:var(--secondary-label);'}">
          ${apiKey ? 'AI Rescue Ready' : 'Local Only'}
        </span>
      </div>
      <p style="font-size:12.5px;color:var(--secondary-label);margin:0 0 14px 0;line-height:1.5;">
        Shared across both phones. Paste a free <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener noreferrer" style="color:var(--tint-color);font-weight:600;">Google AI Studio</a> key so cookbook photos, screenshots, and messy TikTok captions parse automatically on the free tier. Clean websites still parse locally with zero API calls.
      </p>

      <div class="pp-settings-grid">
        <div class="pp-input-group">
          <label for="pp-ai-gemini-key">Google AI Studio API Key (Free Tier)</label>
          <div style="display:flex;gap:6px;">
            <input type="password" id="pp-ai-gemini-key" autocomplete="off" value="${escapeAttr(apiKey)}" placeholder="AIza..." style="flex:1;min-width:0;" />
            <button type="button" id="pp-ai-toggle-key-btn" style="padding:8px 12px;border:1px solid var(--separator);border-radius:8px;background:var(--tertiary-system-grouped-bg);color:var(--label);font-size:12px;font-weight:600;cursor:pointer;">Show</button>
          </div>
        </div>

        <div class="pp-input-group">
          <label for="pp-ai-gemini-model">Gemini Flash Model Name (editable if Google rotates free models)</label>
          <input type="text" id="pp-ai-gemini-model" autocomplete="off" value="${escapeAttr(model)}" placeholder="${escapeAttr(DEFAULT_GEMINI_MODEL)}" />
        </div>
      </div>

      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:4px;margin-bottom:16px;">
        <button type="button" id="pp-ai-test-key-btn" style="padding:8px 14px;border:1px solid var(--separator);border-radius:8px;background:var(--tertiary-system-grouped-bg);color:var(--label);font-size:12.5px;font-weight:600;cursor:pointer;">
          Test Connection
        </button>
        <span id="pp-ai-test-status" style="font-size:12px;color:var(--secondary-label);"></span>
      </div>

      <div style="border-top:1px solid var(--separator);padding-top:14px;">
        <div style="font-size:13px;font-weight:700;color:var(--label);margin-bottom:4px;">🔖 1-Tap Browser Web Clipper Bookmarklet</div>
        <p style="font-size:12px;color:var(--secondary-label);margin:0 0 10px 0;line-height:1.45;">
          Drag the button below to your bookmarks bar (or tap <strong>Copy Bookmarklet</strong> on mobile to save as a Safari/Chrome bookmark). Tapping it on any recipe site grabs the recipe directly inside the page and opens PlatePlan Step 2.
        </p>
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
          <a href="${escapeAttr(bookmarkletHref)}" id="pp-clipper-drag-link" style="display:inline-flex;align-items:center;gap:6px;padding:8px 14px;border-radius:8px;background:var(--tint-color);color:#fff;text-decoration:none;font-size:12.5px;font-weight:700;cursor:grab;">
            📋 Clip to PlatePlan
          </a>
          <button type="button" id="pp-clipper-copy-btn" data-bookmarklet="${escapeAttr(bookmarkletHref)}" style="padding:8px 14px;border:1px solid var(--separator);border-radius:8px;background:var(--tertiary-system-grouped-bg);color:var(--label);font-size:12.5px;font-weight:600;cursor:pointer;">
            Copy Bookmarklet
          </button>
          <span id="pp-clipper-copy-status" style="font-size:12px;color:var(--secondary-label);"></span>
        </div>
      </div>
    </div>
  `;
}

export function readSmartImportSettingsFromDOM(container) {
  if (!container) return null;
  const keyEl = container.querySelector('#pp-ai-gemini-key');
  const modelEl = container.querySelector('#pp-ai-gemini-model');
  if (!keyEl && !modelEl) return null;
  return {
    geminiApiKey: String(keyEl?.value || '').trim(),
    geminiModel: String(modelEl?.value || DEFAULT_GEMINI_MODEL).trim() || DEFAULT_GEMINI_MODEL
  };
}

export function bindSmartImportSettingsListeners(container) {
  if (!container) return;

  const keyInput = container.querySelector('#pp-ai-gemini-key');
  const toggleBtn = container.querySelector('#pp-ai-toggle-key-btn');
  if (keyInput && toggleBtn) {
    toggleBtn.onclick = () => {
      const nextType = keyInput.type === 'password' ? 'text' : 'password';
      keyInput.type = nextType;
      toggleBtn.textContent = nextType === 'password' ? 'Show' : 'Hide';
    };
  }

  const testBtn = container.querySelector('#pp-ai-test-key-btn');
  const statusEl = container.querySelector('#pp-ai-test-status');
  if (testBtn && statusEl) {
    testBtn.onclick = async () => {
      const key = String(container.querySelector('#pp-ai-gemini-key')?.value || '').trim();
      const model = String(container.querySelector('#pp-ai-gemini-model')?.value || DEFAULT_GEMINI_MODEL).trim() || DEFAULT_GEMINI_MODEL;
      testBtn.disabled = true;
      statusEl.style.color = 'var(--secondary-label)';
      statusEl.textContent = 'Testing connection...';
      const result = await testGeminiApiKey(key, model);
      testBtn.disabled = false;
      statusEl.style.color = result.ok ? 'var(--badge-green-text, #15803d)' : 'var(--badge-red-text, #b91c1c)';
      statusEl.textContent = result.ok ? `✓ ${result.message}` : `✕ ${result.message}`;
    };
  }

  const dragLink = container.querySelector('#pp-clipper-drag-link');
  if (dragLink) {
    dragLink.addEventListener('click', (e) => e.preventDefault());
  }

  const copyBtn = container.querySelector('#pp-clipper-copy-btn');
  const copyStatus = container.querySelector('#pp-clipper-copy-status');
  if (copyBtn && copyStatus) {
    copyBtn.onclick = async () => {
      const code = copyBtn.dataset.bookmarklet || '';
      try {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          await navigator.clipboard.writeText(code);
          copyStatus.style.color = 'var(--badge-green-text, #15803d)';
          copyStatus.textContent = '✓ Copied! Paste as the URL of a new browser bookmark.';
        } else {
          copyStatus.textContent = 'Clipboard unavailable — drag the "Clip to PlatePlan" link to your bookmarks bar.';
        }
      } catch (_err) {
        copyStatus.textContent = 'Copy blocked — drag the "Clip to PlatePlan" link to your bookmarks bar.';
      }
    };
  }
}
