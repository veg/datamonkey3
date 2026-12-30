import { describe, it, expect } from 'vitest';
import {
	CONTRAST_FEL_BUILT_IN_SETS,
	contrastFelSelectedSets,
	contrastFelUntaggedSets,
	taggedBranchSets,
	untaggedBranchSets
} from '../lib/utils/branchGroupValidation.js';
import { sanitizeName, sanitizeSequenceNames } from '../lib/utils/fastaValidation.js';
import { METHOD_ADVANCED_OPTIONS } from '../lib/config/methodAdvancedOptions.js';

// Three guards for jobs that used to fail inside HyPhy after being queued.

describe('branch sets must be tagged on the submitted tree', () => {
	const onlySet2 = '((a{Set2}:0.1,b:0.2):0.1,c{Set2}:0.3);';
	const both = '((a{Set1}:0.1,b:0.2){Set2}:0.1,c:0.3);';

	it('reads the tags present in a Newick string', () => {
		expect([...taggedBranchSets(both)].sort()).toEqual(['Set1', 'Set2']);
		// The text between the braces is one label, as HyPhy reads it.
		expect([...taggedBranchSets('(a{Set1,Set3}:1,b:1);')]).toEqual(['Set1,Set3']);
		expect(taggedBranchSets('(a:1,b:1);').size).toBe(0);
		expect(taggedBranchSets(undefined).size).toBe(0);
	});

	it('reports a selected set that no branch carries', () => {
		expect(untaggedBranchSets(onlySet2, ['Set1', 'Set2'])).toEqual(['Set1']);
		expect(untaggedBranchSets(both, ['Set1', 'Set2'])).toEqual([]);
		expect(untaggedBranchSets('(a:1,b:1);', ['Set1', 'Set2'])).toEqual(['Set1', 'Set2']);
	});

	it('compares names exactly and ignores blanks and repeats', () => {
		expect(untaggedBranchSets(both, ['set1', ' Set2 ', '', 'set1'])).toEqual(['set1']);
		expect(untaggedBranchSets(both, undefined)).toEqual([]);
	});

	it('collects the sets a Contrast-FEL config requests, in order', () => {
		expect(
			contrastFelSelectedSets({ branchSet2: 'B', branchSet1: 'A', branchSet3: '', other: 'x' })
		).toEqual(['A', 'B']);
	});

	it('checks the tagged tree in Interactive mode', () => {
		const opts = {
			branchesToTest: 'Interactive',
			branchSet1: 'Set1',
			branchSet2: 'Set2',
			interactiveTree: onlySet2
		};
		expect(contrastFelUntaggedSets(opts, both)).toEqual(['Set1']);
		expect(contrastFelUntaggedSets({ ...opts, interactiveTree: both }, '')).toEqual([]);
	});

	it("does not ask for tags on HyPhy's built-in sets", () => {
		expect(CONTRAST_FEL_BUILT_IN_SETS).toEqual([
			'Internal branches',
			'Terminal branches',
			'Random set of branches',
			'Unlabeled branches'
		]);
		const untaggedTree = '((a:0.1,b:0.2):0.1,c:0.3);';
		expect(
			contrastFelUntaggedSets(
				{
					branchesToTest: 'Custom',
					branchSet1: 'Internal branches',
					branchSet2: 'Terminal branches'
				},
				untaggedTree
			)
		).toEqual([]);
		expect(
			contrastFelUntaggedSets(
				{ branchesToTest: 'Custom', branchSet1: 'Set2', branchSet2: 'Unlabeled branches' },
				onlySet2
			)
		).toEqual([]);
		// A near miss is still a tag name, and still has to be on the tree.
		expect(
			contrastFelUntaggedSets(
				{ branchesToTest: 'Custom', branchSet1: 'Internal', branchSet2: 'Terminal branches' },
				untaggedTree
			)
		).toEqual(['Internal']);
	});

	it('checks the selected tree in Custom mode', () => {
		const opts = {
			branchesToTest: 'Custom',
			branchSet1: 'Set1',
			branchSet2: 'Set2',
			interactiveTree: both
		};
		expect(contrastFelUntaggedSets(opts, onlySet2)).toEqual(['Set1']);
		expect(contrastFelUntaggedSets(opts, both)).toEqual([]);
	});
});

describe('URL-encoded sequence names', () => {
	it('treats percent escapes like the characters they stand for', () => {
		expect(sanitizeName('hCoV-19%7CEPI_1%7C2020-01-01')).toBe('hCoV-19_EPI_1_2020-01-01');
		expect(sanitizeName('A%3AB')).toBe(sanitizeName('A:B'));
		expect(sanitizeName('A%7cB')).toBe('A_B');
	});

	it('leaves no percent sign behind', () => {
		expect(sanitizeName('50%_identity')).toBe('50_identity');
		expect(sanitizeName('a%zz')).toBe('a_zz');
	});

	it('renames the alignment and the tree together', () => {
		const fasta = '>s%7C1\nATG\n>s%7C2\nATG\n>plain\nATG\n';
		const tree = '((s%7C1:0.1,s%7C2:0.2):0.1,plain:0.3);';
		const { sanitizedFasta, sanitizedTree } = sanitizeSequenceNames(fasta, tree);
		expect(sanitizedFasta).toContain('>s_1');
		expect(sanitizedFasta).toContain('>s_2');
		expect(sanitizedFasta).not.toContain('%');
		expect(sanitizedTree).toBe('((s_1:0.1,s_2:0.2):0.1,plain:0.3);');
	});
});

describe('names that collide after sanitising', () => {
	it('refuses an encoded and a literal spelling of the same name', () => {
		expect(() => sanitizeSequenceNames('>A%7CB\nATG\n>A|B\nATG\n', '')).toThrow(
			/"A%7CB" and "A\|B" both become "A_B"/
		);
	});

	it('refuses two different escapes that collapse to the same name', () => {
		expect(() => sanitizeSequenceNames('>x%AB1\nATG\n>x%CD1\nATG\n', '')).toThrow(/"x_1"/);
	});

	it('refuses a renamed header that lands on an untouched one', () => {
		expect(() => sanitizeSequenceNames('>A_B\nATG\n>A|B\nATG\n', '')).toThrow(/"A_B"/);
	});

	it('leaves distinct names alone', () => {
		expect(() => sanitizeSequenceNames('>A|B\nATG\n>A|C\nATG\n>D\nATG\n', '')).not.toThrow();
	});
});

describe('multiple-hits options', () => {
	const VALID = ['None', 'Double', 'Double+Triple'];

	it('offers only values HyPhy accepts, for every method', () => {
		for (const [method, options] of Object.entries(METHOD_ADVANCED_OPTIONS)) {
			for (const key of ['multipleHits', 'multiple_hits']) {
				if (options[key]?.options) {
					expect(options[key].options, `${method}.${key}`).toEqual(VALID);
				}
			}
		}
		expect(METHOD_ADVANCED_OPTIONS.meme.multiple_hits.options).toEqual(VALID);
	});

	it('offers only site-multihit values HyPhy accepts', () => {
		for (const [method, options] of Object.entries(METHOD_ADVANCED_OPTIONS)) {
			for (const key of ['siteMultihit', 'site_multihit']) {
				if (options[key]?.options) {
					expect(options[key].options, `${method}.${key}`).toEqual(['Estimate', 'Global']);
				}
			}
		}
		expect(METHOD_ADVANCED_OPTIONS.meme.site_multihit.options).toEqual(['Estimate', 'Global']);
	});
});
