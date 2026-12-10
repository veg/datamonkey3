/**
 * The screened NEXUS is rebuilt from the alignment and the GARD result JSON. The fixtures are real
 * HyPhy 2.5.101 GARD runs (recomb12: one breakpoint; sim12: none) together with the NEXUS HyPhy itself
 * wrote beside them (*.best-gard), plus a 2.5.103 result for the coordinate convention that
 * later releases use.
 */
import { describe, it, expect } from 'vitest';
import {
	buildScreenedNexus,
	checkGardAlignment,
	gardBreakpointCount,
	gardFragments,
	screenedNexusFilename
} from '../lib/utils/gardScreenedNexus.js';
import { parseNexus } from '../lib/utils/fastaValidation.js';

import recombFasta from './fixtures/gard/recomb12.fas?raw';
import recombJson from './fixtures/gard/recomb12.GARD.json?raw';
import hyphyNexus from './fixtures/gard/recomb12.fas.best-gard?raw';
import simFasta from './fixtures/gard/sim12.fas?raw';
import simJson from './fixtures/gard/sim12.GARD.json?raw';
import lysinJson from './fixtures/gard/lysin-2.5.103.GARD.json?raw';
import cd2Nexus from './fixtures/gard/cd2.nex?raw';
import cd2Json from './fixtures/gard/cd2.GARD.json?raw';
import cd2Screened from '../test-data/cd2-gard-screened.nex?raw';

const recombResult = JSON.parse(recombJson);
const simResult = JSON.parse(simJson);

const lines = (text, re) => text.split('\n').filter((l) => re.test(l));
const matrix = (text) =>
	Object.fromEntries(
		text
			.match(/MATRIX\s*\n([\s\S]*?)\s*;?\s*\nEND;/i)[1]
			.split('\n')
			.filter((l) => l.trim() && l.trim() !== ';')
			.map((l) =>
				l
					.trim()
					.replace(/;$/, '')
					.replace(/^'([^']*)'/, '$1')
					.split(/\s+/)
			)
	);

describe('gardFragments', () => {
	it('rebuilds ranges from improvements for a pre-2.5.102 result', () => {
		// breakpointData.bps says [1,148] and [149,300]; HyPhy fit 1-149 and 150-300
		expect(recombResult.breakpointData['0'].bps).toEqual([[1, 148]]);
		expect(gardFragments(recombResult).map((f) => [f.start, f.end])).toEqual([
			[1, 149],
			[150, 300]
		]);
	});

	it('keeps the ranges of a 2.5.103 result, which already match', () => {
		const lysin = JSON.parse(lysinJson);
		expect(lysin.breakpointData['0'].bps).toEqual([[1, 246]]);
		expect(gardFragments(lysin).map((f) => [f.start, f.end])).toEqual([
			[1, 246],
			[247, 402]
		]);
	});

	it('returns one fragment spanning the alignment when there are no breakpoints', () => {
		expect(gardFragments(simResult).map((f) => [f.start, f.end])).toEqual([[1, 300]]);
	});
});

