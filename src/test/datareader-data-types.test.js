/**
 * datareader.bf run under a real HyPhy, once per data type.
 *
 * datareader.bf is what reads an upload. It used to hard-code genCodeID = 0, so protein alignments,
 * non-coding nucleotide alignments and coding alignments whose "stops" are sense codons in the
 * file's own code (TGA in vertebrate mtDNA) were all rejected. It now takes genCodeID from
 * datareader_params.ibf, exactly as the page mounts it.
 *
 * Runs the native HYPHYMP binary (the page runs the same file under hyphy.wasm 2.5.98) in a
 * scratch directory with the shared library files copied next to it, which mirrors the WASM
 * mount. Skipped when HYPHYMP is not on PATH.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, copyFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const hasHyphy = spawnSync('HYPHYMP', ['--version']).status === 0;

let dir;

function readAs(fixture, genCodeID) {
	writeFileSync(join(dir, 'user.nex'), readFileSync(`src/test-data/${fixture}`));
	writeFileSync(join(dir, 'datareader_params.ibf'), `genCodeID = ${genCodeID};\n`);
	const run = spawnSync('HYPHYMP', ['./datareader.bf'], { cwd: dir, timeout: 120000 });
	expect(run.error).toBeUndefined();
	return JSON.parse(readFileSync(join(dir, 'results.json'), 'utf8'));
}

describe.skipIf(!hasHyphy)('datareader.bf data types', () => {
	beforeAll(() => {
		dir = mkdtempSync(join(tmpdir(), 'datareader-'));
		for (const f of readdirSync('src/data/shared')) {
			if (/\.(ibf|def|bf)$/.test(f)) copyFileSync(join('src/data/shared', f), join(dir, f));
		}
		// The page runs datareader at /shared/data; here that is the scratch directory.
		const src = readFileSync('src/data/datareader.bf', 'utf8').replaceAll(
			'/shared/data/',
			`${dir}/`
		);
		writeFileSync(join(dir, 'datareader.bf'), src);
	});

	it('rejects the mitochondrial alignment under the Universal code (the reported defect)', () => {
		const out = readAs('mtdna-8seq-600nt.fasta', 0);
		expect(out.error).toMatch(/stop codons found/);
	});

	it('accepts it under the vertebrate mitochondrial code and records that code', () => {
		const out = readAs('mtdna-8seq-600nt.fasta', 1);
		expect(out.error).toBeUndefined();
		expect(out.FILE_INFO.gencodeid).toBe(1);
		expect(out.FILE_INFO.type).toBe('codon');
		expect(out.FILE_INFO.sites).toBe(200);
		expect(out.FILE_INFO.sequences).toBe(8);
	});

	it('rejects an off-frame alignment as codon data', () => {
		expect(readAs('mtdna-8seq-601nt.fasta', 0).error).toMatch(/divisible by 3/);
	});

	it('accepts the off-frame alignment as non-coding nucleotides', () => {
		const out = readAs('mtdna-8seq-601nt.fasta', -1);
		expect(out.error).toBeUndefined();
		expect(out.FILE_INFO.gencodeid).toBe(-1);
		expect(out.FILE_INFO.type).toBe('nucleotide');
		expect(out.FILE_INFO.sites).toBe(601);
		expect(out.FILE_INFO.nj).toMatch(/^\(/);
	});

	it('accepts a protein alignment as amino acids and still emits a tree', () => {
		const out = readAs('cd2-protein.fasta', -2);
		expect(out.error).toBeUndefined();
		expect(out.FILE_INFO.gencodeid).toBe(-2);
		expect(out.FILE_INFO.type).toBe('aminoacid');
		expect(out.FILE_INFO.sites).toBe(187);
		expect(out.FILE_INFO.sequences).toBe(10);
		expect(out.FILE_INFO.nj).toMatch(/^\(/);
	});

	it('rejects a protein alignment read as codon data, naming the alphabet', () => {
		expect(readAs('cd2-protein.fasta', 0).error).toMatch(/expected 4/);
	});

	it('rejects nucleotides read as protein', () => {
		expect(readAs('mtdna-8seq-600nt.fasta', -2).error).toMatch(/expected 20/);
	});
});
