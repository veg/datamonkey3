/**
 * Which tree source is selected for a newly loaded file: a tree that came with the file is the
 * default, the inferred neighbor-joining tree is the default only when the file has none, and a
 * choice the user makes is kept.
 */

import { test, expect } from './fixtures/coverage.js';
import {
	freshStart,
	uploadFile,
	goToAnalyzeTab,
	selectMethod,
	clickRunAnalysis,
	TEST_FILES,
	DATA_TYPE_FILES
} from './fixtures/helpers.js';

test.describe('default tree source', () => {
	test.beforeEach(async ({ page }) => {
		await freshStart(page);
	});

	test('a tree in the uploaded file is selected by default', async ({ page }) => {
		await uploadFile(page, TEST_FILES['small.nex']);
		await goToAnalyzeTab(page);
		const uploaded = page.getByTestId('tree-source-uploaded');
		await expect(uploaded).toBeVisible({ timeout: 60000 });
		await expect(uploaded).toBeChecked();
		await expect(page.getByTestId('tree-source-inferred')).not.toBeChecked();
	});

	test('the user can switch to the inferred tree and the choice is kept', async ({ page }) => {
		await uploadFile(page, TEST_FILES['small.nex']);
		await goToAnalyzeTab(page);
		const inferred = page.getByTestId('tree-source-inferred');
		await expect(page.getByTestId('tree-source-uploaded')).toBeChecked({ timeout: 60000 });
		await inferred.check();
		await expect(inferred).toBeChecked();
		await page.waitForTimeout(1500);
		await expect(inferred).toBeChecked();
		await expect(page.getByTestId('tree-source-uploaded')).not.toBeChecked();
	});

	test('a file without a tree defaults to the inferred tree', async ({ page }) => {
		await uploadFile(page, DATA_TYPE_FILES.mitochondrial);
		await goToAnalyzeTab(page);
		const inferred = page.getByTestId('tree-source-inferred');
		await expect(inferred).toBeVisible({ timeout: 60000 });
		await expect(inferred).toBeChecked();
		await expect(page.getByTestId('tree-source-uploaded')).toHaveCount(0);
	});
});

test.describe('default tree source and AxoMEME', () => {
	test.setTimeout(300000);

	// small.nex carries a topology-only tree. It is now the default selection, and AxoMEME cannot use
	// it, so the run takes the inferred tree and says so.
	test('a topology-only file tree left as the default does not block AxoMEME', async ({ page }) => {
		await freshStart(page);
		await uploadFile(page, TEST_FILES['small.nex']);
		await expect(async () => {
			await goToAnalyzeTab(page);
			await expect(page.locator('[data-testid="method-dropdown"]')).toBeVisible({ timeout: 5000 });
		}).toPass({ timeout: 60000 });
		await expect(page.getByTestId('tree-source-uploaded')).toBeChecked();
		await selectMethod(page, 'AxoMEME');
		expect(await clickRunAnalysis(page), 'run button was not clickable').toBe(true);
		await expect(page.getByText(/uses the inferred neighbor-joining tree/i)).toBeVisible({
			timeout: 30000
		});
		await expect(page.getByText(/AXOMEME analysis complete/i)).toBeVisible({ timeout: 180000 });
	});
});
