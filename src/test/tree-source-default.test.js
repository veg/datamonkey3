import { describe, it, expect } from 'vitest';
import { defaultTreeSource } from '../lib/utils/treeSource.js';

describe('default tree source for a newly loaded file', () => {
	it('prefers a tree that came with the file over the inferred one', () => {
		expect(defaultTreeSource({ hasUploadedTree: true, hasInferredTree: true })).toBe('uploaded');
	});

	it('prefers per-partition trees over a single file tree', () => {
		expect(
			defaultTreeSource({ hasPartitionTrees: true, hasUploadedTree: true, hasInferredTree: true })
		).toBe('partitioned');
	});

	it('uses the inferred tree when the file has none', () => {
		expect(defaultTreeSource({ hasInferredTree: true })).toBe('inferred');
	});

	it('asks for an upload when there is no tree at all', () => {
		expect(defaultTreeSource({})).toBe('upload-new');
		expect(defaultTreeSource()).toBe('upload-new');
	});
});
