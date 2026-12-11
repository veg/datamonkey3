/**
 * The engine-free reader stands in for datareader.bf when the HyPhy WASM engine cannot load. These
 * tests compare it with a results.json that HyPhy itself wrote for the same alignment
 * (src/test-data/datareader/, produced by running src/data/datareader.bf under HyPhy 2.5.101).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import {
	readAlignmentWithoutEngine,
	neighborJoining,
	ENGINE_FREE_FORMAT_MESSAGE
} from '../lib/utils/engineFreeReader.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const cd2 = read('../../static/test-data/CD2-slim.fna');
const hyphy = JSON.parse(read('../test-data/datareader/CD2-slim.results.json'));
// datareader.bf writes the file's own appended tree straight after the last sequence on the same
// line of user.fasta. That is HyPhy's output as it stands; strip it to compare the alignment alone.
const hyphyFasta = read('../test-data/datareader/CD2-slim.user.fasta').replace(/\(.*;\s*$/, '');

/** Set of splits (as sorted leaf lists on the side without the first leaf) of a Newick tree. */
function splits(newick) {
	const tokens = newick.replace(/;$/, '').match(/\(|\)|,|[^(),:]+(?::[-\d.e]+)?|:[-\d.e]+/g);
	const stack = [[]];
	const all = [];
	for (const t of tokens) {
		if (t === '(') stack.push([]);
		else if (t === ',') continue;
		else if (t === ')') {
			const kids = stack.pop();
			const leaves = kids.flat();
			all.push(leaves);
			stack[stack.length - 1].push(leaves);
		} else if (!t.startsWith(':')) {
			const name = t.replace(/:.*/, '').toUpperCase();
			// Internal-node labels (Node3) follow a ')' and carry no leaf.
			if (/^NODE\d+$/.test(name)) continue;
			stack[stack.length - 1].push([name]);
		}
	}
	const universe = new Set(all.at(-1));
	const first = [...universe].sort()[0];
	return new Set(
		all
			.filter((l) => l.length > 1 && l.length < universe.size - 1)
			.map((l) => (l.includes(first) ? [...universe].filter((x) => !l.includes(x)) : l))
			.map((l) => l.sort().join('|'))
	);
}

describe('readAlignmentWithoutEngine against HyPhy datareader output', () => {
	const mine = readAlignmentWithoutEngine(cd2);

	it('agrees with datareader on counts, genetic code and duplicates', () => {
		const h = hyphy.FILE_INFO;
		const m = mine.FILE_INFO;
		expect(m.sequences).toBe(h.sequences);
		expect(m.rawsites).toBe(h.rawsites);
		expect(m.gencodeid).toBe(h.gencodeid);
		expect(m.partitions).toBe(h.partitions);
		expect(m.type).toBe(h.type);
		expect(m.duplicate_sequences).toBe(h.duplicate_sequences);
		expect(Object.values(m.duplicate_names).map((v) => v.toUpperCase())).toEqual(
			Object.values(h.duplicate_names).map((v) => v.toUpperCase())
		);
	});

	it('writes the same canonical FASTA content as datareader', () => {
		const norm = (f) =>
			f
				.trim()
				.split('>')
				.filter(Boolean)
				.map((r) => {
					const [h, ...rest] = r.split('\n');
					return [h.trim().toUpperCase(), rest.join('').replace(/\s/g, '').toUpperCase()];
				})
				.sort();
		expect(norm(mine.canonicalFasta)).toEqual(norm(hyphyFasta));
	});

	// datareader builds its tree from TN93 distances and this reader from Jukes-Cantor distances, so
	// close calls can resolve differently. On this 51-site alignment the two disagree only on where
	// Cat attaches. The clades both agree on must be there, and the trees may differ by one split
	// each way at most.
	it('infers a starting tree close to the one datareader finds', () => {
		const a = splits(mine.FILE_INFO.nj);
		const b = splits(hyphy.FILE_INFO.nj);
		for (const clade of ['CAT|COW|HORSE|MOUSE|PIG|RAT', 'COW|HORSE', 'MOUSE|RAT']) {
			expect(a.has(clade)).toBe(true);
			expect(b.has(clade)).toBe(true);
		}
		expect([...b].filter((x) => !a.has(x)).length).toBeLessThanOrEqual(1);
		expect([...a].filter((x) => !b.has(x)).length).toBeLessThanOrEqual(1);
		expect(mine.FILE_INFO.nj).toMatch(/^\(.*\);$/);
	});

	it('keeps the Newick line appended to the FASTA as the user tree, as datareader does', () => {
		// HyPhy rewrites the tree (upper-cased names, no lengths, internal node labels), so compare
		// the leaf names it contains rather than the text.
		const leaves = (nwk) =>
			nwk
				.replace(/\)[^,():;]*/g, ')')
				.match(/[A-Za-z][A-Za-z0-9_]*/g)
				.map((x) => x.toUpperCase())
				.sort();
		expect(leaves(mine.FILE_PARTITION_INFO['0'].usertree)).toEqual(
			leaves(hyphy.FILE_PARTITION_INFO['0'].usertree)
		);
	});

	it('is marked as engine-free and carries a parseable timestamp', () => {
		expect(mine.engineFree).toBe(true);
		expect(Number.isFinite(parseInt(mine.FILE_INFO.timestamp.trim()))).toBe(true);
	});
});

