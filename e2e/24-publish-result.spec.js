/**
 * E2E tests for publishing a local result (opt-in upload, then a /results/<id> permalink).
 *
 * These need a real backend with publish_enabled, and a DM3 build with VITE_PUBLISH_ENABLED=true
 * pointing at it, so they run only when E2E_PUBLISH_BACKEND is set (to anything). The backend
 * must allow the page's origin (localhost:5173 or localhost:3000 in its CORS list). The result is
 * a real HyPhy 2.5 FEL document (e2e/fixtures/hyphy/bglobin.nex.FEL.json).
 */
import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from './fixtures/coverage.js';
import { freshStart, seedCompletedAnalysis } from './fixtures/helpers.js';

const FEL_JSON = fs.readFileSync(
	path.join(import.meta.dirname, 'fixtures/hyphy/bglobin.nex.FEL.json'),
	'utf8'
);

test.skip(!process.env.E2E_PUBLISH_BACKEND, 'needs a local backend with publish_enabled');

async function openSeededResult(page) {
	await freshStart(page);
	await seedCompletedAnalysis(page, {
		resultJson: FEL_JSON,
		method: 'FEL',
		fileName: 'bglobin.nex',
		metadata: { executionMode: 'wasm' }
	});
	await page.reload();
	await page.waitForSelector('.sample-card', { timeout: 60000 });
	await page.locator('button:has-text("Results")').first().click();
	const card = page.locator('[data-testid="analysis-card"]').first();
	await expect(card).toBeVisible({ timeout: 10000 });
	await card.click();
	await expect(page.locator('[data-testid="analysis-viewer"]')).toBeVisible({ timeout: 10000 });
}

test.describe('Publish a local result', () => {
	test('nothing is uploaded until the user confirms, and cancelling uploads nothing', async ({
		page
	}) => {
		const uploads = [];
		page.on('request', (r) => {
			if (r.url().includes('socket.io') && (r.postData() || '').includes('result:publish'))
				uploads.push(r.url());
		});
		page.on('websocket', (ws) =>
			ws.on('framesent', (f) => {
				if (String(f.payload).includes('result:publish')) uploads.push('ws');
			})
		);
		await openSeededResult(page);
		await expect(page.getByTestId('publish-result')).toBeVisible();
		await expect(page.getByTestId('copy-share-link')).toHaveCount(0);

		await page.getByTestId('publish-result').click();
		const confirm = page.getByTestId('publish-confirm');
		await expect(confirm).toContainText('uploads the result JSON');
		await expect(confirm).toContainText('365 days');
		await expect(confirm).toContainText('only from this browser');
		await expect(confirm).toContainText('alignment file is not uploaded');
		await expect(confirm).toContainText('bglobin.nex');
		await page.getByTestId('publish-confirm-cancel').click();
		await expect(confirm).toHaveCount(0);
		await page.waitForTimeout(500);
		expect(uploads).toEqual([]);
	});

	test('publishes, opens from a fresh browser with a provenance notice, then unpublishes', async ({
		page,
		browser
	}) => {
		await openSeededResult(page);
		await page.getByTestId('publish-result').click();
		await page.getByTestId('publish-confirm-yes').click();

		const dialog = page.getByTestId('share-dialog');
		await expect(dialog).toBeVisible({ timeout: 30000 });
		const link = await dialog.locator('input[aria-label="Share link"]').inputValue();
		expect(link).toMatch(/\/results\/fel-[0-9a-f-]{36}$/);
		await expect(page.getByTestId('unpublish-result')).toBeVisible();
		await expect(page.getByTestId('publish-result')).toHaveCount(0);

		// Someone else, with no local history, opens the link.
		const other = await browser.newContext();
		const viewer = await other.newPage();
		await viewer.goto(link);
		await expect(
			viewer.locator('[data-testid="analysis-viewer"] .hyphy-scope-container')
		).toBeVisible({ timeout: 30000 });
		await expect(viewer.getByTestId('shared-published-notice')).toContainText(
			'did not run the analysis'
		);

		// The publisher remembers it across a reload, and can still unpublish.
		await page.reload();
		await page.locator('button:has-text("Results")').first().click();
		await page.locator('[data-testid="analysis-card"]').first().click();
		await expect(page.getByTestId('unpublish-result')).toBeVisible({ timeout: 10000 });
		await page.getByTestId('unpublish-result').click();
		await expect(page.getByTestId('publish-result')).toBeVisible({ timeout: 30000 });

		await viewer.reload();
		await expect(viewer.getByTestId('shared-not-found')).toBeVisible({ timeout: 30000 });
		await other.close();
	});
});
