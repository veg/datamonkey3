/**
 * Multi-partition input. The datareader record comes from a real HyPhy run of datareader.bf on a
 * GARD-screened NEXUS (cd2-gard-screened.nex: HyPhy's CD2 alignment cut at the breakpoints of a
 * real GARD run, three partitions with three trees). Skipped when HYPHYMP is not on PATH.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, copyFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
	PARTITION_AWARE_METHODS,
	partitionCount,
	isPartitioned,
	partitionList,
	hasPerPartitionTrees,
	isNexusText,
	planPartitionedRun
} from '../lib/utils/partitions.js';

const hasHyphy = spawnSync('HYPHYMP', ['--version']).status === 0;
const screened = readFileSync('src/test-data/cd2-gard-screened.nex', 'utf8');

let record = null;
let canonicalFasta = '';

beforeAll(() => {
	if (!hasHyphy) return;
	const dir = mkdtempSync(join(tmpdir(), 'datareader-'));
	for (const f of readdirSync('src/data/shared')) {
		if (/\.(ibf|def|bf)$/.test(f)) copyFileSync(join('src/data/shared', f), join(dir, f));
	}
	writeFileSync(
		join(dir, 'datareader.bf'),
		readFileSync('src/data/datareader.bf', 'utf8').replaceAll('/shared/data/', `${dir}/`)
	);
	writeFileSync(join(dir, 'user.nex'), screened);
	writeFileSync(join(dir, 'datareader_params.ibf'), 'genCodeID = 0;\n');
	const run = spawnSync('HYPHYMP', ['./datareader.bf'], { cwd: dir, timeout: 120000 });
	expect(run.error).toBeUndefined();
	record = JSON.parse(readFileSync(join(dir, 'results.json'), 'utf8'));
	canonicalFasta = readFileSync(join(dir, 'user.fasta'), 'utf8');
});

describe.skipIf(!hasHyphy)('a GARD-screened NEXUS as datareader reads it', () => {
	it('reports every partition and a tree for each', () => {
		expect(record.error).toBeUndefined();
		expect(partitionCount(record)).toBe(3);
		expect(isPartitioned(record)).toBe(true);
		const parts = partitionList(record);
		expect(parts).toHaveLength(3);
		expect(parts.every((p) => p.tree?.startsWith('('))).toBe(true);
		expect(hasPerPartitionTrees(record)).toBe(true);
	});

	it('gives the three trees different topologies, so "partition 0 only" is observable', () => {
		const trees = partitionList(record).map((p) => p.tree);
		expect(new Set(trees).size).toBe(3);
	});

	it('writes a canonical FASTA that has already lost the partitions', () => {
		// The page submits this file (AnalyzeTab) unless told otherwise; one concatenated alignment
		// with no CHARSETs and no trees is why partitioned runs need the original NEXUS.
		expect(canonicalFasta.startsWith('>')).toBe(true);
		expect(isNexusText(canonicalFasta)).toBe(false);
		expect(canonicalFasta).not.toMatch(/charset|begin trees/i);
		expect(canonicalFasta.match(/^>/gm)).toHaveLength(10);
	});
});

describe('partition helpers on odd records', () => {
	it('treat a missing or single-partition record as unpartitioned', () => {
		expect(partitionCount(null)).toBe(1);
		expect(partitionCount({ FILE_INFO: { partitions: 1 } })).toBe(1);
		expect(isPartitioned({ FILE_INFO: { partitions: 1 } })).toBe(false);
		expect(hasPerPartitionTrees({ FILE_INFO: { partitions: 1 } })).toBe(false);
	});

	it('does not claim per-partition trees when some partition has none', () => {
		const rec = {
			FILE_INFO: { partitions: 2 },
			FILE_PARTITION_INFO: { 0: { usertree: '(a,b,c);' }, 1: {} }
		};
		expect(hasPerPartitionTrees(rec)).toBe(false);
	});

	it('orders partitions numerically', () => {
		const info = {};
		for (let i = 0; i < 11; i++)
			info[i] = { startcodon: i, endcodon: i, span: 1, usertree: '(a,b,c);' };
		const list = partitionList({ FILE_INFO: { partitions: 11 }, FILE_PARTITION_INFO: info });
		expect(list.map((p) => p.index)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
	});
});

describe('planPartitionedRun', () => {
	const rec = {
		FILE_INFO: { partitions: 3 },
		FILE_PARTITION_INFO: {
			0: { usertree: '(a,b,c);' },
			1: { usertree: '(a,c,b);' },
			2: { usertree: '(b,a,c);' }
		}
	};
	const base = {
		fileMetrics: rec,
		method: 'fel',
		executionMode: 'wasm',
		treeSource: 'partitioned'
	};

	it('sends no tree when the file trees are chosen in the browser', () => {
		expect(planPartitionedRun(base)).toMatchObject({ useFileTrees: true });
	});

	it('keeps the partitions but shares one tree on the server', () => {
		const plan = planPartitionedRun({ ...base, executionMode: 'backend' });
		expect(plan.useFileTrees).toBe(false);
		expect(plan.reason).toMatch(/server/);
	});

	it('shares the tree the user tagged', () => {
		expect(planPartitionedRun({ ...base, hasCustomTree: true }).useFileTrees).toBe(false);
	});

	it('shares one tree when another tree source is picked', () => {
		expect(planPartitionedRun({ ...base, treeSource: 'inferred' }).useFileTrees).toBe(false);
	});

	it('is not a partitioned run for single-partition files or single-partition methods', () => {
		expect(
			planPartitionedRun({ ...base, fileMetrics: { FILE_INFO: { partitions: 1 } } })
		).toBeNull();
		expect(planPartitionedRun({ ...base, method: 'absrel' })).toBeNull();
		expect(planPartitionedRun({ ...base, method: 'contrast-fel' })).toBeNull();
	});

	it('covers the methods whose batch files read partitions', () => {
		expect([...PARTITION_AWARE_METHODS].sort()).toEqual(
			['busted', 'fel', 'fubar', 'meme', 'prime', 'relax', 'slac'].sort()
		);
	});
});
