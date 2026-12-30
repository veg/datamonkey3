/**
 * Contrast-FEL must not submit while a requested branch set has no tagged branch.
 *
 * The set names (Set1, Set2) exist as soon as the selector opens, so tagging branches into only one
 * of them used to leave Run enabled, and the job then stopped in HyPhy on the empty set.
 */

import { test, expect } from './fixtures/coverage.js';
import { freshStart, loadDemoFile, goToAnalyzeTab, selectMethod } from './fixtures/helpers.js';

test.describe('Contrast-FEL requires a tagged branch in every selected set', () => {
	test('Run stays blocked until both sets have a branch', async ({ page }) => {
		await freshStart(page);
		await loadDemoFile(page, 'small.nex');
		await goToAnalyzeTab(page);
		await selectMethod(page, 'Contrast-FEL');

		const runBtn = page.locator('[data-testid="run-analysis-btn"]');
		const untagged = page.locator('[data-testid="contrast-fel-untagged-warning"]');

		await page.locator('[data-testid="branch-view-list"]').click();
		const rows = page.locator('[data-testid="branch-row-select"]');
		await expect(rows.first()).toBeVisible({ timeout: 10000 });

		// Only Set2 is used: Set1 is selected but empty.
		await rows.nth(0).selectOption('Set2');
		await expect(untagged).toBeVisible({ timeout: 10000 });
		await expect(untagged).toContainText('Set1');
		await expect(runBtn).toBeDisabled();

		await rows.nth(1).selectOption('Set1');
		await expect(untagged).toHaveCount(0);
		await expect(runBtn).toBeEnabled({ timeout: 10000 });

		// Moving the only Set1 branch away blocks it again.
		await rows.nth(1).selectOption('Set2');
		await expect(untagged).toBeVisible({ timeout: 10000 });
		await expect(runBtn).toBeDisabled();
	});
});
