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
