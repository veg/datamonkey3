import { describe, it, expect, afterEach, vi } from 'vitest';
import { LEGACY_DM2_URL } from '../lib/config/externalLinks.js';

afterEach(() => {
	vi.unstubAllEnvs();
	vi.resetModules();
});

describe('legacy DM2 host', () => {
	it('defaults to datamonkey.org', () => {
		expect(LEGACY_DM2_URL).toBe('https://www.datamonkey.org');
	});

	it('takes the host from VITE_LEGACY_DM2_URL and drops trailing slashes', async () => {
		vi.stubEnv('VITE_LEGACY_DM2_URL', 'https://classic.example.org//');
		vi.resetModules();
		const mod = await import('../lib/config/externalLinks.js');
		expect(mod.LEGACY_DM2_URL).toBe('https://classic.example.org');
	});
});
