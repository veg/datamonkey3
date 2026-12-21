/**
 * The REST API documentation page. No backend needed: the method list is served by a stubbed
 * /api/v1/methods, and the page has to stay readable when that request fails.
 */

import { test, expect } from './fixtures/coverage.js';

const METHODS = {
	methods: [
		{
			method: 'fel',
			name: 'FEL',
			description: 'Fixed Effects Likelihood',
			params: { p_value: { type: 'number', default: 0.1, description: 'Significance threshold' } }
		}
	],
	aliases: {}
};

test.describe('REST API documentation', () => {
	test('is linked from the navigation and lists the methods the server reports', async ({
		page
	}) => {
		await page.route('**/api/v1/methods', (route) => route.fulfill({ json: METHODS }));
		await page.goto('/');
		await page.getByTestId('nav-api-docs').click();
		await expect(page).toHaveURL(/\/api-docs$/);
		await expect(page.getByTestId('api-base')).toHaveText(/\/api\/v1$/);
		const methods = page.getByTestId('api-methods');
		await expect(methods).toContainText('Fixed Effects Likelihood');
		await methods.locator('summary').first().click();
		await expect(methods).toContainText('p_value');
	});

	test('stays readable when the method list cannot be loaded', async ({ page }) => {
		await page.route('**/api/v1/methods', (route) => route.abort());
		await page.goto('/api-docs');
		await expect(page.getByTestId('api-methods-unavailable')).toBeVisible();
		await expect(page.getByRole('heading', { name: 'Quick start' })).toBeVisible();
	});
});
