/**
 * E2E: the app works without the in-browser HyPhy engine.
 *
 * The engine is a ~6 MB WASM download. On networks that block or rewrite it, and in browsers
 * without WebAssembly, the whole page used to be replaced by an error card, so the backend (which
 * needs no WASM) could not be reached. These tests block the engine and drive a run as far as the
 * backend dispatch, with socket.io mocked (no server is needed).
 */

import { test, expect } from './fixtures/coverage.js';
import { freshStart, loadDemoFile, goToAnalyzeTab, selectMethod } from './fixtures/helpers.js';
import { mockSocketIo } from './fixtures/mockSocketIo.js';

async function openAnalyze(page) {
	await expect(async () => {
		await goToAnalyzeTab(page);
		await expect(page.locator('[data-testid="method-dropdown"]')).toBeVisible({ timeout: 5000 });
	}).toPass({ timeout: 60000 });
}

async function expectBackendDispatch(page, socket) {
	const local = page.locator('input[type="radio"][value="local"]');
	const backend = page.locator('input[type="radio"][value="backend"]');
	await expect(local).toBeDisabled();
	await expect(backend).toBeEnabled();
	await expect(backend).toBeChecked();
	await expect(page.locator('[data-testid="local-unavailable-notice"]')).toBeVisible();

	await page.locator('[data-testid="run-analysis-btn"]').click();
	const [payload] = await socket.waitForEvent('fel:spawn');

	// The alignment is the file's own, as read without HyPhy: eight unique sequences of CD2-slim.
	expect(payload.alignment.match(/^>/gm)).toHaveLength(8);
	expect(payload.alignment).toContain('GCCTTGGAAACCTGGGGTGCCTTGGGTCAGGACATCAACTTGGACATTCCT');
	// The starting tree was inferred in JavaScript and covers exactly those eight sequences.
	expect(payload.tree).toMatch(/^\(.*\);$/);
	expect(payload.tree.match(/[A-Za-z]+:/g)).toHaveLength(8);
	expect(payload.job.id).toMatch(/^fel-[0-9a-f-]{36}$/);
}

test.describe('Engine unavailable', () => {
	test('a blocked engine download leaves the page usable and submits to the backend', async ({
		page
	}) => {
		const socket = await mockSocketIo(page);
		// Everything Aioli fetches lives under /wasm/hyphy/.
		await page.route('**/wasm/hyphy/**', (route) => route.abort());

		await freshStart(page);

		// The page rendered; an explanatory notice replaces nothing.
		const notice = page.locator('[data-testid="engine-unavailable-notice"]');
		await expect(notice).toBeVisible();
		await expect(notice).toContainText('Local execution is unavailable');
		await expect(page.locator('.sample-card').first()).toBeVisible();

		await loadDemoFile(page, 'CD2-slim.fna');
		await openAnalyze(page);
		await selectMethod(page, 'FEL');
		await expectBackendDispatch(page, socket);
	});

	test('a browser without WebAssembly gets the same behaviour', async ({ page }) => {
		const socket = await mockSocketIo(page);
		await page.addInitScript(() => {
			delete window.WebAssembly;
		});

		await freshStart(page);

		const notice = page.locator('[data-testid="engine-unavailable-notice"]');
		await expect(notice).toBeVisible();
		await expect(notice).toContainText('does not support WebAssembly');

		await loadDemoFile(page, 'CD2-slim.fna');
		await openAnalyze(page);
		await selectMethod(page, 'FEL');
		await expectBackendDispatch(page, socket);
	});

	test('an invalid alignment is still rejected with the reason, without the engine', async ({
		page
	}) => {
		await mockSocketIo(page);
		await page.route('**/wasm/hyphy/**', (route) => route.abort());
		await freshStart(page);

		await page
			.locator('input[type="file"]')
			.first()
			.setInputFiles('src/test-data/broken-stop-codons.fna');
		// The JavaScript reader's codon check names the problem, as the HyPhy path does.
		await expect(page.getByText(/stop codon/i).first()).toBeVisible({ timeout: 30000 });
		await expect(page.locator('[data-testid="sequence-info"]')).toHaveCount(0);
	});
});
