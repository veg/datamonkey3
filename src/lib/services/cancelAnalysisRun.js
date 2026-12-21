import { analysisStore } from '../../stores/analyses';
import { backendAnalysisRunner } from './BackendAnalysisRunner.js';
import { wasmAnalysisRunner } from './WasmAnalysisRunner.js';
import { axomemeAnalysisRunner } from './AxomemeAnalysisRunner.js';

/**
 * Cancel an analysis through the runner that owns it.
 *
 * Cancelling through the store alone only relabels the record: a backend job keeps running on the
 * cluster and a local run keeps computing and can report completion later. Each runner's
 * cancelAnalysis does the engine-side work and then updates the store.
 *
 * @param {object|null} analysis - the stored analysis record, if known
 * @param {string} analysisId
 * @returns {Promise<{ mode: string, serverNotified: boolean|null }>} serverNotified is null for
 *   runs that have no server job
 */
export async function cancelAnalysisRun(analysis, analysisId) {
	const mode = analysis?.metadata?.executionMode;

	if (mode === 'backend') {
		const serverNotified = await backendAnalysisRunner.cancelAnalysis(analysisId, analysis);
		return { mode, serverNotified };
	}
	if (String(analysis?.method ?? '').toLowerCase() === 'axomeme') {
		await axomemeAnalysisRunner.cancelAnalysis(analysisId);
		return { mode: 'axomeme', serverNotified: null };
	}
	if (mode === 'wasm') {
		await wasmAnalysisRunner.cancelAnalysis(analysisId);
		return { mode, serverNotified: null };
	}

	await analysisStore.cancelAnalysis(analysisId);
	return { mode: mode ?? 'unknown', serverNotified: null };
}
