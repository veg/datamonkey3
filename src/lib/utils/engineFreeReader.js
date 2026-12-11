/**
 * A JavaScript stand-in for the parts of datareader.bf that the rest of the app and the backend
 * submission depend on, used only when the in-browser HyPhy engine could not be loaded.
 *
 * It produces the same record shape the datareader writes (FILE_INFO, FILE_PARTITION_INFO,
 * canonicalFasta), so every consumer downstream reads it unchanged. What it does not do:
 *
 *  - It reads FASTA and NEXUS only. PHYLIP, MEGA and CLUSTAL need HyPhy's own reader, and a
 *    clear error says so rather than guessing at them.
 *  - Its starting tree is a neighbor-joining tree on Jukes-Cantor distances, where datareader
 *    uses TN93 distances. The topology can differ on close calls; the backend refits branch
 *    lengths under the chosen model in any case.
 *
 * The result is marked `engineFree: true` so the Data tab can say how the file was read.
 */

import {
	parseAlignment,
	isJSParseableFormat,
	validateCodonAlignment,
	sanitizeName,
	toFastaFormat
} from './fastaValidation.js';

const NUCLEOTIDES = /^[ACGTURYKMSWBDHVN\-.?~]+$/i;

/** Message for formats that only HyPhy's reader understands. */
export const ENGINE_FREE_FORMAT_MESSAGE =
	'The in-browser analysis engine is unavailable, and without it only FASTA and NEXUS alignments ' +
	'can be read. Convert this file to FASTA or NEXUS, or reload the page once the engine can load.';

function isUnambiguous(ch) {
	return 'ACGT'.includes(ch);
}

/** Jukes-Cantor distance over the columns where both sequences have an unambiguous base. */
function jcDistance(a, b) {
	let compared = 0;
	let diff = 0;
	for (let i = 0; i < a.length; i++) {
		const x = a[i];
		const y = b[i];
		if (!isUnambiguous(x) || !isUnambiguous(y)) continue;
		compared++;
		if (x !== y) diff++;
	}
	if (compared === 0) return 1;
	const p = diff / compared;
	if (p >= 0.75) return 3; // saturated: cap rather than return Infinity
	return -0.75 * Math.log(1 - (4 * p) / 3);
}

const fmt = (x) => Math.max(0, x).toFixed(6).replace(/0+$/, '').replace(/\.$/, '.0');

/**
 * Neighbor-joining (Saitou & Nei). `names` and the square matrix `d` are not modified.
 * Returns an unrooted Newick string with three subtrees at the root.
 */
export function neighborJoining(names, d) {
	let nodes = names.map((n) => ({ label: n }));
	let m = d.map((row) => row.slice());

	while (nodes.length > 3) {
		const n = nodes.length;
		const r = m.map((row) => row.reduce((s, v) => s + v, 0));
		let best = Infinity;
		let bi = 0;
		let bj = 1;
		for (let i = 0; i < n; i++) {
			for (let j = i + 1; j < n; j++) {
				const q = (n - 2) * m[i][j] - r[i] - r[j];
				if (q < best) {
					best = q;
					bi = i;
					bj = j;
				}
			}
		}
		const li = m[bi][bj] / 2 + (r[bi] - r[bj]) / (2 * (n - 2));
		const lj = m[bi][bj] - li;
		const joined = { label: `(${nodes[bi].label}:${fmt(li)},${nodes[bj].label}:${fmt(lj)})` };

		const keep = [];
		for (let k = 0; k < n; k++) if (k !== bi && k !== bj) keep.push(k);
		const nextM = [];
		const row = keep.map((k) => (m[bi][k] + m[bj][k] - m[bi][bj]) / 2);
		for (const a of keep) nextM.push(keep.map((b) => m[a][b]).concat([0]));
		for (let t = 0; t < keep.length; t++) nextM[t][keep.length] = row[t];
		nextM.push(row.concat([0]));
		nodes = keep.map((k) => nodes[k]).concat([joined]);
		m = nextM;
	}

	const [a, b, c] = nodes;
	const la = (m[0][1] + m[0][2] - m[1][2]) / 2;
	const lb = m[0][1] - la;
	const lc = m[0][2] - la;
	return `(${a.label}:${fmt(la)},${b.label}:${fmt(lb)},${c.label}:${fmt(lc)});`;
}

