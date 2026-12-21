// @vitest-environment node
/**
 * The contract between what BackendAnalysisRunner emits and what datamonkey-js-server reads.
 *
 * The server hands `params.job` to the method's job class, and each class
 * (app/<method>/descriptor.js) reads a fixed set of property names out of it. A key spelled any other
 * way is not an error anywhere: the server falls back to its default, so the run completes under
 * Universal code, no SRV, a 100000-step BGM burn-in, and so on, while the UI shows the user's choices.
 * That is how 'ds-variation', 'burn-in', 'error-sink' and the missing genetic_code went unnoticed.
 *
 * Two layers, so the check is not at the mercy of which machine runs it:
 *
 *  1. Always: every key the runner sends must appear in src/test/fixtures/server-descriptor-reads.json,
 *     the property names each descriptor reads, recorded from the server (regenerate with
 *     src/test/helpers/generate-server-reads.cjs).
 *  2. When DM_SERVER_DIR points at a datamonkey-js-server checkout: the emitted payload is run through
 *     the server's own descriptor `fields` functions and the resolved settings are compared with what
 *     the user chose. This is the check that proves the VALUES arrive, not just the names.
 *
 *     DM_SERVER_DIR=/path/to/datamonkey-js-server npx vitest run src/test/server-param-contract.test.js
 *
 * NOT NAMED backend-*.test.js: vite.config.ts excludes that pattern from the vitest run.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createRequire } from 'node:module';
import { backendAnalysisRunner, backendMethodName } from '../lib/services/BackendAnalysisRunner.js';
import { geneticCodeName, GENETIC_CODES } from '../lib/config/geneticCodes.js';
import { analysisStore } from '../stores/analyses.js';
import serverReads from './fixtures/server-descriptor-reads.json';

const require = createRequire(import.meta.url);

const mockSocket = {
	connected: true,
	connect: vi.fn(),
	disconnect: vi.fn(),
	emit: vi.fn(),
	on: vi.fn(),
	off: vi.fn(),
	timeout: vi.fn(() => ({ emit: vi.fn() }))
};

vi.mock('socket.io-client', () => ({ default: vi.fn(() => mockSocket) }));

vi.mock('../stores/analyses.js', () => ({
	analysisStore: {
		subscribe: (run) => {
			run({ analyses: [], activeAnalyses: [] });
			return () => {};
		},
		createAnalysis: vi.fn(),
		updateAnalysis: vi.fn(),
		startAnalysisProgress: vi.fn(),
		updateAnalysisProgress: vi.fn(),
		updateAnalysisProgressById: vi.fn(),
		completeAnalysisProgress: vi.fn(),
		completeAnalysisProgressById: vi.fn(),
		removeFromActiveAnalyses: vi.fn(),
		cancelAnalysis: vi.fn()
	}
}));

// CD2-slim: ten codon sequences and their tree, the same data the manual backend tests use.
const FASTA = `>Human
GCCTTGGAAACCTGGGGTGCCTTGGGTCAGGACATCAACTTGGACATTCCT
>Chimp
GCCTTGGAAACCTGGGGTGCCTTGGGTCAGGACATCAACTTGGACATTCCT
>Baboon
GCTTTGGAAACCTGGGGAGCGCTGGGTCAGGACATCAACTTGGACATTCCT
>RhMonkey
GCTTTGGAAACCTGGGGAGCGCTGGGTCAGGACATCGACTTGGACATTCCT
>Cow
AGCATTGTCGTCTGGGGTGCCCTGGATCATGACCTCAACCTGGACATTCCT
>Pig
ACTGAGGTTGTCTGGGGCATCGTGGATCAAGACATCAACCTGGACATTCCT
>Horse
AATATCACCATCTTGGGTGCCCTGGAACGTGATATCAACCTGGACATTCCT
>Cat
GATGATATCGTCTGGGGTACCCTGGGTCAGGACATCAACCTGGACATTCCT
>Mouse
AATGAGACCATCTGGGGTGTCTTGGGTCATGGCATCACCCTGAACATCCCC
>Rat
AGTGGGACCGTCTGGGGTGCCCTGGGTCATGGCATCAACCTGGACATCCCT`;
const TREE = `((((Pig:0.147969,Cow:0.213430):0.085099,Horse:0.165787,Cat:0.264806):0.058611,((RhMonkey:0.002015,Baboon:0.003108):0.022733,(Human:0.004349,Chimp:0.000799):0.011873):0.101856):0.340802,Rat:0.050958,Mouse:0.097950);`;

/**
 * One non-default UI config per method, and what the server's descriptor must resolve it to.
 * `expected` is keyed by the descriptor's own field names (the `self.<field>` it assigns).
 */
