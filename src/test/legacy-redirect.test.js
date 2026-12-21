import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { resolveLegacyRedirect } from '../lib/utils/legacyRedirect.js';
import { DM3_LANDING_METHODS } from '../lib/config/legacyRoutes.js';

const LEGACY = 'https://dm2.example.org';
const at = (path, origin = 'https://www.datamonkey.org') => new URL(path, origin);
const ID = '5f3c1a9e8b7d6c5a4b3e2d1f';

describe('legacy DM2 paths that reach DM3', () => {
	it('sends a job permalink to the same path on the legacy host', () => {
		expect(resolveLegacyRedirect(at(`/fel/${ID}`), LEGACY)).toEqual({
			status: 302,
			location: `${LEGACY}/fel/${ID}`
		});
	});

	it('keeps sub-routes and the query string', () => {
		expect(resolveLegacyRedirect(at(`/meme/${ID}/results?x=1`), LEGACY).location).toBe(
			`${LEGACY}/meme/${ID}/results?x=1`
		);
		expect(resolveLegacyRedirect(at('/fel/usage'), LEGACY).location).toBe(`${LEGACY}/fel/usage`);
	});

	it.each(['/citations', '/difFubar', '/flea', '/api/v1/status', '/apikey', '/help'])(
		'sends %s to the legacy host',
		(path) => {
			expect(resolveLegacyRedirect(at(path), LEGACY).location).toBe(`${LEGACY}${path}`);
		}
	);

	it.each(['/hivtrace', '/HIVTRACE/', '/hivtrace/5446bc0d355080301f18a8c6?x=1'])(
		'sends %s to the HIV-TRACE site root',
		(path) => {
			const expected = { status: 302, location: 'https://hivtrace.datamonkey.org/' };
			expect(resolveLegacyRedirect(at(path), LEGACY)).toEqual(expected);
			// It does not depend on a legacy host being configured.
			expect(resolveLegacyRedirect(at(path), '')).toEqual(expected);
		}
	);

	it('matches the first segment case-insensitively, as Express does', () => {
		expect(resolveLegacyRedirect(at(`/FEL/${ID}`), LEGACY).location).toBe(`${LEGACY}/FEL/${ID}`);
		expect(resolveLegacyRedirect(at('/DIFFUBAR'), LEGACY).location).toBe(`${LEGACY}/DIFFUBAR`);
	});

	it('opens DM3 with the method preselected for a landing path DM3 serves', () => {
		expect(resolveLegacyRedirect(at('/fel'), LEGACY)).toEqual({
			status: 302,
			location: '/?method=FEL'
		});
		expect(resolveLegacyRedirect(at('/absrel/'), LEGACY).location).toBe('/?method=aBSREL');
		expect(resolveLegacyRedirect(at('/contrast_fel'), LEGACY).location).toBe(
			'/?method=Contrast-FEL'
		);
		expect(resolveLegacyRedirect(at('/multihit'), LEGACY).location).toBe('/?method=MULTI-HIT');
	});

	it('does not need a legacy host to preselect a method', () => {
		expect(resolveLegacyRedirect(at('/slac'), '').location).toBe('/?method=SLAC');
	});

	it('maps every landing method to a method id the selector knows', () => {
		const src = readFileSync(join(process.cwd(), 'src/routes/+page.svelte'), 'utf8');
		const block = src.slice(
			src.indexOf('const methodConfig = {'),
			src.indexOf('Object.keys(methodConfig)')
		);
		const keys = [...block.matchAll(/^\t\t'?([A-Za-z][\w-]*)'?: \{/gm)].map((m) => m[1]);
		for (const method of Object.values(DM3_LANDING_METHODS)) expect(keys).toContain(method);
	});

	it('leaves DM3 routes, the landing page and unrelated paths alone', () => {
		for (const p of ['/', `/results/${ID}`, '/analysis/abc', '/demo/fel', '/debug/wasm', '/nope']) {
			expect(resolveLegacyRedirect(at(p), LEGACY)).toBeNull();
		}
	});

	it('does not redirect to itself when the legacy host is this origin', () => {
		expect(resolveLegacyRedirect(at(`/fel/${ID}`, LEGACY), LEGACY)).toBeNull();
		expect(resolveLegacyRedirect(at('/flea'), '')).toBeNull();
		expect(resolveLegacyRedirect(at('/flea'), 'not a url')).toBeNull();
	});
});
