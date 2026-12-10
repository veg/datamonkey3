/**
 * Data type of an uploaded alignment, and what each type allows.
 *
 * Three types, in DM2's own vocabulary (datamonkey-js app/models/msa.js:297): codon data, read
 * under a numbered genetic code; non-coding nucleotide data; and amino-acid data. datareader.bf
 * takes them as one number, `genCodeID`: 0-11 for codon data under that code, -1 for nucleotides
 * and -2 for amino acids. That number is what ends up in FILE_INFO.gencodeid, and FILE_INFO is
 * what is stored with the file, so every consumer reads the type back through
 * dataTypeFromFileInfo rather than re-deriving it.
 */

import { parseAlignment, isJSParseableFormat } from './fastaValidation.js';
import { GENETIC_CODES } from '../config/geneticCodes.js';

export const DATA_TYPES = /** @type {const} */ (['codon', 'nucleotide', 'protein']);

/** What the upload form offers. 'auto' resolves to one of DATA_TYPES from the file's alphabet. */
export const DATA_TYPE_CHOICES = [
	{ value: 'auto', label: 'Detect automatically' },
	{ value: 'codon', label: 'Coding sequences (codons)' },
	{ value: 'nucleotide', label: 'Non-coding nucleotides' },
	{ value: 'protein', label: 'Protein (amino acids)' }
];

export const DATA_TYPE_LABELS = {
	codon: 'codon',
	nucleotide: 'non-coding nucleotide',
	protein: 'protein'
};

/**
 * Which data types each method accepts. DM2 reads a datatype from the BGM and GARD forms only
 * (datamonkey-js app/routes/bgm.js:22, gard.js:23); FADE is fixed to amino acids
 * (app/routes/fade.js:28); every other method reads codon data (datatype 0). Anything not listed
 * here is codon-only.
 */
const METHOD_DATA_TYPES = {
	gard: ['codon', 'nucleotide', 'protein'],
	bgm: ['codon', 'nucleotide', 'protein'],
	fade: ['protein']
};

/**
 * Methods that only make sense under the Universal genetic code. AxoMEME's tokenizer carries the
 * standard table as a literal (services/axomeme/tokenizer.js) and the network was trained on
 * Universal-code alignments, so a mitochondrial or ciliate alignment would be translated and
 * scored under codons the file does not use, with no error.
 */
const UNIVERSAL_CODE_ONLY = new Set(['axomeme']);

/** @param {string} method */
export function dataTypesForMethod(method) {
	return METHOD_DATA_TYPES[String(method ?? '').toLowerCase()] ?? ['codon'];
}

/**
 * Why `method` cannot run on `dataType`, or null when it can. An unknown data type is not an
 * obstacle: nothing has been read yet, so there is nothing to contradict.
 *
 * @param {string} method
 * @param {'codon'|'nucleotide'|'protein'|null|undefined} dataType
 * @param {number|string|null} [geneticCodeId] the code the file was read under (FILE_INFO.gencodeid);
 *   only consulted for codon data and for methods that are tied to the Universal code
 * @returns {string|null}
 */
export function methodDataTypeIssue(method, dataType, geneticCodeId = null) {
	if (!method || !dataType) return null;
	if (
		UNIVERSAL_CODE_ONLY.has(String(method).toLowerCase()) &&
		dataType === 'codon' &&
		geneticCodeId !== null &&
		geneticCodeId !== undefined &&
		Number(geneticCodeId) > 0
	) {
		const entry = GENETIC_CODES.find((c) => c.id === Number(geneticCodeId));
		const codeName = entry ? entry.label : `genetic code ${Number(geneticCodeId)}`;
		return (
			`${String(method).toUpperCase()} is only available for the Universal genetic code. ` +
			`Its model was trained on Universal-code alignments and reads the standard codon table, ` +
			`and this file was read as ${codeName}. Run MEME instead, or re-read the file under the Universal code.`
		);
	}
	const accepted = dataTypesForMethod(method);
	if (accepted.includes(dataType)) return null;
	const name = String(method).toUpperCase();
	const wanted = accepted.map((t) => DATA_TYPE_LABELS[t]).join(' or ');
	return `${name} needs ${wanted} data, and this file was read as ${DATA_TYPE_LABELS[dataType]} data.`;
}

/**
 * The data type datareader recorded for a file.
 *
 * A record without `gencodeid` predates the type being chosen and was always codon data, so that is
 * the answer for it rather than null.
 *
 * @param {{gencodeid?: number|string}|null|undefined} fileInfo
 * @returns {'codon'|'nucleotide'|'protein'|null} null only when there is no file info at all
 */
