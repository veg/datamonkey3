import { PARTITION_TREE_SOURCE } from './partitions.js';

/**
 * The tree source selected for a newly loaded file, before the user has picked one.
 *
 * A tree the user supplied wins over one we computed: the file's own per-partition trees first,
 * then a tree that came with the file, then the neighbor-joining tree inferred from the alignment.
 * With no tree at all the only remaining choice is to upload one.
 *
 * @param {object} available
 * @param {boolean} [available.hasPartitionTrees]  the file carries one tree per partition
 * @param {boolean} [available.hasUploadedTree]    the file carries a tree
 * @param {boolean} [available.hasInferredTree]    a neighbor-joining tree was inferred
 * @returns {'partitioned' | 'uploaded' | 'inferred' | 'upload-new'}
 */
export function defaultTreeSource({ hasPartitionTrees, hasUploadedTree, hasInferredTree } = {}) {
	if (hasPartitionTrees) return PARTITION_TREE_SOURCE;
	if (hasUploadedTree) return 'uploaded';
	if (hasInferredTree) return 'inferred';
	return 'upload-new';
}
