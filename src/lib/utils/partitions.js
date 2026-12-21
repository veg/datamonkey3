/**
 * Multi-partition input (NEXUS CHARSETs with one tree per partition).
 *
 * HyPhy's selection batch files read the partitions of a NEXUS file themselves
 * (alignments.DefineFiltersForPartitions) and take one tree per partition from the file's TREES
 * block (NEXUS_FILE_TREE_MATRIX), but only when no --tree argument is given. A --tree argument
 * makes trees.LoadAnnotatedTreeTopology.match_partitions use that single tree for every partition.
 * So a partitioned analysis needs two things from the app: the original NEXUS text (the canonical
 * FASTA datareader writes has no partitions), and no --tree when the file's own trees are wanted.
 *
 * Which methods accept partitions was read from the batch files in hyphy 2.5.104: FEL, MEME, SLAC,
 * FUBAR, BUSTED, RELAX and PRIME load partitioned data. aBSREL asserts "only works on a single
 * partition dataset", and so do Contrast-FEL and Contrast-MEME. FADE, B-STILL and the multi-hit
 * fit also read partitions but are left on the single-partition path here because their results
 * viewers have not been checked against multi-partition output.
 */

export const PARTITION_AWARE_METHODS = new Set([
	'fel',
	'meme',
	'slac',
	'fubar',
	'busted',
	'relax',
	'prime'
]);

/** Tree source value that means "the trees stored in the NEXUS file, one per partition". */
export const PARTITION_TREE_SOURCE = 'partitioned';

/** Number of data partitions datareader found (1 when unknown). */
export function partitionCount(fileMetrics) {
	const n = Number(fileMetrics?.FILE_INFO?.partitions);
	return Number.isInteger(n) && n > 0 ? n : 1;
}

export function isPartitioned(fileMetrics) {
	return partitionCount(fileMetrics) > 1;
}

/**
 * The partitions datareader reported, in order.
 * @returns {{index: number, start: number, end: number, span: number, tree: string|null}[]}
 */
export function partitionList(fileMetrics) {
	const info = fileMetrics?.FILE_PARTITION_INFO;
	if (!info || typeof info !== 'object') return [];
	return Object.keys(info)
		.sort((a, b) => Number(a) - Number(b))
		.map((key) => {
			const p = info[key] ?? {};
			return {
				index: Number(key),
				start: Number(p.startcodon),
				end: Number(p.endcodon),
				span: Number(p.span),
				tree: typeof p.usertree === 'string' && p.usertree.trim() ? p.usertree : null
			};
		});
}

/** True when every partition carries its own tree (HyPhy needs one per partition). */
export function hasPerPartitionTrees(fileMetrics) {
	const count = partitionCount(fileMetrics);
	if (count < 2) return false;
	const parts = partitionList(fileMetrics);
	return parts.length >= count && parts.slice(0, count).every((p) => p.tree);
}

/** NEXUS text that HyPhy can read partitions from. */
export function isNexusText(text) {
	return typeof text === 'string' && /^\s*#nexus/i.test(text);
}

/**
 * Decide how a run on a partitioned file is submitted.
 *
 * @param {object} args
 * @param {object} args.fileMetrics datareader output for the selected file
 * @param {string} args.method analysis method
 * @param {string} args.executionMode 'backend' | 'wasm'
 * @param {string} args.treeSource the Tree Source choice
 * @param {boolean} [args.hasCustomTree] a single tree overrides the file's (interactive branch tagging)
 * @returns {null | {useFileTrees: boolean, reason: string}} null when the run is not partitioned
 *   (single partition, or a method that takes only one); otherwise whether the file's trees go
 *   through (no --tree), with a sentence for the UI saying what will happen.
 */
export function planPartitionedRun({
	fileMetrics,
	method,
	executionMode,
	treeSource,
	hasCustomTree = false
}) {
	if (!isPartitioned(fileMetrics)) return null;
	if (!PARTITION_AWARE_METHODS.has(String(method).toLowerCase())) return null;

	const count = partitionCount(fileMetrics);
	if (treeSource !== PARTITION_TREE_SOURCE || !hasPerPartitionTrees(fileMetrics)) {
		return {
			useFileTrees: false,
			reason: `${count} partitions are analysed with one tree shared by all of them.`
		};
	}
	if (hasCustomTree) {
		return {
			useFileTrees: false,
			reason: `${count} partitions are analysed with the tree you tagged, shared by all of them.`
		};
	}
	if (executionMode === 'backend') {
		return {
			useFileTrees: false,
			reason:
				`${count} partitions are analysed on the server with one shared tree: its job scripts always pass a ` +
				`single tree file, so the per-partition trees in the file are only used in the browser.`
		};
	}
	return {
		useFileTrees: true,
		reason: `${count} partitions are analysed, each with its own tree from the file.`
	};
}
