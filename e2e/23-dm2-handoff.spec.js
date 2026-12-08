/**
 * Methods DM3 does not port (difFUBAR, HIV-TRACE, FLEA) link out to classic Datamonkey.
 * No backend needed: only checks that the links render with the right targets.
 */

import { test, expect } from './fixtures/coverage.js';
import { freshStart } from './fixtures/helpers.js';

const EXPECTED = { difFubar: '/difFubar', hivtrace: '/hivtrace', flea: '/flea' };

test.describe('DM2 hand-off links', () => {
	test.beforeEach(async ({ page }) => {
		await freshStart(page);
	});

	test('landing page card links to the DM2 pages', async ({ page }) => {
		const card = page.getByTestId('legacy-methods-card');
		await expect(card).toBeVisible();
		for (const [id, path] of Object.entries(EXPECTED)) {
			const link = card.getByTestId(`legacy-link-${id}`);
			await expect(link).toHaveAttribute('href', new RegExp(`^https?://.+${path}$`));
			await expect(link).toHaveAttribute('target', '_blank');
		}
	});
});
