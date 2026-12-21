<!-- GardHandoff.svelte: carry a GARD result's partitions into selection analysis -->
<script>
	import { goto } from '$app/navigation';
	import { persistentFileStore } from '../stores/fileInfo';
	import { pendingScreenedFile } from '../stores/gardHandoff';
	import { toastStore } from '../stores/toast';
	import {
		buildScreenedNexus,
		gardBreakpointCount,
		screenedNexusFilename
	} from './utils/gardScreenedNexus.js';
	import { trackEvent } from './utils/analytics.js';

	/** The stored analysis record of a finished GARD run. */
	export let analysis = null;
	/** The stored file record the run used (name only). */
	export let file = null;
	/** The parsed GARD result JSON. */
	export let result = null;

	let busy = false;
	let problem = '';

	$: breakpoints = gardBreakpointCount(result);

	async function handOff() {
		if (busy) return;
		busy = true;
		problem = '';
		try {
			const alignment = await persistentFileStore.getFile(analysis.fileId);
			if (!alignment) throw new Error('The alignment this analysis ran on is no longer stored.');

			const nexus = buildScreenedNexus(await alignment.text(), result);
			const name = screenedNexusFilename(file?.filename || alignment.name);
			pendingScreenedFile.set(new File([nexus], name, { type: 'text/plain' }));
			trackEvent('gard-handoff', { breakpoints });
			await goto('/');
		} catch (error) {
			console.error('GARD hand-off failed:', error);
			problem = error.message;
			toastStore.error(`Could not prepare the screened alignment: ${error.message}`);
		} finally {
			busy = false;
		}
	}
</script>

{#if breakpoints >= 1}
	<div
		class="gard-handoff mb-4 rounded-lg border border-border-subtle bg-white p-4 shadow-md"
		data-testid="gard-handoff"
	>
		<div class="flex flex-wrap items-center gap-3">
			<button
				type="button"
				data-testid="gard-handoff-button"
				on:click={handOff}
				disabled={busy}
				class="rounded bg-brand-royal px-4 py-2 font-semibold text-white hover:bg-brand-deep focus:outline-none focus:ring-2 focus:ring-brand-royal focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
			>
				Run selection on GARD partitions
			</button>
			<span class="text-sm text-text-slate">
				{breakpoints === 1 ? '1 breakpoint' : `${breakpoints} breakpoints`} give {breakpoints + 1}
				partitions, each with its own tree. This saves them as a new file and opens method choice with
				it selected.
			</span>
		</div>
		{#if problem}
			<p class="mt-2 text-sm text-status-error-text" data-testid="gard-handoff-problem">
				{problem}
			</p>
		{/if}
	</div>
{/if}
