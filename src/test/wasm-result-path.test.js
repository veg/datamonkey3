/**
 * The WASM runner downloads /shared/data/user.nex.<METHOD>.json after HyPhy exits. Contrast-FEL's
 * batch file defaults its output to <alignment>.FEL.json (HyPhy 2.5.101 run on a three-group
 * alignment wrote user.nex.FEL.json, and the 2.5.98 batch file bundled under static/wasm declares
 * the same default), so without an explicit --output the download looked for a file that was never
 * written. This drives the real runner and checks that the file it downloads is the file it
 * told HyPhy to write.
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

const FASTA = `>Human
GCCTTGGAAACCTGGGGTGCCTTGGGTCAGGACATCAACTTGGACATTCCT
>Chimp
GCCTTGGAAACCTGGGGTGCCTTGGGTCAGGACATCAACTTGGACATTCCT
>Baboon
GCTTTGGAAACCTGGGGAGCGCTGGGTCAGGACATCAACTTGGACATTCCT`;
const TREE = `((Human{A}:0.01,Chimp{A}:0.01):0.02,Baboon{B}:0.03);`;

async function run(method, config) {
	const exec = vi.fn(async () => ({ stdout: '' }));
	const download = vi.fn(async () => 'blob:x');
	aioliStore.set({
		mount: async (files) => files.map((f) => `/shared/data/${f.name}`),
		exec,
		download
	});
	global.fetch = vi.fn(async () => ({
		blob: async () => ({ text: async () => '{"MLE":{}}' })
	}));
	await wasmAnalysisRunner.executeWasmAnalysis('r1', method, config, FASTA, TREE);
	return { argv: exec.mock.calls[0][1], downloaded: download.mock.calls[0][0] };
}

describe('WASM result file path', () => {
	it('asks Contrast-FEL to write the file the runner downloads', async () => {
		const { argv, downloaded } = await run('contrast-fel', {
			branchSet1: 'A',
			branchSet2: 'B'
		});
		expect(downloaded).toBe('/shared/data/user.nex.CONTRAST-FEL.json');
		const i = argv.indexOf('--output');
		expect(i).toBeGreaterThan(-1);
		expect(argv[i + 1]).toBe(downloaded);
	});

	it('leaves FEL on its default output, which is the file it downloads', async () => {
		const { argv, downloaded } = await run('fel', { branchesToTest: 'All' });
		expect(downloaded).toBe('/shared/data/user.nex.FEL.json');
		expect(argv).not.toContain('--output');
	});
});
