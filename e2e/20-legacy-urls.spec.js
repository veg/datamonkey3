/**
 * DM2-shaped URLs that reach DM3: legacy paths go to the legacy host, landing paths open DM3 with
 * the method preselected. The legacy host in the test build is the default production address, which
 * is not contacted: the first response is inspected without following the redirect.
 */
import { test, expect } from './fixtures/coverage.js';
import { loadDemoFile, goToAnalyzeTab } from './fixtures/helpers.js';

test.describe('Legacy DM2 URLs', () => {
	test('a DM2 job permalink redirects to the same path on the legacy host', async ({ request }) => {
		const res = await request.get('/fel/5f3c1a9e8b7d6c5a4b3e2d1f', { maxRedirects: 0 });
		expect(res.status()).toBe(302);
		expect(res.headers()['location']).toMatch(/^https?:\/\/[^/]+\/fel\/5f3c1a9e8b7d6c5a4b3e2d1f$/);
	});

	test('/citations redirects to the legacy host', async ({ request }) => {
		const res = await request.get('/citations', { maxRedirects: 0 });
		expect(res.status()).toBe(302);
		expect(res.headers()['location']).toMatch(/^https?:\/\/[^/]+\/citations$/);
	});

	test('/hivtrace redirects to the HIV-TRACE site, which replaced the DM2 route', async ({
		request
	}) => {
		for (const path of ['/hivtrace', '/hivtrace/5f3c1a9e8b7d6c5a4b3e2d1f']) {
			const res = await request.get(path, { maxRedirects: 0 });
			expect(res.status()).toBe(302);
			expect(res.headers()['location']).toBe('https://hivtrace.datamonkey.org/');
		}
	});

	test('/fel opens DM3 with FEL preselected', async ({ page }) => {
		await page.goto('/fel');
		await expect(page).toHaveURL(/\/\?method=FEL$/);
		await page.waitForSelector('.sample-card', { timeout: 60000 });
	});

	test('the preselected method is chosen in the method dropdown once a file is loaded', async ({
		page
	}) => {
		await page.goto('/meme');
		await page.waitForSelector('.sample-card', { timeout: 60000 });
		await loadDemoFile(page);
		await goToAnalyzeTab(page);
		await expect(page.locator('[data-testid="method-dropdown"]')).toHaveValue('MEME');
	});
});