export function dataTypeFromFileInfo(fileInfo) {
	if (!fileInfo) return null;
	const id = Number(fileInfo.gencodeid ?? 0);
	if (id === -2) return 'protein';
	if (id === -1) return 'nucleotide';
	return 'codon';
}

/**
 * The `genCodeID` datareader.bf expects for a resolved data type and genetic code id.
 *
 * @param {'codon'|'nucleotide'|'protein'} dataType
 * @param {number} geneticCodeId
 */
export function genCodeIdFor(dataType, geneticCodeId = 0) {
	if (dataType === 'protein') return -2;
	if (dataType === 'nucleotide') return -1;
	const id = Number(geneticCodeId);
	return Number.isInteger(id) && id >= 0 ? id : 0;
}

/** Text of the params file datareader.bf executes before it reads anything. */
export function datareaderParams(genCodeID) {
	return `genCodeID = ${Number(genCodeID)};\n`;
}

/**
 * Classify an alignment as nucleotide or protein from its residues.
 *
 * Each sequence votes. A sequence is nucleotide when at least 90% of its residues (gaps, missing
 * data and anything that is not a letter ignored) are A, C, G, T, U or N; a protein sits near 25%
 * on that measure, so the threshold has a wide margin on both sides. The alignment is whatever most
 * sequences are. Voting per sequence rather than pooling residues matters because a FASTA file
 * may carry a Newick tree after the last sequence (static/test-data/CD2-slim.fna does), which the
 * parser reads as part of that sequence: pooled, its taxon names tip a nucleotide alignment into
 * "protein"; as one vote among many it changes nothing.
 *
 * Returns null for a format the JS parser does not read (PHYLIP, MEGA, CLUSTAL) or an alignment
 * with no residues, because guessing there would be worse than letting HyPhy answer.
 *
 * @param {string} content raw alignment text
 * @returns {'nucleotide'|'protein'|null}
 */
export function detectAlphabet(content) {
	if (!content || !isJSParseableFormat(content)) return null;
	let sequences;
	try {
		sequences = parseAlignment(content)?.sequences ?? [];
	} catch {
		return null;
	}
	let nucleotideVotes = 0;
	let proteinVotes = 0;
	for (const { sequence } of sequences) {
		const residues = String(sequence ?? '')
			.toUpperCase()
			.replace(/[^A-Z]/g, '');
		if (residues.length === 0) continue;
		const nucleotide = [...residues].filter((ch) => 'ACGTUN'.includes(ch)).length;
		if (nucleotide / residues.length >= 0.9) nucleotideVotes += 1;
		else proteinVotes += 1;
	}
	if (nucleotideVotes + proteinVotes === 0) return null;
	return nucleotideVotes >= proteinVotes ? 'nucleotide' : 'protein';
}

/**
 * Turn the user's selection into the type and code to read the file under.
 *
 * 'auto' reads protein as protein and anything else as codon data under the chosen code. It never
 * falls back from codon to non-coding nucleotide on its own: a stop codon or a length off by one is
 * the information a person with a coding alignment needs, and reading the file as non-coding would
 * hide it. Non-coding nucleotide data is chosen explicitly.
 *
 * @param {string} content raw alignment text
 * @param {{dataType?: string, geneticCodeId?: number}} spec
 * @returns {{dataType: 'codon'|'nucleotide'|'protein', geneticCodeId: number, genCodeID: number}}
 */
export function resolveUploadSpec(content, spec = {}) {
	const choice = DATA_TYPES.includes(spec.dataType) ? spec.dataType : 'auto';
	const dataType =
		choice === 'auto' ? (detectAlphabet(content) === 'protein' ? 'protein' : 'codon') : choice;
	const geneticCodeId = Number.isInteger(spec.geneticCodeId) ? spec.geneticCodeId : 0;
	return { dataType, geneticCodeId, genCodeID: genCodeIdFor(dataType, geneticCodeId) };
}

/** Appended to a codon-validation failure: the two things that make a valid file look invalid. */
export function codonFailureHint() {
	return (
		'If this file is not coding sequence, set Data type to Non-coding nucleotides; if it uses a ' +
		'different genetic code, choose that code. The file is checked again when you change either.'
	);
}

/**
 * The spelling HyPhy's `--type` option takes for each data type (BGM.bf:57, GARD.bf:92).
 *
 * @param {'codon'|'nucleotide'|'protein'|string|null|undefined} dataType
 * @returns {'codon'|'nucleotide'|'amino-acid'}
 */
export function hyphyDataTypeArg(dataType) {
	if (dataType === 'protein' || dataType === 'amino-acid') return 'amino-acid';
	if (dataType === 'nucleotide') return 'nucleotide';
	return 'codon';
}
