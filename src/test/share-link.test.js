import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { shareLinkState, WASM_SHARE_MESSAGE } from '../lib/utils/shareLink.js';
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

describe('createShareableLink', () => {
	beforeEach(() => vi.stubGlobal('window', { location: { origin: 'https://v3.example.org' } }));
	afterEach(() => vi.unstubAllGlobals());

	it('points at /results/<jobId>', () => {
		expect(createShareableLink(JOB)).toBe(`https://v3.example.org/results/${JOB}`);
	});
});
