/**
 * Upload accepts more than Universal-code codon alignments.
 *
 * Before: every upload was read as Universal-code codon data, so a mitochondrial alignment (TGA in
 * frame, tryptophan in the vertebrate mt code), a protein alignment and a non-coding nucleotide
 * alignment were all rejected before a method could be chosen. These run the real WASM datareader
 * on real sequences and check what the page offers afterwards.
 */

import { test, expect } from './fixtures/coverage.js';
import { freshStart, uploadFile, goToAnalyzeTab, DATA_TYPE_FILES } from './fixtures/helpers.js';

const seqInfo = (page) => page.locator('[data-testid="sequence-info"]');
const optionDisabled = (page, method) =>
	page.locator(`[data-testid="method-dropdown"] option[value="${method}"]`).isDisabled();

async function openDetails(page) {
	await seqInfo(page)
		.getByRole('button', { name: /Show details/ })
		.click();
}

test.describe('Data types at upload', () => {
	test.beforeEach(async ({ page }) => {
		await freshStart(page);
	});

	test('a mitochondrial alignment is rejected under Universal, accepted once the code is changed', async ({
		page
	}) => {
		await uploadFile(page, DATA_TYPE_FILES.mitochondrial);
		await expect(page.getByText(/stop codons/i).first()).toBeVisible({ timeout: 30000 });
		await expect(seqInfo(page)).toHaveCount(0);

		// The same file, re-read under the vertebrate mitochondrial code (id 1) without re-uploading.
		await page.locator('[data-testid="upload-genetic-code-select"]').selectOption('1');
		await expect(seqInfo(page)).toBeVisible({ timeout: 60000 });
		await openDetails(page);
		await expect(seqInfo(page)).toContainText('Vertebrate mitochondrial');
		await expect(seqInfo(page)).toContainText('codon');

		// The method form starts on the code the file was read under, and codon methods are open.
		expect(await goToAnalyzeTab(page)).toBe(true);
		expect(await optionDisabled(page, 'FEL')).toBe(false);
		expect(await optionDisabled(page, 'FADE')).toBe(true);
		// AxoMEME's tokenizer and model are Universal-code only, so it is closed for this file.
		expect(await optionDisabled(page, 'AxoMEME')).toBe(true);
		expect(await optionDisabled(page, 'MEME')).toBe(false);
		await page.locator('[data-testid="method-dropdown"]').selectOption('FEL');
		await expect(page.locator('select.option-select').first()).toHaveValue('Vertebrate-mtDNA');
	});

	test('a protein alignment is accepted and enables only FADE, GARD and BGM', async ({ page }) => {
		await uploadFile(page, DATA_TYPE_FILES.protein);
		await expect(seqInfo(page)).toBeVisible({ timeout: 60000 });
		await openDetails(page);
		await expect(seqInfo(page)).toContainText('aminoacid');
		await expect(seqInfo(page)).toContainText('187 sites');

		expect(await goToAnalyzeTab(page)).toBe(true);
		for (const method of ['FEL', 'MEME', 'SLAC', 'FUBAR', 'aBSREL', 'BUSTED', 'RELAX']) {
			expect(await optionDisabled(page, method), method).toBe(true);
		}
		expect(await optionDisabled(page, 'GARD')).toBe(false);
		expect(await optionDisabled(page, 'BGM')).toBe(false);

		// GARD picks up the stored type: protein data, so a protein substitution model.
		await page.locator('[data-testid="method-dropdown"]').selectOption('GARD');
		await expect(page.locator('[data-testid="genetic-code-not-applicable"]')).toBeVisible();
		await expect(page.locator('[data-testid="run-analysis-btn"]')).toBeEnabled();
	});

	test('a non-coding nucleotide alignment needs the data type chosen, then enables GARD and BGM', async ({
		page
	}) => {
		await uploadFile(page, DATA_TYPE_FILES.offFrame);
		await expect(page.getByText(/divisible by 3/i).first()).toBeVisible({ timeout: 30000 });
		await expect(seqInfo(page)).toHaveCount(0);

		await page.locator('[data-testid="data-type-select"]').selectOption('nucleotide');
		await expect(seqInfo(page)).toBeVisible({ timeout: 60000 });
		await openDetails(page);
		await expect(seqInfo(page)).toContainText('nucleotide');
		await expect(seqInfo(page)).toContainText('601 sites');

		expect(await goToAnalyzeTab(page)).toBe(true);
		expect(await optionDisabled(page, 'FEL')).toBe(true);
		expect(await optionDisabled(page, 'GARD')).toBe(false);
		expect(await optionDisabled(page, 'BGM')).toBe(false);
	});
});
