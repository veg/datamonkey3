<script>
	import { uploadSpec } from '../stores/uploadSpec.js';
	import { GENETIC_CODES } from './config/geneticCodes.js';
	import { DATA_TYPE_CHOICES } from './utils/dataType.js';

	/**
	 * Called after either control changes, so the page can read the file on screen again under the
	 * new choice. Not called while the selection is being set programmatically from a stored file.
	 */
	export let onChange = () => {};
	/** True while a file is being read; the controls wait so two reads cannot race. */
	export let disabled = false;

	// A genetic code only means something for codon data. 'auto' keeps it enabled because 'auto'
	// reads a nucleotide file as codon data.
	$: codeApplies = $uploadSpec.dataType === 'auto' || $uploadSpec.dataType === 'codon';

	function setDataType(value) {
		uploadSpec.update((s) => ({ ...s, dataType: value }));
		onChange($uploadSpec);
	}

	function setGeneticCode(value) {
		uploadSpec.update((s) => ({ ...s, geneticCodeId: Number(value) }));
		onChange($uploadSpec);
	}
</script>

<div class="flex flex-wrap gap-premium-md" data-testid="data-type-selector">
	<div class="min-w-[200px] flex-grow">
		<label
			for="data-type-select"
			class="mb-premium-xs block text-premium-body font-medium text-text-slate">Data type:</label
		>
		<select
			id="data-type-select"
			class="w-full rounded border border-border-platinum bg-white p-2"
			data-testid="data-type-select"
			value={$uploadSpec.dataType}
			{disabled}
			on:change={(e) => setDataType(e.currentTarget.value)}
		>
			{#each DATA_TYPE_CHOICES as choice}
				<option value={choice.value}>{choice.label}</option>
			{/each}
		</select>
	</div>

	<div class="min-w-[200px] flex-grow">
		<label
			for="upload-genetic-code-select"
			class="mb-premium-xs block text-premium-body font-medium text-text-slate">Genetic code:</label
		>
		<select
			id="upload-genetic-code-select"
			class="w-full rounded border border-border-platinum bg-white p-2"
			data-testid="upload-genetic-code-select"
			value={$uploadSpec.geneticCodeId}
			disabled={disabled || !codeApplies}
			on:change={(e) => setGeneticCode(e.currentTarget.value)}
		>
			{#each GENETIC_CODES as code}
				<option value={code.id}>{code.label}</option>
			{/each}
		</select>
	</div>
</div>
