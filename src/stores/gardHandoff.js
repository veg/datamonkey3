/**
 * gardHandoff — a recombination-screened NEXUS waiting to be registered as a file.
 *
 * "Run selection on GARD partitions" is offered wherever a GARD result is shown: the main page and
 * the per-analysis page. Only the main page owns the upload pipeline (datareader, file store, tab
 * state), so the result view leaves the built file here and navigates there; the main page takes it
 * once it has finished loading its saved files.
 */
import { writable } from 'svelte/store';

/** @type {import('svelte/store').Writable<File|null>} */
export const pendingScreenedFile = writable(null);
