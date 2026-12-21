/**
 * What the browser path hands to FADE.bf. Flag names are the KeywordArgument declarations in
 * FADE.bf: alignment, tree, branches, grid, model, method, chains, chain-length, burn-in, samples
 * and concentration_parameter (note the underscore). Drives the real runner, as wasm-exec-argv does.
 */
import { describe, it, expect, vi } from 'vitest';

vi.mock('../lib/utils/indexedDBStorage', () => ({
	analysisStorage: {
		getAnalysis: vi.fn(async () => null),
		saveAnalysis: vi.fn(async (a) => a),
		getAllAnalyses: vi.fn(async () => []),
		deleteAnalysis: vi.fn(async () => true),
		clearAllAnalyses: vi.fn(async () => {})
	}
}));
vi.mock('$app/environment', () => ({ browser: true }));

const { aioliStore } = await import('../stores/aioli.js');
const { wasmAnalysisRunner } = await import('../lib/services/WasmAnalysisRunner.js');
const { METHOD_ADVANCED_OPTIONS } = await import('../lib/config/methodAdvancedOptions.js');

const FASTA = `>Human
ALETWGALGQDINLDIP
>Chimp
ALETWGALGQDINLDIP
>Baboon
ALETWGALGQDIDLDIP`;
const TREE = `((Human:0.01,Chimp:0.01):0.02,Baboon:0.03);`;

const DECLARED_BY_FADE_BF = new Set([
	'--alignment',
	'--tree',
	'--branches',
	'--grid',
	'--model',
	'--method',
	'--chains',
	'--chain-length',
	'--burn-in',
	'--samples',
	'--concentration_parameter'
]);

async function run(config) {
	const exec = vi.fn(async () => ({ stdout: '' }));
	aioliStore.set({
		mount: async (files) => files.map((f) => `/shared/data/${f.name}`),
		exec,
		download: async () => 'blob:x'
	});
	global.fetch = vi.fn(async () => ({
		blob: async () => ({ text: async () => '{"MLE":{}}' })
	}));
	await wasmAnalysisRunner.executeWasmAnalysis('f1', 'fade', config, FASTA, TREE);
	return exec.mock.calls[0][1];
}

describe('FADE browser arguments', () => {
	it('runs FADE.bf and sends only flags it declares', async () => {
		const defaults = Object.fromEntries(
			Object.entries(METHOD_ADVANCED_OPTIONS.fade).map(([k, c]) => [k, c.default])
		);
		const argv = await run({ ...defaults, geneticCode: 'Universal', geneticCodeId: 0 });
		expect(argv[1]).toBe('/res/TemplateBatchFiles/SelectionAnalyses/FADE.bf');
		const flags = argv.filter((t) => t.startsWith('--') && t !== '--code');
		for (const flag of flags) expect(DECLARED_BY_FADE_BF.has(flag), flag).toBe(true);
	});

	it('maps each option to its FADE.bf flag', async () => {
		const argv = await run({
			branchesToTest: 'Leaves',
			model: 'JTT',
			posteriorMethod: 'Collapsed-Gibbs',
			grid: 25,
			chains: 4,
			chainLength: 1000000,
			burnIn: 300000,
			samples: 150,
			concentrationParameter: 0.2
		});
		const valueOf = (flag) => argv[argv.indexOf(flag) + 1];
		expect(valueOf('--branches')).toBe('Leaves');
		expect(valueOf('--model')).toBe('JTT');
		expect(valueOf('--method')).toBe('Collapsed-Gibbs');
		expect(valueOf('--grid')).toBe('25');
		expect(valueOf('--chains')).toBe('4');
		expect(valueOf('--chain-length')).toBe('1000000');
		expect(valueOf('--burn-in')).toBe('300000');
		expect(valueOf('--samples')).toBe('150');
		expect(valueOf('--concentration_parameter')).toBe('0.2');
		expect(argv).not.toContain('--concentration-parameter');
		expect(argv).not.toContain('--posterior-method');
	});
});