describe('buildScreenedNexus', () => {
	const nexus = buildScreenedNexus(recombFasta, recombResult);

	it('declares the same partitions as the NEXUS HyPhy wrote', () => {
		expect(lines(nexus, /CHARSET/)).toEqual(lines(hyphyNexus, /CHARSET/));
	});

	it('carries the same per-fragment tree topologies as the NEXUS HyPhy wrote', () => {
		// HyPhy refits branch lengths between the JSON and the NEXUS, so compare topology only
		const trees = (t) =>
			lines(t, /^\s*TREE /).map((l) => l.replace(/:[0-9.eE+-]+/g, '').replace(/\s+/g, ''));
		expect(trees(nexus)).toEqual(trees(hyphyNexus));
		expect(trees(nexus)).toHaveLength(2);
	});

	it('carries every sequence unchanged', () => {
		expect(matrix(nexus)).toEqual(matrix(hyphyNexus));
	});

	it('is a NEXUS the DM3 alignment reader can read back', () => {
		const { sequences } = parseNexus(nexus);
		expect(sequences).toHaveLength(12);
		expect(sequences[0].header).toBe('s0');
		expect(sequences[0].sequence).toHaveLength(300);
	});

	it('exports a single partition when GARD found no breakpoints', () => {
		const out = buildScreenedNexus(simFasta, simResult);
		expect(lines(out, /CHARSET/)).toEqual(['\tCHARSET span_1 = 1-300;']);
		expect(lines(out, /^\s*TREE /)).toHaveLength(1);
	});

	it('quotes taxon names that need it', () => {
		const fasta = ">a b\nACGTACGTAC\n>c'd\nACGTACGTAC\n";
		const result = {
			input: { 'number of sequences': 2, 'number of sites': 10 },
			breakpointData: { 0: { bps: [[1, 10]], tree: '(a_b:0.1,c_d:0.1);' } }
		};
		const out = buildScreenedNexus(fasta, result);
		expect(out).toContain("'a b'");
		expect(out).toContain("'c''d'");
	});
});

describe('mismatched inputs', () => {
	it('refuses an alignment with a different number of sequences', () => {
		const fewer = recombFasta.split('>').slice(0, 6).join('>');
		expect(() => buildScreenedNexus(fewer, recombResult)).toThrow(/sequences/);
	});

	it('refuses an alignment with a different number of sites', () => {
		const cut = recombFasta.replace(/^(?!>)(.{290}).*$/gm, '$1');
		expect(() => buildScreenedNexus(cut, recombResult)).toThrow(/sites/);
	});

	it('refuses a result without breakpointData', () => {
		const rest = { ...recombResult, breakpointData: undefined };
		expect(() => buildScreenedNexus(recombFasta, rest)).toThrow(/breakpointData/);
		expect(checkGardAlignment(rest, [{ sequence: 'A' }])).toMatch(/breakpointData/);
	});
});

describe('screenedNexusFilename', () => {
	it('replaces the alignment extension', () => {
		expect(screenedNexusFilename('Flu.fasta')).toBe('Flu.gard.screened.nex');
		expect(screenedNexusFilename('my.data.fna')).toBe('my.data.gard.screened.nex');
		expect(screenedNexusFilename('')).toBe('alignment.gard.screened.nex');
	});
});

describe('gardBreakpointCount', () => {
	it('counts breakpoints, not fragments', () => {
		expect(gardBreakpointCount(recombResult)).toBe(1);
		expect(gardBreakpointCount(JSON.parse(cd2Json))).toBe(2);
		expect(gardBreakpointCount(simResult)).toBe(0);
		expect(gardBreakpointCount(null)).toBe(0);
	});
});

describe('a NEXUS alignment whose taxon names are quoted', () => {
	// HyPhy's own CD2 test file writes 'Human' with quotes. The names must come out as Human, not
	// '''Human''', or HyPhy cannot match the per-fragment trees to the sequences (it stops with
	// "leaf ... had no match in the data filter").
	const out = buildScreenedNexus(cd2Nexus, JSON.parse(cd2Json));

	it('writes the names once-quoted at most', () => {
		expect(out).not.toContain("'''");
		expect(out).toMatch(/TAXLABELS\s+Human Chimp Baboon RhMonkey/);
		expect(out).toMatch(/^\s+Human\s+[ACGT-]/m);
	});

	it('writes three fragments and three trees for the two breakpoints', () => {
		expect(lines(out, /CHARSET/)).toEqual([
			'\tCHARSET span_1 = 1-26;',
			'\tCHARSET span_2 = 27-66;',
			'\tCHARSET span_3 = 67-561;'
		]);
		expect(lines(out, /^\tTREE /)).toHaveLength(3);
	});

	it('is the file the partitioned FEL run is made on', () => {
		expect(out).toBe(cd2Screened);
	});
});
