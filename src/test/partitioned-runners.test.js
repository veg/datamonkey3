/**
 * What the two runners hand on for a multi-partition NEXUS.
 *
 * The input is a real GARD-screened file: HyPhy's CD2 alignment cut at the breakpoints of a real
 * GARD run, three CHARSETs and three trees. HyPhy reads the partitions and (when no --tree is
 * given) one tree per partition from that file, so the runners must not strip its TREES block,
 * must not rename names in it as if it were FASTA, and for a browser run with the file's own trees
 * must send no tree argument at all.
 *
 * Named without "-backend" on purpose: vite.config.ts excludes files with that in the name.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';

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

const mockSocket = {
	connected: true,
	connect: vi.fn(),
	disconnect: vi.fn(),
	emit: vi.fn(),
	on: vi.fn(),
	off: vi.fn(),
	timeout: vi.fn()
};
vi.mock('socket.io-client', () => ({ default: vi.fn(() => mockSocket) }));

const { aioliStore } = await import('../stores/aioli.js');
const { wasmAnalysisRunner } = await import('../lib/services/WasmAnalysisRunner.js');
const { backendAnalysisRunner } = await import('../lib/services/BackendAnalysisRunner.js');
const { analysisStore } = await import('../stores/analyses.js');

const NEXUS = readFileSync('src/test-data/cd2-gard-screened.nex', 'utf8');
const NJ = '((Human:0.1,Chimp:0.1):0.1,Baboon:0.1,Cow:0.1);';

async function wasmRun(fastaData, treeData, inputOptions) {
	const mounted = [];
	const exec = vi.fn(async () => ({ stdout: '' }));
	aioliStore.set({
		mount: async (files) => {
			mounted.push(...files);
			return files.map((f) => `/shared/data/${f.name}`);
		},
		exec,
		download: async () => 'blob:x'
	});
	global.fetch = vi.fn(async () => ({
		blob: async () => ({ text: async () => '{"MLE":{}}' })
	}));
	await wasmAnalysisRunner.executeWasmAnalysis(
		'f1',
		'fel',
		{ geneticCode: 'Universal', geneticCodeId: 0 },
		fastaData,
		treeData,
		inputOptions
	);
	return { mounted, argv: exec.mock.calls[0][1] };
}

describe('browser runner', () => {
	it('sends the NEXUS untouched and no --tree when the file trees are used', async () => {
		const { mounted, argv } = await wasmRun(NEXUS, '', { partitioned: true, useFileTrees: true });
		expect(mounted.map((f) => f.name)).toEqual(['user.nex']);
		expect(mounted[0].data).toBe(NEXUS);
		expect(mounted[0].data.match(/CHARSET/g)).toHaveLength(3);
		expect(mounted[0].data.match(/\bTREE tree_\d/g)).toHaveLength(3);
		expect(argv).not.toContain('--tree');
	});

	it('keeps the partitions but sends the chosen tree when file trees are not used', async () => {
		const { mounted, argv } = await wasmRun(NEXUS, NJ, { partitioned: true, useFileTrees: false });
		expect(mounted.map((f) => f.name)).toEqual(['user.nex', 'user.tree']);
		expect(mounted[0].data).toBe(NEXUS);
		expect(argv).toContain('--tree');
	});

	it('still strips the TREES block of an ordinary run (the old behaviour for one partition)', async () => {
		const { mounted } = await wasmRun(NEXUS, NJ, undefined);
		expect(mounted[0].data).not.toMatch(/begin\s+trees/i);
	});

	it('accepts an empty tree only for a run that uses the file trees', () => {
		const check = (opts) =>
			wasmAnalysisRunner.validateInput(NEXUS, '', 'fel', { geneticCodeId: 0 }, opts);
		expect(() => check({ partitioned: true, useFileTrees: true })).not.toThrow();
		expect(() => check({})).toThrow(/Tree data is empty/);
	});
});

describe('server runner', () => {
	beforeEach(() => {
		mockSocket.emit.mockClear();
		backendAnalysisRunner.socket = mockSocket;
		vi.spyOn(analysisStore, 'createAnalysis').mockResolvedValue('analysis-1');
		vi.spyOn(analysisStore, 'updateAnalysis').mockResolvedValue(undefined);
	});

	const submitted = async (inputOptions) => {
		await backendAnalysisRunner.runAnalysis(
			'FEL',
			{ geneticCode: 'Universal', executionMode: 'backend' },
			NEXUS,
			NJ,
			'file-1',
			inputOptions
		);
		return mockSocket.emit.mock.calls.find((c) => c[0] === 'fel:spawn')[1];
	};

	it('submits the partitioned NEXUS as written, with the one tree the server can use', async () => {
		const payload = await submitted({ partitioned: true, useFileTrees: false });
		expect(payload.alignment).toBe(NEXUS);
		expect(payload.tree).toBe(NJ);
	});

	it('strips the TREES block of an ordinary submission', async () => {
		const payload = await submitted(undefined);
		expect(payload.alignment).not.toMatch(/begin\s+trees/i);
	});
});
