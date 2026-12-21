/**
 * Opening a HyPhy result .json on the Data tab, and via ?results_url=.
 * The documents are real HyPhy output (src/test-data/results); no alignment is ever stored.
 */

import { test, expect } from './fixtures/coverage.js';
import { freshStart, waitForAppReady } from './fixtures/helpers.js';
import fs from 'fs';
import path from 'path';

const RESULTS = path.resolve('src/test-data/results');
const CASES = [
	{ file: 'CD2.FEL.json', method: 'FEL' },
	{ file: 'CD2.MEME.json', method: 'MEME' },
	{ file: 'Flu.GARD.json', method: 'GARD' }
];

/** Number of alignment files in browser storage. */
async function storedFileCount(page) {
	return page.evaluate(
		() =>
			new Promise((resolve, reject) => {
				const req = indexedDB.open('datamonkey-db');
				req.onsuccess = () => {
					const db = req.result;
					if (!db.objectStoreNames.contains('files')) return resolve(0);
					const count = db.transaction('files').objectStore('files').count();
					count.onsuccess = () => resolve(count.result);
					count.onerror = () => reject(count.error);
				};
				req.onerror = () => reject(req.error);
			})
	);
}

test.describe('Open a result JSON', () => {
	for (const { file, method } of CASES) {
		test(`${method}: a dropped result opens in the viewer, with no stored alignment`, async ({
			page
		}) => {
			await freshStart(page);
			await page.locator('input[type="file"]').setInputFiles(path.join(RESULTS, file));

			const viewer = page.locator('[data-testid="analysis-viewer"]');
			await expect(viewer).toBeVisible({ timeout: 30000 });
			await expect(viewer.getByText(`${method} Analysis`).first()).toBeVisible();
			await expect(page.locator('[data-testid="imported-source"]')).toContainText(file);
			// The real hyphy-scope viewer rendered rather than the fallback or an error
			await expect(viewer.getByText('Something went wrong')).toHaveCount(0);
			await expect(page.getByText('FASTA-999')).toHaveCount(0);

			// Listed in history as an imported result
			await expect(page.locator('[data-testid="analysis-card"]').first()).toContainText(file);
			expect(await storedFileCount(page)).toBe(0);

			// Survives a reload
			await page.reload();
			await waitForAppReady(page);
			await page.locator('button:has-text("Results")').first().click();
			await expect(page.locator('[data-testid="analysis-card"]').first()).toContainText(file);
		});
	}

	test('unrecognised JSON gets a clear message and leaves nothing behind', async ({ page }) => {
		await freshStart(page);
		await page.locator('input[type="file"]').setInputFiles({
			name: 'config.json',
			mimeType: 'application/json',
			buffer: Buffer.from('{"hello": "world"}')
		});
		await expect(page.getByText('not a HyPhy analysis result').first()).toBeVisible({
			timeout: 15000
		});
		await expect(page.getByText('FASTA-999')).toHaveCount(0);
		expect(await storedFileCount(page)).toBe(0);
	});

	test('?results_url= fetches and opens a result', async ({ page }) => {
		const body = fs.readFileSync(path.join(RESULTS, 'CD2.MEME.json'));
		await page.route('https://results.example.test/CD2.MEME.json', (route) =>
			route.fulfill({
				status: 200,
				contentType: 'application/json',
				headers: { 'access-control-allow-origin': '*' },
				body
			})
		);
		await page.goto('/');
		await page.waitForSelector('.sample-card', { timeout: 60000 });
		await page.evaluate(() => indexedDB.deleteDatabase('datamonkey-db'));

		await page.goto(
			'/?results_url=' + encodeURIComponent('https://results.example.test/CD2.MEME.json')
		);
		const viewer = page.locator('[data-testid="analysis-viewer"]');
		await expect(viewer).toBeVisible({ timeout: 60000 });
		await expect(page.locator('[data-testid="imported-source"]')).toContainText('CD2.MEME.json');
		// The parameter is dropped so a reload does not import the result a second time
		await expect(page).not.toHaveURL(/results_url/);
		expect(await storedFileCount(page)).toBe(0);
	});

	test('?results_url= with an unreachable server reports it', async ({ page }) => {
		await page.route('https://nowhere.example.test/**', (route) => route.abort('failed'));
		await page.goto('/?results_url=' + encodeURIComponent('https://nowhere.example.test/r.json'));
		await expect(page.getByText(/Could not open the result from the link/).first()).toBeVisible({
			timeout: 60000
		});
	});

	test('?results_url= refuses a non-http scheme', async ({ page }) => {
		await page.goto('/?results_url=' + encodeURIComponent('file:///etc/passwd'));
		await expect(page.getByText(/must start with http/).first()).toBeVisible({ timeout: 60000 });
	});
});
