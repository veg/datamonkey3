/**
 * Cancelling a backend analysis must tell the server.
 *
 * The Results-tab Cancel button used to call the store only, so the record said "cancelled" while
 * the job kept running on the cluster. These tests pin the routing (cancelAnalysisRun) and the
 * backend runner's ability to cancel from the stored record when it no longer tracks the job.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('$app/environment', () => ({ browser: true }));
vi.mock('../stores/analyses', () => ({
	analysisStore: {
		cancelAnalysis: vi.fn(async () => {}),
		updateAnalysis: vi.fn(async () => {}),
		subscribe: vi.fn(() => () => {})
	}
}));

const { analysisStore } = await import('../stores/analyses');
const { backendAnalysisRunner } = await import('../lib/services/BackendAnalysisRunner.js');
const { wasmAnalysisRunner } = await import('../lib/services/WasmAnalysisRunner.js');
const { cancelAnalysisRun } = await import('../lib/services/cancelAnalysisRun.js');

function fakeSocket(connected = true) {
	return { connected, emit: vi.fn(), on: vi.fn(), off: vi.fn() };
}

describe('cancel reaches the server', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		backendAnalysisRunner.activeAnalyses.clear();
		backendAnalysisRunner.jobMethods.clear();
		backendAnalysisRunner.socket = fakeSocket();
	});

	it("emits '<method>:cancel' with the job id for a tracked job", async () => {
		backendAnalysisRunner.activeAnalyses.set('busted-123', 'a1');
		backendAnalysisRunner.jobMethods.set('busted-123', 'BUSTED');

		const result = await cancelAnalysisRun(
			{ id: 'a1', method: 'BUSTED', metadata: { executionMode: 'backend', jobId: 'busted-123' } },
			'a1'
		);

		expect(backendAnalysisRunner.socket.emit).toHaveBeenCalledWith('busted:cancel', {
			id: 'busted-123'
		});
		expect(result).toEqual({ mode: 'backend', serverNotified: true });
		expect(analysisStore.cancelAnalysis).toHaveBeenCalledWith('a1');
		expect(backendAnalysisRunner.activeAnalyses.has('busted-123')).toBe(false);
	});

	it('cancels from the stored record when the runner no longer tracks the job', async () => {
		const result = await cancelAnalysisRun(
			{
				id: 'a2',
				method: 'Contrast-FEL',
				metadata: { executionMode: 'backend', jobId: 'cfel-9' }
			},
			'a2'
		);

		expect(backendAnalysisRunner.socket.emit).toHaveBeenCalledWith('cfel:cancel', { id: 'cfel-9' });
		expect(result.serverNotified).toBe(true);
	});

	it('still cancels locally and reports it when the server cannot be reached', async () => {
		backendAnalysisRunner.socket = fakeSocket(false);
		const connect = vi
			.spyOn(backendAnalysisRunner, 'connect')
			.mockRejectedValue(new Error('offline'));

		const result = await cancelAnalysisRun(
			{ id: 'a3', method: 'FEL', metadata: { executionMode: 'backend', jobId: 'fel-1' } },
			'a3'
		);

		expect(result.serverNotified).toBe(false);
		expect(analysisStore.cancelAnalysis).toHaveBeenCalledWith('a3');
		connect.mockRestore();
	});

	it('routes a local run to the WASM runner and sends nothing to the server', async () => {
		const spy = vi.spyOn(wasmAnalysisRunner, 'cancelAnalysis').mockResolvedValue();

		const result = await cancelAnalysisRun(
			{ id: 'a4', method: 'FEL', metadata: { executionMode: 'wasm' } },
			'a4'
		);

		expect(spy).toHaveBeenCalledWith('a4');
		expect(backendAnalysisRunner.socket.emit).not.toHaveBeenCalled();
		expect(result).toEqual({ mode: 'wasm', serverNotified: null });
		spy.mockRestore();
	});
});
