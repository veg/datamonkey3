/**
 * When the in-browser HyPhy engine cannot load, the execution-mode panel must still render, keep
 * the Backend Server option, switch off Local with a reason, and default to the backend.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/svelte';
import { tick } from 'svelte';
import MethodSelector from '../lib/MethodSelector.svelte';
import { analysisConfig } from '../stores/analysisConfig.js';
import { backendConnectivity } from '../stores/backendConnectivity.js';
import { engineStatus, markEngineUnavailable, markEngineReady } from '../stores/engine.js';
import { fileMetricsStore } from '../stores/fileInfo.js';

vi.mock('$app/environment', () => ({ browser: true }));
vi.mock('$app/navigation', () => ({ goto: vi.fn() }));
vi.mock('../lib/utils/indexedDBStorage.js', () => ({
	fileStorage: {
		getAllFiles: vi.fn().mockResolvedValue([]),
		getFile: vi.fn().mockResolvedValue(null),
		saveFile: vi.fn().mockResolvedValue(true),
		deleteFile: vi.fn().mockResolvedValue(true)
	},
	analysisStorage: {
		getAllAnalyses: vi.fn().mockResolvedValue([]),
		saveAnalysis: vi.fn().mockResolvedValue(true),
		getAnalysis: vi.fn().mockResolvedValue(null),
		deleteAnalysis: vi.fn().mockResolvedValue(true),
		getAnalysesByFileId: vi.fn().mockResolvedValue([]),
		clearAllAnalyses: vi.fn().mockResolvedValue(true)
	}
}));

const methodConfig = {
	FEL: { command: 'fel', outputSuffix: 'FEL.json', url: 'fel', args: [], description: 'FEL' },
	AxoMEME: {
		command: null,
		outputSuffix: null,
		url: 'axomeme',
		args: [],
		runner: 'axomeme',
		noGeneticCode: true,
		description: 'AxoMEME'
	}
};

async function mountWith({ connected, method, saved }) {
	if (saved) analysisConfig.update((s) => ({ ...s, ...saved }));
	backendConnectivity.set({
		isConnected: connected,
		isConnecting: false,
		serverUrl: 'http://localhost:7015',
		lastChecked: null,
		error: null
	});
	fileMetricsStore.set({ FILE_INFO: { sequences: 10, sites: 100 } });
	const runMethod = vi.fn();
	render(MethodSelector, { props: { methodConfig, runMethod } });
	await fireEvent.change(screen.getByTestId('method-dropdown'), { target: { value: method } });
	await tick();
	await tick();
	return {
		runMethod,
		local: document.querySelector('input[value="local"]'),
		backend: document.querySelector('input[value="backend"]'),
		run: screen.getByTestId('run-analysis-btn')
	};
}

describe('execution mode with the engine unavailable', () => {
	beforeEach(() => {
		analysisConfig.reset();
		markEngineUnavailable('The in-browser analysis engine could not be downloaded.');
	});

	afterEach(() => {
		cleanup();
		fileMetricsStore.set(null);
		engineStatus.set({ status: 'loading', reason: null });
	});

	it('disables only Local, explains why, and selects Backend by default', async () => {
		const { local, backend, run } = await mountWith({ connected: true, method: 'FEL' });
		expect(local.disabled).toBe(true);
		expect(backend.disabled).toBe(false);
		expect(backend.checked).toBe(true);
		expect(local.checked).toBe(false);
		expect(screen.getByTestId('local-unavailable-notice').textContent).toContain(
			'could not be downloaded'
		);
		expect(run.disabled).toBe(false);
	});

	it('overrides a saved Local choice', async () => {
		const { backend } = await mountWith({
			connected: true,
			method: 'FEL',
			saved: { executionMode: 'local' }
		});
		expect(backend.checked).toBe(true);
	});

	it('passes the backend mode through when Run is clicked', async () => {
		const { runMethod, run } = await mountWith({ connected: true, method: 'FEL' });
		await fireEvent.click(run);
		expect(runMethod).toHaveBeenCalledTimes(1);
		expect(runMethod.mock.calls[0][1].executionMode).toBe('backend');
	});

	it('with no server either, rests on Backend, says so, and blocks Run', async () => {
		const { backend, run } = await mountWith({ connected: false, method: 'FEL' });
		expect(backend.checked).toBe(true);
		expect(backend.disabled).toBe(true);
		expect(screen.getByTestId('no-run-path')).toBeTruthy();
		expect(run.disabled).toBe(true);
	});

	it('leaves Local available for AxoMEME, which does not use the HyPhy engine', async () => {
		const { local } = await mountWith({ connected: false, method: 'AxoMEME' });
		expect(local.disabled).toBe(false);
	});
});

describe('execution mode with the engine ready', () => {
	beforeEach(() => {
		analysisConfig.reset();
		markEngineReady();
	});
	afterEach(() => {
		cleanup();
		fileMetricsStore.set(null);
		engineStatus.set({ status: 'loading', reason: null });
	});

	it('keeps Local enabled and selected for a fast method', async () => {
		const { local } = await mountWith({ connected: true, method: 'FEL' });
		expect(local.disabled).toBe(false);
		expect(local.checked).toBe(true);
		expect(screen.queryByTestId('local-unavailable-notice')).toBeNull();
	});
});