const CASES = {
	fel: {
		config: {
			geneticCode: 'Vertebrate-mtDNA',
			srv: 'Yes',
			confidenceIntervals: true,
			resample: 50,
			multipleHits: 'Double',
			siteMultihit: 'Global',
			pValueThreshold: 0.05,
			branchesToTest: 'Internal'
		},
		expected: {
			genetic_code: 'Vertebrate-mtDNA',
			rate_variation: 'Yes',
			ci: 'Yes',
			resample: 50,
			multiple_hits: 'Double',
			site_multihit: 'Global',
			p_value: 0.05,
			branches: 'Internal'
		}
	},
	slac: {
		config: {
			geneticCode: 'Yeast-mtDNA',
			samples: 250,
			pvalue: 0.05,
			branchesToTest: 'Leaves'
		},
		expected: { genetic_code: 'Yeast-mtDNA', samples: 250, p_value: 0.05, branches: 'Leaves' }
	},
	meme: {
		config: {
			geneticCode: 'Mold-Protozoan-mtDNA',
			pvalue: 0.05,
			rates: 3,
			multiple_hits: 'Double',
			site_multihit: 'Global',
			impute_states: 'Yes',
			resample: 10
		},
		expected: {
			genetic_code: 'Mold-Protozoan-mtDNA',
			p_value: 0.05,
			rates: 3,
			multiple_hits: 'Double',
			site_multihit: 'Global',
			impute_states: 'Yes',
			resample: 10
		}
	},
	fubar: {
		config: { geneticCode: 'Invertebrate-mtDNA', grid: 30, concentration_parameter: 0.3 },
		expected: {
			genetic_code: 'Invertebrate-mtDNA',
			number_of_grid_points: 30,
			concentration_of_dirichlet_prior: 0.3
		}
	},
	'b-still': {
		config: {
			geneticCode: 'Ciliate-Nuclear',
			grid: 25,
			concentration_parameter: 0.2,
			method: 'Collapsed-Gibbs',
			ebf: 20,
			radius_threshold: 0.7
		},
		expected: {
			genetic_code: 'Ciliate-Nuclear',
			number_of_grid_points: 25,
			concentration_of_dirichlet_prior: 0.2,
			method: 'Collapsed-Gibbs',
			ebf: 20,
			radius_threshold: 0.7
		}
	},
	absrel: {
		config: {
			geneticCode: 'Echinoderm-mtDNA',
			srv: 'No',
			multipleHits: 'Double',
			blb: 2,
			branchesToTest: 'Leaves'
		},
		expected: {
			genetic_code: 'Echinoderm-mtDNA',
			srv: 'No',
			multiple_hits: 'Double',
			blb: 2,
			branches: 'Leaves'
		}
	},
	bgm: {
		config: {
			geneticCode: 'Euplotid-Nuclear',
			steps: 20000,
			burnIn: 500,
			samples: 50,
			maxParents: 3,
			minSubs: 4
		},
		expected: {
			genetic_code: 'Euplotid-Nuclear',
			length_of_each_chain: 20000,
			number_of_burn_in_samples: 500,
			number_of_samples: 50,
			maximum_parents_per_node: 3,
			minimum_subs_per_site: 4
		}
	},
	busted: {
		config: {
			geneticCode: 'Alt-Yeast-Nuclear',
			srv: 'Branch-site',
			errorSink: 'Yes',
			multipleHits: 'Double+Triple',
			rates: 4,
			synRates: 5,
			gridSize: 500,
			startingPoints: 3,
			branchesToTest: 'Internal'
		},
		expected: {
			genetic_code: 'Alt-Yeast-Nuclear',
			ds_variation: 'Branch-site',
			error_protection: 'Yes',
			multihit: 'Double+Triple',
			rates: 4,
			syn_rates: 5,
			grid_size: 500,
			starting_points: 3,
			branches: 'Internal'
		}
	},
	'contrast-fel': {
		config: {
			geneticCode: 'Ascidian-mtDNA',
			branchSet1: 'Source',
			branchSet2: 'Test',
			branchSet3: 'Reference',
			srv: 'No',
			permutations: 'No',
			pvalue: 0.01,
			qvalue: 0.1
		},
		expected: {
			genetic_code: 'Ascidian-mtDNA',
			branch_sets: 'Source:Test:Reference',
			rate_variation: 'No',
			permutations: 'No',
			p_value: 0.01,
			q_value: 0.1
		}
	},
	'multi-hit': {
		config: { geneticCode: 'Flatworm-mtDNA', rates: 4, triple_islands: 'Yes' },
		expected: { genetic_code: 'Flatworm-mtDNA', rate_classes: 4, triple_islands: 'Yes' }
	},
	nrm: {
		config: { geneticCode: 'Blepharisma-Nuclear' },
		expected: { genetic_code: 'Blepharisma-Nuclear', branches: 'All' }
	},
	relax: {
		config: {
			geneticCode: 'Vertebrate-mtDNA',
			testBranches: 'TEST',
			referenceBranches: 'REFERENCE',
			models: 'Minimal',
			rates: 4,
			mode: 'Group mode',
			killZeroLengths: 'Yes'
		},
		expected: {
			genetic_code: 'Vertebrate-mtDNA',
			test_branches: 'TEST',
			reference_branches: 'REFERENCE',
			models: 'Minimal',
			rates: 4,
			mode: 'Group mode',
			kill_zero_lengths: 'Yes'
		}
	},
	prime: {
		config: {
			geneticCode: 'Yeast-mtDNA',
			branchesToTest: 'Internal',
			propertySet: 'ATCHLEY',
			pValueThreshold: 0.05,
			imputeStates: 'Yes'
		},
		expected: {
			genetic_code: 'Yeast-mtDNA',
			branches: 'Internal',
			property_set: 'ATCHLEY',
			pvalue: 0.05,
			impute_states: 'Yes'
		}
	},
	axomeme: {
		// A neural surrogate with no genetic code at all; only its own options travel.
		config: { callMode: 'zscore', maxSpecies: 64 },
		expected: { call_mode: 'zscore', max_species: 64 }
	}
};

