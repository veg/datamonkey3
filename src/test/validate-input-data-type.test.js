/**
 * BaseAnalysisRunner.validateInput once the file's data type is known.
 *
 * fileMetricsStore holds the datareader result for the file on screen, and FILE_INFO.gencodeid in
 * it says what the file was read as. A protein or non-coding nucleotide file has no codons, so
 * BGM must not run the codon check on it, and a method that cannot take that type is refused
 * before it reaches HyPhy.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { BaseAnalysisRunner } from '../lib/services/BaseAnalysisRunner.js';
import { fileMetricsStore } from '../stores/fileInfo.js';

const TREE = '((a:0.1,b:0.1):0.1,c:0.1);';
const MT = readFileSync('src/test-data/mtdna-8seq-600nt.fasta', 'utf8');
const MT_OFF_FRAME = readFileSync('src/test-data/mtdna-8seq-601nt.fasta', 'utf8');
const PROTEIN = readFileSync('src/test-data/cd2-protein.fasta', 'utf8');

const runner = new BaseAnalysisRunner();
const readAs = (gencodeid) =>
	fileMetricsStore.set({ FILE_INFO: { gencodeid, sequences: 8, sites: 600 } });

afterEach(() => fileMetricsStore.set(null));

describe('validateInput with a stored data type', () => {
	it('checks stops under the genetic code the file was read with', () => {
		readAs(1);
		expect(() => runner.validateInput(MT, TREE, 'fel', { geneticCodeId: 1 })).not.toThrow();
		expect(() => runner.validateInput(MT, TREE, 'fel', { geneticCodeId: 0 })).toThrow(
			/stop codons/
		);
	});

	it('lets BGM run on protein and on non-coding nucleotides without a codon check', () => {
		readAs(-2);
		expect(() => runner.validateInput(PROTEIN, TREE, 'bgm')).not.toThrow();
		readAs(-1);
		expect(() => runner.validateInput(MT_OFF_FRAME, TREE, 'bgm')).not.toThrow();
	});

	it('refuses codon-only methods on protein and non-coding nucleotides', () => {
		readAs(-2);
		expect(() => runner.validateInput(PROTEIN, TREE, 'meme')).toThrow(/MEME needs codon data/);
		readAs(-1);
		expect(() => runner.validateInput(MT_OFF_FRAME, TREE, 'fel')).toThrow(/FEL needs codon data/);
	});

	it('refuses FADE on codon data', () => {
		readAs(0);
		expect(() => runner.validateInput(MT, TREE, 'fade')).toThrow(/FADE needs protein data/);
	});

	it('still runs the codon check on codon data', () => {
		readAs(0);
		expect(() => runner.validateInput(MT_OFF_FRAME, TREE, 'bgm')).toThrow(/divisible by 3/);
	});
});
