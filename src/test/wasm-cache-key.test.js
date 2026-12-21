import { describe, it, expect, beforeEach } from 'vitest';
import { buildWasmCacheKey, canonicalJson } from '../lib/utils/analysisCacheKey.js';
import { getCachedOrCompute, generateAnalysisKey, clearAllCache } from '../lib/utils/cacheUtils.js';

const ALN_A = '>s1\nATGAAACCC\n>s2\nATGAAGCCC\n';
const ALN_B = '>s1\nATGAAACCT\n>s2\nATGAAGCCA\n';
const TREE_A = '(s1:0.1,s2:0.2);';
const TREE_B = '(s1:0.3,s2:0.4);';

describe('WASM result cache key', () => {
	beforeEach(() => clearAllCache());

	it('reproduces the defect: the old length-based key collides for different content', () => {
		expect(ALN_A.length).toBe(ALN_B.length);
		expect(TREE_A.length).toBe(TREE_B.length);
		const old = (f, t) => generateAnalysisKey('fel', `${f.length}_${t.length}`, {});
		expect(old(ALN_A, TREE_A)).toBe(old(ALN_B, TREE_B));
	});

	it('differs for equal-length alignments', async () => {
		const a = await buildWasmCacheKey('fel', {}, ALN_A, TREE_A);
		const b = await buildWasmCacheKey('fel', {}, ALN_B, TREE_A);
		expect(a).not.toBe(b);
	});

	it('differs for equal-length trees', async () => {
		const a = await buildWasmCacheKey('fel', {}, ALN_A, TREE_A);
		const b = await buildWasmCacheKey('fel', {}, ALN_A, TREE_B);
		expect(a).not.toBe(b);
	});

	it('does not return a cached result for a different dataset', async () => {
		const run = async (aln) => {
			const key = await buildWasmCacheKey('fel', {}, aln, TREE_A);
			return getCachedOrCompute(key, async () => ({ json: aln }));
		};
		await run(ALN_A);
		const second = await run(ALN_B);
		expect(second.cached).toBe(false);
		expect(second.json).toBe(ALN_B);
		expect((await run(ALN_A)).cached).toBe(true);
	});

	it('differs by method, genetic code, branch selection and engine version', async () => {
		const base = await buildWasmCacheKey('fel', { geneticCode: 'Universal' }, ALN_A, TREE_A);
		const keys = await Promise.all([
			buildWasmCacheKey('meme', { geneticCode: 'Universal' }, ALN_A, TREE_A),
			buildWasmCacheKey('fel', { geneticCode: 'Vertebrate-mtDNA' }, ALN_A, TREE_A),
			buildWasmCacheKey('fel', { geneticCode: 'Universal', branches: ['a'] }, ALN_A, TREE_A),
			buildWasmCacheKey('fel', { geneticCode: 'Universal' }, ALN_A, TREE_A, '9.9.9')
		]);
		for (const k of keys) expect(k).not.toBe(base);
	});

	it('is stable under option key order, including nested objects', async () => {
		const a = await buildWasmCacheKey('fel', { x: 1, y: { p: 1, q: [1, 2] } }, ALN_A, TREE_A);
		const b = await buildWasmCacheKey('fel', { y: { q: [1, 2], p: 1 }, x: 1 }, ALN_A, TREE_A);
		expect(a).toBe(b);
		expect(canonicalJson({ b: 1, a: 2 })).toBe('{"a":2,"b":1}');
	});

	it('does not let content slide between alignment and tree', async () => {
		const a = await buildWasmCacheKey('fel', {}, 'AB', 'C');
		const b = await buildWasmCacheKey('fel', {}, 'A', 'BC');
		expect(a).not.toBe(b);
	});
});
