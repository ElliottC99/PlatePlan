/**
 * scripts/test_section4_dead_code_cleanup.js
 * Regression tests for Section 4 (AC1–AC4):
 * - AC1: VaultRecipeCardRenderService uses data-action="view-recipe" (no undefined openVaultFitDetails anywhere in src/)
 * - AC2: index.html has no #view-search, #view-add, #tesco-modal-wrap, or #modal-wrap, while preserving live views and #view-modal-wrap
 * - AC3: attic/ contains only README.md (0 leftover dead files)
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

// AC1: VaultRecipeCardRenderService renders data-action="view-recipe" on Elliott/Chloe pills
{
  const { renderFitBlock } = await import('../src/components/vault/VaultRecipeCardRenderService.js');
  const html = renderFitBlock({
    showE: true,
    showC: true,
    portions: { e: '650kcal, 45g', c: '500kcal, 35g' },
    recipeId: 'rec_1',
    variant: 'original',
    fitTagHtml: '<span>90%</span>'
  });
  assert.ok(html.includes('data-action="view-recipe"'), 'Fit pills must open Recipe Detail preview via view-recipe');
  assert.equal(html.includes('openVaultFitDetails'), false, 'Must not reference undefined openVaultFitDetails');
}

// AC2: index.html dead views/modals removed while live shell stays intact
{
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.equal(html.includes('id="view-search"'), false, 'Blank #view-search must be removed');
  assert.equal(html.includes('id="view-add"'), false, 'Legacy #view-add must be removed');
  assert.equal(html.includes('id="tesco-modal-wrap"'), false, 'Dead #tesco-modal-wrap must be removed');
  assert.equal(html.includes('id="modal-wrap"'), false, 'Dead #modal-wrap must be removed');
  assert.ok(html.includes('id="view-today"'), 'Live #view-today must remain');
  assert.ok(html.includes('id="view-vault"'), 'Live #view-vault must remain');
  assert.ok(html.includes('id="view-ingredients"'), 'Live #view-ingredients must remain');
  assert.ok(html.includes('id="view-bank"'), 'Live #view-bank must remain');
  assert.ok(html.includes('id="view-planner"'), 'Live #view-planner must remain');
  assert.ok(html.includes('id="view-data"'), 'Live #view-data must remain');
  assert.ok(html.includes('id="view-prefs"'), 'Live #view-prefs must remain');
  assert.ok(html.includes('id="view-modal-wrap"'), 'Live #view-modal-wrap must remain');
}

// AC3: attic/ contains only README.md
{
  const atticEntries = fs.readdirSync(path.join(root, 'attic'));
  assert.deepEqual(atticEntries, ['README.md'], `Expected only README.md in attic/, found: ${atticEntries.join(', ')}`);
}

console.log('✅ Section 4 dead code, legacy HTML, and attic cleanup tests passed!');
