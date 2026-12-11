/**
 * Recombination-screened NEXUS export for GARD results.
 *
 * DM2 let users download the alignment partitioned at GARD's breakpoints
 * ("screened_data.nex") so it could be fed back into FEL, MEME, BUSTED and
 * similar methods with one tree per non-recombinant fragment. The file was
 * written by HyPhy (alignment.ExportPartitionedNEXUS in GARD.bf). DM3 rebuilds
 * the same layout from the stored alignment and the fragment ranges and trees
 * in the GARD result JSON (breakpointData), so it also works for runs executed
 * in the browser and for results reopened after the backend job is gone.
 */

import { parseAlignment } from './fastaValidation.js';

const BARE_NAME = /^[A-Za-z0-9_.-]+$/;

/** A taxon name as written in the alignment, without the NEXUS quoting around it. */
function plainName(header) {
	const quoted = header.match(/^'(.*)'$/s);
	return quoted ? quoted[1].replace(/''/g, "'") : header;
}

/** Quote a taxon name for NEXUS only when it needs it. */
function nexusName(name) {
	return BARE_NAME.test(name) ? name : `'${name.replace(/'/g, "''")}'`;
}

/** Protein if any residue falls outside the IUPAC nucleotide codes. */
function detectDataType(sequences) {
	const nucleotide = /^[ACGTUNRYKMSWBDHVacgtunrykmswbdhv\-?.]*$/;
	return sequences.every((s) => nucleotide.test(s.sequence)) ? 'DNA' : 'PROTEIN';
}

/**
 * Last-site-left-of-breakpoint indices (0-based) of the best model, from the
 * `improvements` entry with that many breakpoints, or null.
 */
function bestModelCuts(result, breakpointCount) {
	if (breakpointCount < 1) return null;
	const bps = result?.improvements?.[String(breakpointCount - 1)]?.breakpoints;
	if (!Array.isArray(bps) || bps.length !== breakpointCount) return null;
	const cuts = bps.map((b) => Number(Array.isArray(b) ? b[0] : b));
	return cuts.every(Number.isInteger) ? cuts : null;
}

/**
 * The fragments of a GARD result, in alignment order.
 *
 * HyPhy before 2.5.102 wrote breakpointData ranges one site short of the
 * partitions it fit (its own NEXUS says span_1 = 1-149 where bps says
 * [1,148]; fixed in HyPhy PR #2010). The breakpoint list in `improvements` is
 * right in every release, so the ranges are rebuilt from it when present.
 *
 * @param {object} result GARD JSON as written by GARD.bf
 * @returns {{start: number, end: number, tree: string|null}[]}
 */
export function gardFragments(result) {
	const bd = result?.breakpointData;
	if (!bd || typeof bd !== 'object') return [];

	const trees = result.trees || {};
	const treeFor = (key) => trees[key]?.newickString ?? null;

	const fragments = Object.keys(bd)
		.sort((a, b) => Number(a) - Number(b))
		.map((key) => {
			const entry = bd[key];
			const range = Array.isArray(entry?.bps?.[0]) ? entry.bps[0] : entry?.bps;
			return {
				start: Number(range?.[0]),
				end: Number(range?.[1]),
				tree: (typeof entry?.tree === 'string' && entry.tree) || treeFor(key)
			};
		});

	const cuts = bestModelCuts(result, fragments.length - 1);
	if (cuts) {
		const lastSite =
			Number(result?.input?.['number of sites']) || fragments[fragments.length - 1].end;
		fragments.forEach((f, i) => {
			f.start = i === 0 ? 1 : cuts[i - 1] + 2;
			f.end = i < cuts.length ? cuts[i] + 1 : lastSite;
		});
	}
	return fragments;
}

/** Number of breakpoints in a GARD result (0 when it found none or is not a GARD result). */
export function gardBreakpointCount(result) {
	return Math.max(0, gardFragments(result).length - 1);
}

/**
 * Check that a GARD result and an alignment describe the same data.
 * Returns an error message, or null when they agree.
 */
export function checkGardAlignment(result, sequences) {
	const fragments = gardFragments(result);
	if (!fragments.length) return 'The GARD result has no breakpointData.';
	if (fragments.some((f) => !Number.isInteger(f.start) || !Number.isInteger(f.end))) {
		return 'The GARD result has unreadable fragment coordinates.';
	}

	const nSeq = Number(result?.input?.['number of sequences']);
	if (Number.isFinite(nSeq) && nSeq !== sequences.length) {
		return `The alignment has ${sequences.length} sequences but the GARD run used ${nSeq}.`;
	}

	const nSites = sequences[0].sequence.length;
	const lastEnd = fragments[fragments.length - 1].end;
	const jsonSites = Number(result?.input?.['number of sites']);
	if ((Number.isFinite(jsonSites) && jsonSites !== nSites) || lastEnd > nSites) {
		return `The alignment has ${nSites} sites but the GARD run used ${
			Number.isFinite(jsonSites) ? jsonSites : lastEnd
		}.`;
	}
	return null;
}

/**
 * Build the screened NEXUS: alignment, one charset per fragment, one tree per
 * fragment.
 *
 * @param {string} alignmentText FASTA or NEXUS alignment GARD was run on
 * @param {object} result GARD JSON as written by GARD.bf
 * @returns {string}
 * @throws {Error} when the result does not match the alignment
 */
export function buildScreenedNexus(alignmentText, result) {
	const { sequences } = parseAlignment(alignmentText.trim());
	if (!sequences.length) throw new Error('The alignment has no sequences.');

	const problem = checkGardAlignment(result, sequences);
	if (problem) throw new Error(problem);

	const nSites = sequences[0].sequence.length;
	const fragments = gardFragments(result);
	const names = sequences.map((s) => nexusName(plainName(s.header)));
	const width = Math.max(...names.map((n) => n.length));

	const lines = [];
	lines.push('#NEXUS', '');
	lines.push('BEGIN TAXA;');
	lines.push(`\tDIMENSIONS NTAX = ${sequences.length};`);
	lines.push('\tTAXLABELS');
	lines.push(`\t\t${names.join(' ')} ;`);
	lines.push('END;', '');
	lines.push('BEGIN CHARACTERS;');
	lines.push(`\tDIMENSIONS NCHAR = ${nSites};`);
	lines.push('\tFORMAT');
	lines.push(`\t\tDATATYPE = ${detectDataType(sequences)}`);
	lines.push('\t\tGAP=-');
	lines.push('\t\tMISSING=?');
	lines.push('\t;', '');
	lines.push('MATRIX');
	sequences.forEach((s, i) => lines.push(`\t${names[i].padEnd(width)} ${s.sequence}`));
	lines.push(';', 'END;', '');
	lines.push('BEGIN ASSUMPTIONS;');
	fragments.forEach((f, i) => lines.push(`\tCHARSET span_${i + 1} = ${f.start}-${f.end};`));
	lines.push('END;');

	const trees = fragments.map((f, i) => (f.tree ? [i, f.tree] : null)).filter(Boolean);
	if (trees.length) {
		lines.push('BEGIN TREES;');
		for (const [i, tree] of trees) {
			lines.push(`\tTREE tree_${i + 1} = ${tree.trim().replace(/;$/, '')};`);
		}
		lines.push('END;');
	}
	return lines.join('\n') + '\n';
}

/** Default download name: the alignment's name without its extension, plus .gard.screened.nex. */
export function screenedNexusFilename(alignmentName) {
	const base = (alignmentName || 'alignment').replace(/\.[^./\\]+$/, '');
	return `${base}.gard.screened.nex`;
}
