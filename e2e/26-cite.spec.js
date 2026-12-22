/**
 * The "How to cite" page: reachable from the footer and showing the Datamonkey 3 reference with
 * its DOI. No backend needed.
 */

import { test, expect } from './fixtures/coverage.js';

test.describe('How to cite', () => {
	test('is linked from the footer and shows the Datamonkey 3 reference', async ({ page }) => {
		await page.goto('/');
		await page.getByTestId('footer-cite').click();
		await expect(page).toHaveURL(/\/cite$/);
		await expect(page.getByTestId('cite-text')).toContainText(
			'Datamonkey 3: browser-native molecular evolution analysis. Front. Bioinform. 6:1876305'
		);
		await expect(page.getByTestId('cite-doi')).toHaveAttribute(
			'href',
			'https://doi.org/10.3389/fbinf.2026.1876305'
		);
		await expect(page.getByTestId('cite-bibtex')).toContainText('@article{weaver2026datamonkey3');
	});

	test('the API documentation points to it', async ({ page }) => {
		await page.route('**/api/v1/methods', (route) => route.fulfill({ json: { methods: [] } }));
		await page.goto('/api-docs');
		await page.getByTestId('api-cite').getByRole('link').click();
		await expect(page).toHaveURL(/\/cite$/);
	});
});
