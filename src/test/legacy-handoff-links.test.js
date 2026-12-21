import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, cleanup } from '@testing-library/svelte';
import LegacyMethodsCard from '../lib/LegacyMethodsCard.svelte';
import {
	DM2_ONLY_METHODS,
	LEGACY_DM2_URL,
	handoffUrl,
	legacyUrl
} from '../lib/config/externalLinks.js';

afterEach(() => {
	cleanup();
	vi.unstubAllEnvs();
	vi.resetModules();
});

describe('DM2 hand-off links', () => {
	it('lists difFUBAR, HIV-TRACE and FLEA at their DM2 routes', () => {
		expect(DM2_ONLY_METHODS.map((m) => [m.name, m.path])).toEqual([
			['difFUBAR', '/difFubar'],
			['HIV-TRACE', '/hivtrace'],
			['FLEA', '/flea']
		]);
	});

	for (const variant of ['card', 'compact']) {
		it(`renders every entry as an external link (${variant})`, () => {
			const { getByTestId } = render(LegacyMethodsCard, { props: { variant } });
			for (const m of DM2_ONLY_METHODS) {
				const a = getByTestId(`legacy-link-${m.id}`);
				expect(a.getAttribute('href')).toBe(m.url || `${LEGACY_DM2_URL}${m.path}`);
				expect(a.getAttribute('target')).toBe('_blank');
				expect(a.getAttribute('rel')).toContain('noopener');
				expect(a.textContent).toContain(m.name);
			}
		});
	}

	it('links HIV-TRACE at its own site, not through the legacy host', () => {
		const hivtrace = DM2_ONLY_METHODS.find((m) => m.id === 'hivtrace');
		expect(handoffUrl(hivtrace)).toBe('https://hivtrace.datamonkey.org/');
		const flea = DM2_ONLY_METHODS.find((m) => m.id === 'flea');
		expect(handoffUrl(flea)).toBe(`${LEGACY_DM2_URL}/flea`);
	});

	it('defaults to datamonkey.org', () => {
		expect(legacyUrl('/flea')).toBe('https://www.datamonkey.org/flea');
	});

	it('takes the host from VITE_LEGACY_DM2_URL and drops trailing slashes', async () => {
		vi.stubEnv('VITE_LEGACY_DM2_URL', 'https://classic.example.org//');
		vi.resetModules();
		const mod = await import('../lib/config/externalLinks.js');
		expect(mod.legacyUrl('/hivtrace')).toBe('https://classic.example.org/hivtrace');
	});
});
