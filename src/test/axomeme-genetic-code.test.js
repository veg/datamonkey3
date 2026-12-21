/**
 * AxoMEME is unavailable for any genetic code other than Universal.
 *
 * The tokenizer carries the standard codon table as a literal and the network was trained on
 * Universal-code alignments. Fixture: 8 carnivore mitochondrial sequences (src/test-data), where
 * TGA is in frame 2-3 times per sequence: a stop under the Universal code, tryptophan under the
 * vertebrate mitochondrial code (id 1).
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { methodDataTypeIssue, dataTypeFromFileInfo } from '../lib/utils/dataType.js';
import { BaseAnalysisRunner } from '../lib/services/BaseAnalysisRunner.js';
import { AxomemeAnalysisRunner } from '../lib/services/AxomemeAnalysisRunner.js';
import { fileMetricsStore } from '../stores/fileInfo.js';
import { GENETIC_CODES } from '../lib/config/geneticCodes.js';

const MT = readFileSync('src/test-data/mtdna-8seq-600nt.fasta', 'utf8');
const TREE = '((a:0.1,b:0.1):0.1,c:0.1);';
const readAs = (gencodeid) =>
	fileMetricsStore.set({ FILE_INFO: { gencodeid, sequences: 8, sites: 200 } });

afterEach(() => fileMetricsStore.set(null));

describe('methodDataTypeIssue for AxoMEME', () => {
	it('allows the Universal code and an unknown code', () => {
		expect(methodDataTypeIssue('axomeme', 'codon', 0)).toBeNull();
		expect(methodDataTypeIssue('AxoMEME', 'codon')).toBeNull();
		expect(methodDataTypeIssue('axomeme', null, 1)).toBeNull();
	});

	it('refuses every other offered code, naming the code and the reason', () => {
		for (const code of GENETIC_CODES.filter((c) => c.id > 0)) {
			const issue = methodDataTypeIssue('axomeme', 'codon', code.id);
			expect(issue, code.hyphy).toMatch(/only available for the Universal genetic code/);
			expect(issue).toContain(code.label);
		}
	});

	it('leaves other methods alone', () => {
		expect(methodDataTypeIssue('meme', 'codon', 1)).toBeNull();
		expect(methodDataTypeIssue('fel', 'codon', 1)).toBeNull();
	});

	it('reads the code from datareader FILE_INFO', () => {
		expect(dataTypeFromFileInfo({ gencodeid: 1 })).toBe('codon');
	});
});

describe('AxoMEME on a vertebrate-mitochondrial alignment', () => {
	it('is refused by validateInput with the explanatory note, not a stop-codon error', () => {
		readAs(1);
		const runner = new BaseAnalysisRunner();
		expect(() => runner.validateInput(MT, TREE, 'axomeme', { geneticCodeId: 1 })).toThrow(
			/only available for the Universal genetic code/
		);
		// MEME takes the same file under the same code.
		expect(() => runner.validateInput(MT, TREE, 'meme', { geneticCodeId: 1 })).not.toThrow();
	});

	it('is refused by the in-browser runner before any model is loaded', async () => {
		readAs(1);
		const runner = new AxomemeAnalysisRunner();
		const complete = vi.spyOn(runner, 'completeAnalysis').mockResolvedValue();
		vi.spyOn(runner, 'createAnalysis').mockResolvedValue('id-1');
		vi.spyOn(runner, 'startAnalysisTracking').mockReturnValue();
		await expect(runner.runAnalysis('AxoMEME', {}, MT, TREE, 'f1')).rejects.toThrow(
			/only available for the Universal genetic code/
		);
		expect(complete).toHaveBeenCalledWith('id-1', false, null, expect.stringMatching(/Universal/));
	});
});
