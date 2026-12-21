/**
 * uploadSpec — the data type and genetic code the next upload (or re-check) is read under.
 *
 * DM2 asked for both on the upload form. DM3 read every file as Universal-code codon data, which
 * rejected protein alignments, non-coding nucleotide alignments, and coding alignments whose
 * "stop" codons are sense codons in the file's own code (TGA in vertebrate mtDNA).
 *
 * This holds the selection, and nothing else. What a file WAS read as lives in its datareader
 * result (FILE_INFO.gencodeid), which is stored with the file; selecting a stored file copies that
 * back into this store so the controls describe the file on screen. It is deliberately not kept
 * across page loads: a protein choice left over from last week would reject today's codon file.
 *
 * dataType is 'auto' | 'codon' | 'nucleotide' | 'protein'; geneticCodeId is the id from
 * geneticCodes.js and only matters when the file is read as codon data.
 */
import { writable } from 'svelte/store';

export const uploadSpec = writable({ dataType: 'auto', geneticCodeId: 0 });