describe('readAlignmentWithoutEngine rejections', () => {
	it('rejects formats only HyPhy can read, with a message naming the cause', () => {
		expect(() => readAlignmentWithoutEngine(' 3 6\nA ACGTAC\nB ACGTAA\nC ACGAAA\n')).toThrow(
			ENGINE_FREE_FORMAT_MESSAGE
		);
	});

	it('reports a length that is not a multiple of three the way the codon check does', () => {
		expect(() => readAlignmentWithoutEngine('>a\nACGT\n>b\nACGA\n>c\nACGG\n')).toThrow(
			/divisible by 3/
		);
	});

	it('reports in-frame stop codons', () => {
		expect(() =>
			readAlignmentWithoutEngine('>a\nATGTAAGCC\n>b\nATGGCCGCC\n>c\nATGGCAGCC\n')
		).toThrow(/stop codon/i);
	});

	it('needs three unique sequences', () => {
		expect(() => readAlignmentWithoutEngine('>a\nATGGCC\n>b\nATGGCC\n>c\nATGGCT\n')).toThrow(
			/at least 3 unique sequences/
		);
	});

	it('rejects protein input', () => {
		expect(() =>
			readAlignmentWithoutEngine('>a\nMKLVFFPQW\n>b\nMKLVFFPQE\n>c\nMKLVFYPQW\n')
		).toThrow(/nucleotide/);
	});
});

describe('neighborJoining', () => {
	it('recovers an additive four-leaf tree', () => {
		const names = ['A', 'B', 'C', 'D'];
		// ((A:1,B:2):3,C:4,D:5) as path lengths.
		const d = [
			[0, 3, 8, 9],
			[3, 0, 9, 10],
			[8, 9, 0, 9],
			[9, 10, 9, 0]
		];
		const nj = neighborJoining(names, d);
		expect(splits(nj)).toEqual(new Set(['C|D']));
		expect(nj).toMatch(/A:1\.0/);
		expect(nj).toMatch(/B:2\.0/);
	});
});

describe('a multi-partition NEXUS read without the engine', () => {
	// Without HyPhy the partitions cannot be read; the record has to say so rather than look like a
	// one-partition file by accident.
	const screened = read('../test-data/cd2-gard-screened.nex');

	it('is read as one partition and records how many it ignored', () => {
		const rec = readAlignmentWithoutEngine(screened);
		expect(rec.FILE_INFO.partitions).toBe(1);
		expect(rec.ignoredPartitions).toBe(3);
	});

	it('does not flag an ordinary alignment', () => {
		expect(readAlignmentWithoutEngine(cd2).ignoredPartitions).toBeUndefined();
	});
});