/**
 * Split a FASTA file's appended Newick line (datareader's "usertree") from the alignment, so it
 * is not read as sequence data.
 */
function splitAppendedTree(content) {
	let tree;
	const kept = content.split(/\r?\n/).filter((line) => {
		const t = line.trim();
		if (t.startsWith('(') && t.endsWith(';')) {
			tree ??= t;
			return false;
		}
		return true;
	});
	return { alignment: kept.join('\n'), tree };
}

function parseNewick(text) {
	let i = 0;
	const label = () => {
		const m = /^[^(),:;]*/.exec(text.slice(i))[0];
		i += m.length;
		return m.trim();
	};
	const length = () => {
		if (text[i] !== ':') return null;
		i++;
		const m = /^[^(),;]*/.exec(text.slice(i))[0];
		i += m.length;
		return m.trim();
	};
	const node = () => {
		const kids = [];
		if (text[i] === '(') {
			i++;
			kids.push(node());
			while (text[i] === ',') {
				i++;
				kids.push(node());
			}
			if (text[i] !== ')') throw new Error('Malformed Newick tree');
			i++;
		}
		return { name: label(), len: length(), kids };
	};
	const root = node();
	return root;
}

/** Drop the named leaves, collapsing the single-child nodes this leaves and adding their lengths. */
function pruneLeaves(node, drop) {
	if (node.kids.length === 0) return drop.has(node.name) ? null : node;
	node.kids = node.kids.map((k) => pruneLeaves(k, drop)).filter(Boolean);
	if (node.kids.length === 0) return null;
	if (node.kids.length === 1) {
		const only = node.kids[0];
		if (node.len !== null && only.len !== null) {
			only.len = String(parseFloat(node.len) + parseFloat(only.len));
		} else if (node.len !== null) {
			only.len = node.len;
		}
		return only;
	}
	return node;
}

function writeNewick(node) {
	const body = node.kids.length ? `(${node.kids.map(writeNewick).join(',')})` : '';
	return `${body}${node.name}${node.len !== null ? `:${node.len}` : ''}`;
}

/** Remove duplicate-sequence leaves from a user tree so its leaves match the unique alignment. */
function pruneUserTree(newick, droppedNames) {
	if (!newick || droppedNames.size === 0) return newick;
	try {
		const pruned = pruneLeaves(parseNewick(newick.replace(/;\s*$/, '')), droppedNames);
		return pruned ? `${writeNewick(pruned)};` : undefined;
	} catch {
		// A tree that does not parse is left as it came; the backend will say what is wrong with it.
		return newick;
	}
}

/** The first tree in a NEXUS TREES block, as a bare Newick string, or undefined. */
function nexusUserTree(content) {
	const block = content.match(/begin\s+trees\s*;([\s\S]*?)end\s*;/i);
	if (!block) return undefined;
	const tree = block[1].match(/\btree\s+[^=]+=\s*(?:\[[^\]]*\]\s*)?([^;]+;)/i);
	return tree ? tree[1].trim() : undefined;
}

/**
 * Read an alignment without HyPhy.
 *
 * @param {string} content raw file text
 * @returns {Record<string, any>} a datareader-shaped record
 * @throws {Error} with the same wording the datareader path uses where one exists, so the upload
 *   error classifier treats both alike
 */
