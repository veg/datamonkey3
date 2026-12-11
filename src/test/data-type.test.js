/**
 * Upload data types: codon data under any supported genetic code, protein, and non-coding
 * nucleotides. Fixtures are real sequences from HyPhy's own test suite (see src/test-data):
 *
 *   mtdna-8seq-600nt.fasta   8 carnivore mitochondrial genomes, first 600 columns (200 codons).
 *                            TGA is in frame 2-3 times per sequence: a stop in the Universal code,
 *                            tryptophan in the vertebrate mitochondrial code.
 *   mtdna-8seq-601nt.fasta   the same 8 taxa, 601 columns, so no reading frame exists.
 *   cd2-protein.fasta        10 CD2 protein sequences, 187 columns.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import {
	detectAlphabet,
	resolveUploadSpec,
	methodDataTypeIssue,
	dataTypesForMethod,
	dataTypeFromFileInfo,
	genCodeIdFor,
	datareaderParams,
	hyphyDataTypeArg
} from '../lib/utils/dataType.js';
import { validateCodonAlignment } from '../lib/utils/fastaValidation.js';
import { GENETIC_CODES } from '../lib/config/geneticCodes.js';

const read = (name) => readFileSync(`src/test-data/${name}`, 'utf8');
const MT = read('mtdna-8seq-600nt.fasta');
const MT_OFF_FRAME = read('mtdna-8seq-601nt.fasta');
const PROTEIN = read('cd2-protein.fasta');

describe('stop-codon check uses the chosen genetic code', () => {
	it('rejects the mitochondrial alignment under the Universal code', () => {
		const result = validateCodonAlignment(MT, 0);
		expect(result.valid).toBe(false);
		expect(result.errors.join('\n')).toContain('In-frame stop codons');
		expect(result.errors.join('\n')).toContain('Universal');
	});

	it('accepts the same alignment under the vertebrate mitochondrial code', () => {
		const result = validateCodonAlignment(MT, 1);
		expect(result.errors).toEqual([]);
		expect(result.valid).toBe(true);
	});

	it('stop sets agree with the genetic code table datareader.bf reads, for every offered code', () => {
		// chooseGeneticCode.def declares each code's stops as GeneticCodeExclusions, which is what
		// HyPhy removes when it builds the codon filter. The JS pre-flight must reject exactly those
		// codons or the two layers disagree about the same file.
		const def = readFileSync('src/data/shared/chooseGeneticCode.def', 'utf8');
		const expected = { 0: 'TAA,TAG,TGA' };
		for (const m of def.matchAll(
			/if \(myModelType == (\d+)\)[\s\S]*?GeneticCodeExclusions = "([A-Z,]+)"/g
		)) {
			expected[Number(m[1])] = m[2];
		}
		expect(Object.keys(expected).length).toBe(GENETIC_CODES.length);

		for (const { id } of GENETIC_CODES) {
			const stops = expected[id].split(',');
			for (const codon of ['TAA', 'TAG', 'TGA', 'AGA', 'AGG']) {
				// Two sense codons around a probe codon, then a terminal codon the check skips.
				const aln = `>a\nATG${codon}ATGCCC\n>b\nATGGCCATGCCC\n`;
				const found = validateCodonAlignment(aln, id).stopCodons.affected.length > 0;
				expect(found, `code ${id}, ${codon}`).toBe(stops.includes(codon));
			}
		}
	});
});

describe('data type detection', () => {
	it('reads nucleotide and protein fixtures correctly', () => {
		expect(detectAlphabet(MT)).toBe('nucleotide');
		expect(detectAlphabet(MT_OFF_FRAME)).toBe('nucleotide');
		expect(detectAlphabet(PROTEIN)).toBe('protein');
	});

	it('is not fooled by a Newick tree appended after the last sequence', () => {
		// The parser reads that tree as part of the last sequence; its taxon names are letters
		// outside ACGTUN. Real file from the demo set.
		const withTree = readFileSync('static/test-data/CD2-slim.fna', 'utf8');
		expect(withTree).toMatch(/\(.*:\d/);
		expect(detectAlphabet(withTree)).toBe('nucleotide');
		expect(resolveUploadSpec(withTree, { dataType: 'auto' }).dataType).toBe('codon');
	});

	it('declines formats the JS parser does not read, and empty input', () => {
		expect(detectAlphabet(' 2 9\nSeq1      ATGAAACCC\nSeq2      ATGAAAGGG')).toBeNull();
		expect(detectAlphabet('')).toBeNull();
	});
});

describe('resolveUploadSpec', () => {
	it('auto reads protein as protein (-2)', () => {
		expect(resolveUploadSpec(PROTEIN, { dataType: 'auto', geneticCodeId: 0 })).toEqual({
			dataType: 'protein',
			geneticCodeId: 0,
			genCodeID: -2
		});
	});

	it('auto reads nucleotides as codon data under the chosen code', () => {
		expect(resolveUploadSpec(MT, { dataType: 'auto', geneticCodeId: 1 })).toEqual({
			dataType: 'codon',
			geneticCodeId: 1,
			genCodeID: 1
		});
	});

	it('auto never downgrades an off-frame alignment to non-coding on its own', () => {
		expect(resolveUploadSpec(MT_OFF_FRAME, { dataType: 'auto' }).dataType).toBe('codon');
	});

	it('an explicit non-coding choice maps to -1 whatever the code selector says', () => {
		expect(resolveUploadSpec(MT_OFF_FRAME, { dataType: 'nucleotide', geneticCodeId: 4 })).toEqual({
			dataType: 'nucleotide',
			geneticCodeId: 4,
			genCodeID: -1
		});
	});

	it('falls back to Universal codon data for a missing or invalid spec', () => {
		expect(resolveUploadSpec(MT, undefined).genCodeID).toBe(0);
		expect(resolveUploadSpec(MT, { dataType: 'bogus', geneticCodeId: 'x' }).genCodeID).toBe(0);
	});

	it('writes the number datareader.bf executes', () => {
		expect(datareaderParams(-2)).toBe('genCodeID = -2;\n');
		expect(genCodeIdFor('codon', 11)).toBe(11);
	});
});

describe('which methods a data type enables', () => {
	it('protein: FADE, GARD and BGM only', () => {
		for (const m of ['fade', 'gard', 'bgm']) expect(methodDataTypeIssue(m, 'protein')).toBeNull();
		for (const m of ['fel', 'meme', 'slac', 'fubar', 'busted', 'absrel', 'relax', 'prime']) {
			expect(methodDataTypeIssue(m, 'protein'), m).toMatch(/needs codon data/);
		}
	});

	it('non-coding nucleotides: GARD and BGM only', () => {
		for (const m of ['gard', 'bgm']) expect(methodDataTypeIssue(m, 'nucleotide')).toBeNull();
		for (const m of ['fel', 'fade', 'nrm']) {
			expect(methodDataTypeIssue(m, 'nucleotide'), m).not.toBeNull();
		}
	});

	it('codon data runs everything except FADE, which needs amino acids', () => {
		expect(methodDataTypeIssue('fel', 'codon')).toBeNull();
		expect(methodDataTypeIssue('gard', 'codon')).toBeNull();
		expect(methodDataTypeIssue('fade', 'codon')).toMatch(/FADE needs protein data/);
	});

	it('raises nothing before a file has been read', () => {
		expect(methodDataTypeIssue('fel', null)).toBeNull();
		expect(methodDataTypeIssue(null, 'protein')).toBeNull();
	});

	it('is case-insensitive about the method id', () => {
		expect(dataTypesForMethod('GARD')).toEqual(['codon', 'nucleotide', 'protein']);
		expect(dataTypesForMethod('aBSREL')).toEqual(['codon']);
	});
});

describe('the stored data type', () => {
	it('is read back from FILE_INFO.gencodeid', () => {
		expect(dataTypeFromFileInfo({ gencodeid: 0 })).toBe('codon');
		expect(dataTypeFromFileInfo({ gencodeid: 10 })).toBe('codon');
		expect(dataTypeFromFileInfo({ gencodeid: -1 })).toBe('nucleotide');
		expect(dataTypeFromFileInfo({ gencodeid: -2 })).toBe('protein');
	});

	it('treats a record from before the type was chosen as codon data', () => {
		expect(dataTypeFromFileInfo({ sequences: 5 })).toBe('codon');
		expect(dataTypeFromFileInfo(null)).toBeNull();
	});

	it('maps to the spelling HyPhy --type takes', () => {
		expect(hyphyDataTypeArg('protein')).toBe('amino-acid');
		expect(hyphyDataTypeArg('nucleotide')).toBe('nucleotide');
		expect(hyphyDataTypeArg('codon')).toBe('codon');
		expect(hyphyDataTypeArg(null)).toBe('codon');
	});
});