/**
 * Keys the runner sends that the server's descriptor never reads. Each is a server-side gap, not a
 * naming mistake on this side; listing them keeps "sent but ignored" from growing unnoticed.
 */
const SENT_BUT_UNREAD = {
	meme: ['branches'],
	fubar: ['branches'],
	'b-still': ['branches'],
	'contrast-fel': ['output'],
	nrm: ['rate_classes', 'triple_islands']
};

/** Properties the runner sends for its own bookkeeping rather than for a descriptor. */
const BOOKKEEPING = ['id', 'analysis_type', 'gencodeid'];

async function submit(method, config) {
	analysisStore.createAnalysis.mockResolvedValue('analysis-1');
	mockSocket.emit.mockClear();
	const result = await backendAnalysisRunner.runAnalysis(
		method,
		{ executionMode: 'backend', ...config },
		FASTA,
		TREE,
		'file-1'
	);
	const [event, data] = mockSocket.emit.mock.calls[0];
	return { event, data, ...result };
}

beforeEach(() => {
	backendAnalysisRunner.socket = mockSocket;
	mockSocket.connected = true;
	backendAnalysisRunner.activeAnalyses.clear();
	backendAnalysisRunner.jobMethods.clear();
});

describe('genetic code names', () => {
	it('geneticCodeName inverts geneticCodeId for every exposed code', () => {
		for (const code of GENETIC_CODES) {
			expect(geneticCodeName(code.id)).toBe(code.hyphy);
		}
	});

	it('refuses an id outside the table instead of falling back to Universal', () => {
		expect(() => geneticCodeName(99)).toThrow(/Unknown genetic code id/);
	});

	it('names the same code the server resolves from the numeric id', () => {
		// The server indexes its own table by gencodeid + 1 (app/code.js); this is the same position.
		expect(
			backendAnalysisRunner.prepareAnalysisParameters('FEL', { geneticCodeId: 5 })
		).toMatchObject({
			gencodeid: 5,
			genetic_code: 'Ciliate-Nuclear'
		});
	});
});

