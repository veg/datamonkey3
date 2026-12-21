import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
	shareLinkState,
	WASM_SHARE_MESSAGE,
	PUBLISH_SHARE_MESSAGE
} from '../lib/utils/shareLink.js';
import { createShareableLink } from '../lib/utils/exportUtils.js';

const JOB = 'fel-3b1f2c0e-9d4a-4c7b-8e21-5a6f7d8c9b0a';
const completedAt = Date.UTC(2026, 11, 1);
const backendRun = (over = {}) => ({
	id: 'local-1',
	method: 'FEL',
	status: 'completed',
	completedAt,
	metadata: { executionMode: 'backend', jobId: JOB },
	...over
});

describe('share link gating', () => {
	it('is enabled for a completed backend run with a permalink id', () => {
		const s = shareLinkState(backendRun(), 365);
		expect(s.enabled).toBe(true);
		expect(s.jobId).toBe(JOB);
		expect(s.message).toBeNull();
		expect(s.expiresAt.getTime()).toBe(completedAt + 365 * 86400000);
	});

	it('takes the retention period from its argument', () => {
		expect(shareLinkState(backendRun(), 30).expiresAt.getTime()).toBe(completedAt + 30 * 86400000);
	});

	it('is disabled for local WebAssembly runs, with the explanation', () => {
		const s = shareLinkState(backendRun({ metadata: { executionMode: 'wasm', jobId: JOB } }));
		expect(s.enabled).toBe(false);
		expect(s.message).toBe(WASM_SHARE_MESSAGE);
		expect(s.message).toMatch(/Run on the server for a shareable link, or download the JSON/);
	});

	it('is disabled when the execution mode is unknown', () => {
		expect(shareLinkState(backendRun({ metadata: { jobId: JOB } })).enabled).toBe(false);
	});

	it.each(['pending', 'running', 'error', 'interrupted', 'connection_lost'])(
		'is disabled while the status is %s',
		(status) => {
			expect(shareLinkState(backendRun({ status })).enabled).toBe(false);
		}
	);

	it('is disabled for legacy job ids', () => {
		const s = shareLinkState(
			backendRun({ metadata: { executionMode: 'backend', jobId: 'fel-1700000000000-abc123def' } })
		);
		expect(s.enabled).toBe(false);
		expect(s.message).toMatch(/before share links existed/);
	});

	it('is disabled without a job id or analysis', () => {
		expect(shareLinkState(backendRun({ metadata: { executionMode: 'backend' } })).enabled).toBe(
			false
		);
		expect(shareLinkState(null).enabled).toBe(false);
	});
});

describe('share state for local results', () => {
	const NOW = Date.UTC(2026, 11, 9);
	const PUB = 'fel-7f1c2a40-5b3d-4e8f-9a6b-0c1d2e3f4a5b';
	const local = (over = {}) => ({
		id: 'local-2',
		method: 'fel',
		status: 'completed',
		completedAt,
		metadata: { executionMode: 'wasm' },
		...over
	});
	const on = { publishEnabled: true, now: NOW };
	const off = { publishEnabled: false, now: NOW };

	it('offers publishing for a completed wasm or imported result when enabled', () => {
		for (const executionMode of ['wasm', 'imported']) {
			const s = shareLinkState(local({ metadata: { executionMode } }), 365, on);
			expect(s.kind).toBe('publish');
			expect(s.canPublish).toBe(true);
			expect(s.enabled).toBe(false);
			expect(s.message).toBe(PUBLISH_SHARE_MESSAGE);
		}
	});

	it('keeps the old behaviour when publishing is disabled', () => {
		const s = shareLinkState(local(), 365, off);
		expect(s.kind).toBe('disabled');
		expect(s.canPublish).toBe(false);
		expect(s.message).toBe(WASM_SHARE_MESSAGE);
	});

	it.each(['pending', 'running', 'error', 'interrupted'])(
		'does not offer publishing while the status is %s',
		(status) => {
			expect(shareLinkState(local({ status }), 365, on).canPublish).toBe(false);
		}
	);

	it('offers the link of a published result until it expires', () => {
		const expiresAt = new Date(NOW + 86400000).toISOString();
		const rec = local({
			metadata: { executionMode: 'wasm', published: { id: PUB, expiresAt, deleteToken: 't' } }
		});
		const s = shareLinkState(rec, 365, on);
		expect(s.kind).toBe('published');
		expect(s.enabled).toBe(true);
		expect(s.jobId).toBe(PUB);
		expect(s.expiresAt.toISOString()).toBe(expiresAt);
		expect(s.canPublish).toBe(false);
		// still shown as published when the deployment flag is off: the link exists
		expect(shareLinkState(rec, 365, off).kind).toBe('published');
	});

	it('offers publishing again once the publication has expired', () => {
		const rec = local({
			metadata: {
				executionMode: 'wasm',
				published: { id: PUB, expiresAt: new Date(NOW - 1000).toISOString(), deleteToken: 't' }
			}
		});
		expect(shareLinkState(rec, 365, on).kind).toBe('publish');
	});

	it('ignores a published record whose id is not a permalink id', () => {
		const rec = local({
			metadata: {
				executionMode: 'wasm',
				published: { id: '../x', expiresAt: new Date(NOW + 1e9).toISOString(), deleteToken: 't' }
			}
		});
		expect(shareLinkState(rec, 365, on).kind).toBe('publish');
	});

	it('tags backend runs as link', () => {
		expect(shareLinkState(backendRun()).kind).toBe('link');
	});
});

describe('createShareableLink', () => {
	beforeEach(() => vi.stubGlobal('window', { location: { origin: 'https://v3.example.org' } }));
	afterEach(() => vi.unstubAllGlobals());

	it('points at /results/<jobId>', () => {
		expect(createShareableLink(JOB)).toBe(`https://v3.example.org/results/${JOB}`);
	});
});
