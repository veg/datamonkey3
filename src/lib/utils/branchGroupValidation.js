/**
 * Branch-group validation for methods that compare multiple branch groups.
 *
 * Contrast-FEL compares two or more groups. Submitting with fewer than two groups
 * makes HyPhy core-dump downstream (it subtracts an empty 0x0 matrix from the rate
 * matrix). We gate submission in the UI so the user gets immediate, understandable
 * feedback instead of a job that fails minutes later. See issue #144.
 */

/**
 * Count distinct, non-empty branch-group names.
 * @param {unknown} selectionSets - array of group names emitted by the branch selector
 * @returns {number}
 */
export function countBranchGroups(selectionSets) {
	if (!Array.isArray(selectionSets)) return 0;
	return new Set(
		selectionSets.filter((s) => typeof s === 'string' && s.trim().length > 0).map((s) => s.trim())
	).size;
}

/**
 * Whether a Contrast-FEL configuration has enough branch groups to submit.
 *
 * Two input modes:
 *  - Interactive (default): at least two distinct groups tagged on the tree.
 *  - Custom: the first two branch-set text fields must both be non-empty.
 *
 * @param {object} opts - the contrast-fel method options
 * @param {string} [opts.branchesToTest] - 'Interactive' | 'Custom'
 * @param {number} [opts.selectionSetCount] - distinct groups tagged in Interactive mode
 * @param {string} [opts.branchSet1]
 * @param {string} [opts.branchSet2]
 * @returns {boolean}
 */
export function contrastFelHasEnoughGroups(opts = {}) {
	if (opts.branchesToTest === 'Custom') {
		return (opts.branchSet1 || '').trim().length > 0 && (opts.branchSet2 || '').trim().length > 0;
	}
	// Interactive (default)
	return (opts.selectionSetCount || 0) >= 2;
}

/**
 * The branch-set names a Contrast-FEL config will send, in group order.
 * Mirrors BackendAnalysisRunner.collectBranchSets: branchSet1, branchSet2, branchSet3, ...
 * @param {object} opts - the contrast-fel method options
 * @returns {string[]}
 */
export function contrastFelSelectedSets(opts = {}) {
	return Object.keys(opts || {})
		.map((key) => ({ key, match: /^branch-?set(\d+)$/i.exec(key) }))
		.filter(({ key, match }) => match && typeof opts[key] === 'string' && opts[key].trim())
		.sort((a, b) => Number(a.match[1]) - Number(b.match[1]))
		.map(({ key }) => opts[key].trim());
}

/**
 * The set names tagged on at least one branch of a Newick string (`name{Set1}:0.1`).
 * A branch may carry several comma-separated tags (`{Set1,Set2}`).
 * @param {string} newick
 * @returns {Set<string>}
 */
export function taggedBranchSets(newick) {
	const tags = new Set();
	if (typeof newick !== 'string') return tags;
	for (const match of newick.matchAll(/\{([^{}]*)\}/g)) {
		match[1]
			.split(',')
			.map((t) => t.trim())
			.filter(Boolean)
			.forEach((t) => tags.add(t));
	}
	return tags;
}

/**
 * The selected branch sets that no branch of the tree is tagged with.
 *
 * HyPhy stops with an error when a requested branch set is empty, so a job submitted in this state
 * fails only after it has been queued. Set names are compared exactly, as HyPhy does.
 *
 * @param {string} newick - the tree that will be submitted
 * @param {string[]} setNames - the branch sets that will be requested
 * @returns {string[]} the names with no tagged branch, in the order given
 */
export function untaggedBranchSets(newick, setNames) {
	if (!Array.isArray(setNames)) return [];
	const tagged = taggedBranchSets(newick);
	const seen = new Set();
	return setNames
		.filter((s) => typeof s === 'string' && s.trim().length > 0)
		.map((s) => s.trim())
		.filter((s) => !tagged.has(s) && !seen.has(s) && seen.add(s));
}

/**
 * The Contrast-FEL branch sets that would be requested but have no tagged branch on the tree that
 * will be submitted: the tagged interactive tree in Interactive mode, the selected tree otherwise.
 *
 * @param {object} opts - the contrast-fel method options
 * @param {string} selectedTree - the tree chosen in the tree-source selector
 * @returns {string[]}
 */
export function contrastFelUntaggedSets(opts = {}, selectedTree = '') {
	const tree =
		opts.branchesToTest === 'Custom' ? selectedTree : opts.interactiveTree || selectedTree;
	return untaggedBranchSets(tree, contrastFelSelectedSets(opts));
}