describe('event names', () => {
	it.each([
		['contrast-fel', 'cfel'],
		['Contrast-FEL', 'cfel'],
		['multi-hit', 'multihit'],
		['b-still', 'bstill'],
		['FEL', 'fel'],
		['aBSREL', 'absrel']
	])('maps %s to %s', (method, expected) => {
		expect(backendMethodName(method)).toBe(expected);
	});

	it.each(['Contrast-FEL', 'Multi-hit', 'B-STILL', 'FEL'])(
		'cancel for %s is the per-method event with the job id the server reads',
		async (method) => {
			const { jobId, analysisId } = await submit(method, { geneticCode: 'Universal' });
			mockSocket.emit.mockClear();

			await backendAnalysisRunner.cancelAnalysis(analysisId);

			expect(mockSocket.emit).toHaveBeenCalledWith(`${backendMethodName(method)}:cancel`, {
				id: jobId
			});
			expect(mockSocket.emit.mock.calls.map((c) => c[0])).not.toContain('cancel');
		}
	);
});

describe('payload names are keys the server descriptors read (snapshot)', () => {
	it.each(Object.keys(CASES))('%s', async (method) => {
		const { event, data } = await submit(method, CASES[method].config);
		expect(event).toBe(`${backendMethodName(method)}:spawn`);

		const reads = new Set(serverReads.reads[method]);
		const unread = new Set(SENT_BUT_UNREAD[method] ?? []);
		const stray = Object.keys(data.job).filter(
			(key) => !BOOKKEEPING.includes(key) && !reads.has(key) && !unread.has(key)
		);
		expect(stray, `${method}: keys no descriptor reads`).toEqual([]);

		if (method === 'axomeme') {
			expect(data.job).not.toHaveProperty('genetic_code');
		} else {
			expect(reads.has('genetic_code')).toBe(true);
			expect(data.job.genetic_code).toBe(CASES[method].expected.genetic_code);
		}
	});
});

const serverDir = process.env.DM_SERVER_DIR;

describe.skipIf(!serverDir)('payload values survive the real server descriptors', () => {
	const harness = serverDir ? require('./helpers/serverDescriptors.cjs') : null;
	const loaded = serverDir ? harness.loadServerDescriptors(serverDir) : null;
	const resolve = async (method, config) => {
		const { data } = await submit(method, config);
		return harness.resolveFields(
			loaded.descriptors[method],
			loaded.ctx,
			harness.serverJobFor(data)
		);
	};

	it.each(Object.keys(CASES))('%s resolves every option the user set', async (method) => {
		const fields = await resolve(method, CASES[method].config);
		expect(fields).toMatchObject(CASES[method].expected);
	});

	it.each(GENETIC_CODES.map((code) => [code.hyphy, code.id]))(
		'genetic code %s reaches every method that takes one',
		async (name, id) => {
			for (const method of Object.keys(CASES).filter((m) => m !== 'axomeme')) {
				const fields = await resolve(method, { geneticCodeId: id });
				expect(fields.genetic_code, method).toBe(name);
			}
		}
	);

	it('FEL: SRV off, CI off and no resampling are honoured, not just their "on" values', async () => {
		const fields = await resolve('fel', { srv: 'No', confidenceIntervals: false });
		expect(fields).toMatchObject({ rate_variation: 'No', ci: 'No' });
	});

	it('BUSTED: error sink and multiple hits default to off', async () => {
		const fields = await resolve('busted', {});
		expect(fields).toMatchObject({ error_protection: 'No', multihit: 'None' });
	});

	it('BGM: the DM3 defaults replace the server defaults (burn-in 100000, 1000000 steps)', async () => {
		const fields = await resolve('bgm', {});
		expect(fields).toMatchObject({
			number_of_burn_in_samples: 1000,
			length_of_each_chain: 10000
		});
	});

	it('Contrast-FEL: four groups are all forwarded', async () => {
		const fields = await resolve('contrast-fel', {
			branchSet1: 'A',
			branchSet2: 'B',
			branchSet3: 'C',
			branchSet4: 'D'
		});
		expect(fields.branch_sets).toBe('A:B:C:D');
	});
});