export function readAlignmentWithoutEngine(content) {
	if (!isJSParseableFormat(content)) {
		throw new Error(ENGINE_FREE_FORMAT_MESSAGE);
	}

	const nexus = isNexusLike(content);
	const split = nexus
		? { alignment: content, tree: nexusUserTree(content) }
		: splitAppendedTree(content);
	content = split.alignment;

	const codonCheck = validateCodonAlignment(content, 0);
	if (!codonCheck.valid) {
		throw new Error(codonCheck.errors.join('\n'));
	}

	const { sequences } = parseAlignment(content);
	if (sequences.length < 3) {
		throw new Error('Expected at least 3 unique sequences for an analysis');
	}

	const length = sequences[0].sequence.length;
	if (sequences.some((s) => s.sequence.length !== length)) {
		throw new Error('The sequences are not all the same length, so this is not a valid alignment.');
	}
	if (!sequences.every((s) => NUCLEOTIDES.test(s.sequence))) {
		throw new Error(
			'This does not look like a nucleotide alignment. Without the in-browser engine only ' +
				'codon (nucleotide) alignments can be checked.'
		);
	}

	const named = sequences.map((s) => ({ header: sanitizeName(s.header), sequence: s.sequence }));
	const seen = new Set();
	for (const s of named) {
		if (!s.header) throw new Error('A sequence has an empty name.');
		if (seen.has(s.header)) throw new Error(`Duplicate sequence name: ${s.header}`);
		seen.add(s.header);
	}

	// datareader keeps the first of any run of identical sequences and records the others; the
	// canonical FASTA it writes (and so everything submitted downstream) holds the unique ones.
	const firstByContent = new Map();
	const duplicateNames = {};
	const droppedHeaders = [];
	const unique = [];
	for (const s of named) {
		const key = s.sequence.toUpperCase().replace(/U/g, 'T');
		if (firstByContent.has(key)) {
			duplicateNames[Object.keys(duplicateNames).length] =
				`${s.header} = ${firstByContent.get(key)}`;
			droppedHeaders.push(s.header);
		} else {
			firstByContent.set(key, s.header);
			unique.push(s);
		}
	}
	if (unique.length < 3) {
		throw new Error('Expected at least 3 unique sequences for an analysis');
	}
	named.length = 0;
	named.push(...unique);

	const upper = named.map((s) => s.sequence.toUpperCase().replace(/U/g, 'T'));
	const n = named.length;
	const d = Array.from({ length: n }, () => new Array(n).fill(0));
	for (let i = 0; i < n; i++) {
		for (let j = i + 1; j < n; j++) {
			d[i][j] = d[j][i] = jcDistance(upper[i], upper[j]);
		}
	}

	// Leaf names in the tree go through the same renaming as the alignment, then the duplicates the
	// reader removed are pruned, so tree and alignment describe the same taxa.
	const dropped = new Set(droppedHeaders);
	const usertree = split.tree
		? pruneUserTree(
				split.tree.replace(/[^(),:;\s][^(),:;]*(?=[,):])/g, (m) =>
					/^[\d.eE+-]+$/.test(m) ? m : sanitizeName(m)
				),
				dropped
			)
		: undefined;

	return {
		FILE_INFO: {
			sequences: n,
			duplicate_sequences: Object.keys(duplicateNames).length,
			duplicate_names: duplicateNames,
			type: 'codon',
			sites: length / 3,
			rawsites: length,
			gencodeid: 0,
			partitions: 1,
			// Seconds since the epoch, as a string: dataReaderResults parses it the way datareader writes it.
			timestamp: String(Math.floor(Date.now() / 1000)),
			nj: neighborJoining(
				named.map((s) => s.header),
				d
			)
		},
		FILE_PARTITION_INFO: usertree ? { 0: { usertree } } : {},
		canonicalFasta: toFastaFormat(named),
		engineFree: true,
		// Without HyPhy the partitions are not read: the file is treated as one alignment and its
		// first tree. Recorded so the Data tab can say so instead of leaving it unmentioned.
		...(nexus && nexusCharsetCount(content) > 1
			? { ignoredPartitions: nexusCharsetCount(content) }
			: {})
	};
}

/** Number of CHARSET statements in a NEXUS file (how many partitions HyPhy would read from it). */
function nexusCharsetCount(content) {
	return (content.match(/^\s*charset\s+/gim) || []).length;
}

function isNexusLike(content) {
	return /^\s*#nexus/i.test(content);
}
