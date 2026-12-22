<script>
	import { onMount } from 'svelte';
	import { currentFile, fileMetricsStore, persistentFileStore } from '../stores/fileInfo';
	import { analysisStore, activeAnalysisProgress } from '../stores/analyses';
	import { treeStore, addTree } from '../stores/tree';
	import { toastStore } from '../stores/toast';
	import {
		backendConnectivity,
		initializeBackendConnectivity
	} from '../stores/backendConnectivity.js';
	import MethodSelector from './MethodSelector.svelte';
	import FileIndicator from './FileIndicator.svelte';
	import TabNavigation from './TabNavigation.svelte';
	import { defaultTreeSource } from './utils/treeSource.js';
	import TreeSourceSelector from './TreeSourceSelector.svelte';
	import { treeHasBranchLengths } from './services/prescreen/scope.js';
	import backendAnalysisRunner from './services/BackendAnalysisRunner.js';
	import wasmAnalysisRunner from './services/WasmAnalysisRunner.js';
	import { ChevronDown, TreeDeciduous } from '$lib/icons';
	import { trackEvent } from './utils/analytics.js';
	import {
		PARTITION_TREE_SOURCE,
		PARTITION_AWARE_METHODS,
		partitionCount,
		isPartitioned,
		hasPerPartitionTrees,
		isNexusText,
		planPartitionedRun
	} from './utils/partitions.js';

	// Wrap toggleStdOut to add analytics
	function handleToggleStdOut() {
		toggleStdOut();
		// Track after toggle so we capture the new state
		trackEvent('console-toggled', { visible: !isStdOutVisible });
	}

	// Props
	export let methodConfig = {};
	export let runMethod = () => {};
	// No `selectedMethod` prop. It was accepted here and never forwarded to MethodSelector, which is
	// why a Re-run preselected nothing; the analysisConfig store is now the single channel for it.
	export let hyphyOut = '';
	export let isStdOutVisible = false;
	export let toggleStdOut = () => {};

	// Tab navigation
	export let activeTab = 'analyze';
	export let onChange = (tab) => {};

	// Local state
	let analysisSectionExpanded = true;

	// Tree detection
	$: hasTree = $treeStore && ($treeStore.nj || $treeStore.usertree);

	// Handle method selection changes from MethodSelector
	function handleMethodChange(event) {
		// Event contains method, options, geneticCode, executionMode
		// Currently used for logging/debugging, timing estimate is now inside MethodSelector
		const { method } = event.detail;
		console.log('Method changed:', method);
	}

	/**
	 * Strip embedded trees from alignment data
	 * Both NEXUS and FASTA files can contain embedded trees that take precedence over separate tree files
	 */
	function stripEmbeddedTrees(alignmentData) {
		console.log('🌳 Checking for embedded trees in alignment data...');
		let cleaned = alignmentData;

		// Handle NEXUS format - look for TREES blocks
		if (alignmentData.toLowerCase().includes('#nexus')) {
			const treesBlockRegex = /begin\s+trees\s*;.*?end\s*;/gis;
			const hasTreesBlock = treesBlockRegex.test(alignmentData);

			if (hasTreesBlock) {
				console.log('🌳 Found embedded TREES block in NEXUS file, removing it...');
				cleaned = alignmentData.replace(treesBlockRegex, '');
				console.log('🌳 Stripped TREES block from NEXUS file');
			}
		}

		// Handle FASTA format - look for Newick trees appended at the end
		// Trees typically start with "(" and end with ";" after the sequences
		const lines = cleaned.split('\n');
		const filteredLines = [];
		let inSequence = false;

		for (let i = 0; i < lines.length; i++) {
			const line = lines[i].trim();

			// Sequence header
			if (line.startsWith('>')) {
				inSequence = true;
				filteredLines.push(lines[i]);
				continue;
			}

			// Empty line
			if (!line) {
				filteredLines.push(lines[i]);
				continue;
			}

			// Check if this looks like a Newick tree (starts with parenthesis, contains colons and semicolon)
			if (line.startsWith('(') && line.includes(':') && line.includes(';')) {
				console.log('🌳 Found appended Newick tree in FASTA file, removing it...');
				console.log('🌳 Removed tree:', line.substring(0, 100) + '...');
				// Skip this line (don't add to filtered)
				continue;
			}

			// Regular sequence data
			filteredLines.push(lines[i]);
		}

		const result = filteredLines.join('\n');

		if (result !== alignmentData) {
			console.log('🌳 Stripped embedded tree from alignment file');
		} else {
			console.log('🌳 No embedded trees found');
		}

		return result;
	}

	/**
	 * Inputs for a run on a multi-partition file.
	 *
	 * canonicalFasta is one concatenated alignment and has lost the partitions, so a method that
	 * takes partitions (FEL, MEME, SLAC, FUBAR, BUSTED, RELAX, PRIME) is handed the original NEXUS
	 * instead. With the file's own trees selected (browser runs) no tree argument is sent at all, and
	 * HyPhy reads one tree per partition from the TREES block. Every other method keeps the
	 * concatenated alignment and a single tree, and the user is told the partitions were not used.
	 *
	 * @returns {Promise<{fastaData: string, treeData: string, inputOptions: object}>}
	 */
	async function preparePartitionedInput(method, config, fastaData, treeData) {
		const unchanged = { fastaData, treeData, inputOptions: {} };
		if (!isPartitioned($fileMetricsStore)) return unchanged;

		const count = partitionCount($fileMetricsStore);
		if (!PARTITION_AWARE_METHODS.has(method.toLowerCase())) {
			toastStore.warning(
				`${method.toUpperCase()} analyses one partition at a time. The ${count} partitions in this file are joined and run as one alignment with a single tree.`,
				{ duration: 8000 }
			);
			return unchanged;
		}

		const plan = planPartitionedRun({
			fileMetrics: $fileMetricsStore,
			method,
			executionMode: config.executionMode,
			treeSource: selectedTreeSource,
			hasCustomTree: config.branchesToTest === 'Interactive' && !!config.interactiveTree
		});
		const stored = await persistentFileStore.getFile($currentFile.id);
		const nexus = stored ? await stored.text() : '';
		if (!plan || !isNexusText(nexus)) return unchanged;

		toastStore.info(plan.reason, { duration: 6000 });
		return {
			fastaData: nexus,
			treeData: plan.useFileTrees ? '' : treeData,
			inputOptions: { partitioned: true, useFileTrees: plan.useFileTrees }
		};
	}

	// Enhanced runMethod that handles both local and backend execution
	async function enhancedRunMethod(method, config) {
		// Show "analysis started" toast
		const methodName = method.toUpperCase();
		const executionModeLabel = config.executionMode === 'backend' ? 'server' : 'local';
		toastStore.info(`${methodName} analysis started (${executionModeLabel})`, {
			duration: 3000
		});

		// Track analysis started event
		trackEvent('analysis-started', {
			method: methodName,
			executionMode: config.executionMode
		});

		try {
			// AxoMEME is handled here because the IN-BROWSER path belongs to neither of the two
			// branches below: no hyphy.wasm invocation, no HyPhy JSON, just an ONNX graph evaluated in
			// this tab. It is still not a HyPhy analysis on the server either — axomeme.sh runs a Node
			// CLI rather than HYPHYMPI — but it now goes through the standard job lifecycle, so a
			// backend run falls through to the ordinary split and needs nothing special here.
			//
			// The executionMode toggle is therefore real for AxoMEME now; it used to be ignored because
			// there was no server-side implementation to route to.
			// Set when AxoMEME swaps a topology-only default tree for the inferred one, so that a backend
			// run submits the same tree the checks below accepted.
			let axomemeTree = null;
			if (method.toLowerCase() === 'axomeme') {
				if (!$currentFile || !$currentFile.id) {
					throw new Error('No file selected for analysis');
				}

				// Same source-of-truth order the other two branches use: prefer the canonical FASTA
				// datareader.bf emits on upload, which has already collapsed PHYLIP / MEGA / CLUSTAL /
				// NEXUS / FASTA to one shape, and only strip embedded trees from a raw user blob.
				// AxoMEME cares about this more than most: a trailing newick line left in the FASTA
				// would be appended to the last sequence and quietly corrupt that taxon's codons.
				let alignment = $fileMetricsStore?.canonicalFasta;
				if (!alignment) {
					const fullFileData = await persistentFileStore.getFile($currentFile.id);
					if (!fullFileData) {
						throw new Error('Unable to load file data');
					}
					alignment = await fullFileData.text();
					if (!alignment || !alignment.trim()) {
						throw new Error('No sequence data available in selected file');
					}
					alignment = stripEmbeddedTrees(alignment);
				}

				// A tree with BRANCH LENGTHS is not optional here, unlike for some HyPhy methods. The
				// model reads a patristic distance matrix; a topology-only tree yields all-zero
				// distances and an all-zero embedding, and the model would return confident numbers
				// computed from nothing.
				let tree = getSelectedTreeData();
				// The file's own tree is selected by default, and such trees are often topology-only.
				// While that selection is still the default, use the inferred tree, which has lengths,
				// and say so. A tree source the user picked themselves is never swapped: it gets the
				// error below.
				const inferredTree = $treeStore?.nj || '';
				if (
					tree &&
					!treeHasBranchLengths(tree) &&
					treeSourcePickedFor !== $fileMetricsStore &&
					treeHasBranchLengths(inferredTree)
				) {
					tree = inferredTree;
					axomemeTree = inferredTree;
					toastStore.info(
						'The tree in this file has no branch lengths, which AxoMEME needs, so this run uses the inferred neighbor-joining tree.'
					);
				}
				if (!tree) {
					throw new Error(
						'AxoMEME needs a phylogenetic tree. Infer one or upload your own before running it.'
					);
				}
				// A non-empty string is not enough, and the comment above already said so. A
				// topology-only tree — `(a,(b,c));` — or one whose lengths are all zero is truthy,
				// reaches prepareAlignment, and yields an all-zero distance matrix and an all-zero
				// embedding. The model then returns confident-looking numbers computed from nothing,
				// and inspectBranchLengths reports `ok: true` for the all-zero case, so no warning
				// fires either. treeHasBranchLengths is the predicate that actually answers this.
				if (!treeHasBranchLengths(tree)) {
					throw new Error(
						'AxoMEME needs a tree with branch lengths — it reads them as evolutionary distances. ' +
							'This tree has none, so every pair of sequences would look equally related. Infer a ' +
							'neighbor-joining tree or upload one with branch lengths.'
					);
				}

				// Only the browser path is special-cased. A backend run falls through to the standard
				// split, which already knows how to spawn `<method>:spawn` and track a job.
				if (config.executionMode !== 'backend') {
					const { axomemeAnalysisRunner } = await import('./services/AxomemeAnalysisRunner.js');
					// No toast here, and no rethrow. BaseAnalysisRunner.completeAnalysis already fires one on
					// success (with a View Results action) and one on failure, so doing it again stacked two
					// toasts on every run — and letting the runner's rethrow reach the outer catch stacked a
					// second error toast on top of that. The other two branches do not rethrow on the normal
					// path, which is why only AxoMEME double-reported.
					try {
						return await axomemeAnalysisRunner.runAnalysis(
							method,
							config,
							alignment,
							tree,
							$currentFile.id
						);
					} catch (error) {
						console.error('AxoMEME analysis failed:', error);
						return null;
					}
				}
			}

			if (config.executionMode === 'backend') {
				// Backend execution
				if (!$backendConnectivity.isConnected) {
					throw new Error('Backend server is not connected');
				}

				// Check if we have a current file selected
				if (!$currentFile || !$currentFile.id) {
					throw new Error('No file selected for analysis');
				}

				// Prefer the canonical FASTA emitted by datareader.bf on upload. It
				// collapses PHYLIP, MEGA, CLUSTAL, NEXUS, FASTA all to a single
				// known shape, so downstream submission and validation don't have
				// to handle the matrix of formats. Fall back to reading the user's
				// original blob if the canonical wasn't cached (older analyses).
				let fastaData = $fileMetricsStore?.canonicalFasta;
				if (!fastaData) {
					const fullFileData = await persistentFileStore.getFile($currentFile.id);
					if (!fullFileData) {
						throw new Error('Unable to load file data');
					}
					fastaData = await fullFileData.text();
					if (!fastaData || !fastaData.trim()) {
						throw new Error('No sequence data available in selected file');
					}
					// Only the user's raw upload can have embedded trees; the
					// canonical FASTA from datareader is already clean.
					fastaData = stripEmbeddedTrees(fastaData);
				}

				// Get tree data based on user's selection
				let treeData = axomemeTree || getSelectedTreeData();
				console.log('🌳 Tree selection for analysis:', {
					source: selectedTreeSource,
					treePreview: treeData ? treeData.substring(0, 100) + '...' : 'none'
				});

				// Check if we have interactive branch selection with tagged tree
				if (config.branchesToTest === 'Interactive' && config.interactiveTree) {
					treeData = config.interactiveTree;
					console.log('🌳 Using interactive tree instead:', treeData.substring(0, 100) + '...');
				}
				let inputOptions;
				({ fastaData, treeData, inputOptions } = await preparePartitionedInput(
					method,
					config,
					fastaData,
					treeData
				));
				if (!treeData && !inputOptions.useFileTrees) {
					if (selectedTreeSource === 'inferred') {
						throw new Error(
							'No neighbor-joining tree was inferred for this alignment. Please upload your own tree file.'
						);
					}
					const treeSourceName =
						selectedTreeSource === 'uploaded' ? 'uploaded tree' : 'uploaded tree file';
					throw new Error(
						`No ${treeSourceName} available. Please select a different tree source or upload a tree.`
					);
				}

				const result = await backendAnalysisRunner.runAnalysis(
					method,
					config,
					fastaData,
					treeData,
					$currentFile?.id,
					inputOptions
				);
			} else {
				// Local WASM execution
				if (!$currentFile || !$currentFile.id) {
					throw new Error('No file selected for analysis');
				}

				// Prefer the canonical FASTA emitted by datareader.bf on upload. It
				// collapses PHYLIP, MEGA, CLUSTAL, NEXUS, FASTA all to a single
				// known shape, so downstream submission and validation don't have
				// to handle the matrix of formats. Fall back to reading the user's
				// original blob if the canonical wasn't cached (older analyses).
				let fastaData = $fileMetricsStore?.canonicalFasta;
				if (!fastaData) {
					const fullFileData = await persistentFileStore.getFile($currentFile.id);
					if (!fullFileData) {
						throw new Error('Unable to load file data');
					}
					fastaData = await fullFileData.text();
					if (!fastaData || !fastaData.trim()) {
						throw new Error('No sequence data available in selected file');
					}
					// Only the user's raw upload can have embedded trees; the
					// canonical FASTA from datareader is already clean.
					fastaData = stripEmbeddedTrees(fastaData);
				}

				// Get tree data based on user's selection
				let treeData = getSelectedTreeData();

				// Check if we have interactive branch selection with tagged tree
				if (config.branchesToTest === 'Interactive' && config.interactiveTree) {
					treeData = config.interactiveTree;
				}

				let inputOptions;
				({ fastaData, treeData, inputOptions } = await preparePartitionedInput(
					method,
					config,
					fastaData,
					treeData
				));
				if (!treeData && !inputOptions.useFileTrees) {
					if (selectedTreeSource === 'inferred') {
						throw new Error(
							'No neighbor-joining tree was inferred for this alignment. Please upload your own tree file.'
						);
					}
					const treeSourceName =
						selectedTreeSource === 'uploaded' ? 'uploaded tree' : 'uploaded tree file';
					throw new Error(
						`No ${treeSourceName} available. Please select a different tree source or upload a tree.`
					);
				}

				const result = await wasmAnalysisRunner.runAnalysis(
					method,
					config,
					fastaData,
					treeData,
					$currentFile?.id,
					inputOptions
				);
			}
		} catch (error) {
			console.error('❌ Analysis execution failed:', error);

			trackEvent('analysis-start-blocked', {
				reason: error.message
			});

			// Show error toast instead of alert
			toastStore.error(`Analysis failed: ${error.message}`, {
				duration: 8000
			});
		}
	}

	// Initialize backend connectivity on mount
	onMount(() => {
		initializeBackendConnectivity();
	});

	// Handle tree source change from TreeSourceSelector
	function handleTreeSourceChange(event) {
		const { treeSource, hasUploadedTree, hasInferredTree, uploadedFile } = event.detail;
		console.log('Tree source changed:', {
			treeSource,
			hasUploadedTree,
			hasInferredTree,
			uploadedFile
		});
		selectedTreeSource = treeSource;
		treeSourcePickedFor = $fileMetricsStore;

		// If there's an uploaded file in the event, store it
		if (uploadedFile) {
			uploadedTreeFile = { content: null, file: uploadedFile };
		}
	}

	// Handle file upload from TreeSourceSelector
	async function handleFileUploaded(event) {
		const { file, treeSource } = event.detail;
		console.log('Tree file uploaded:', { file, treeSource });

		try {
			// Read the file content
			const content = await file.text();
			uploadedTreeFile = { content, file };
			selectedTreeSource = 'upload-new';
			treeSourcePickedFor = $fileMetricsStore;
			// Persist to treeStore so MethodSelector (which only reads from the store)
			// can tag the tree the user actually uploaded, not the NJ tree.
			addTree('upload-new', content.trim(), $treeStore);
			console.log('Tree file content loaded:', content.substring(0, 100) + '...');
		} catch (error) {
			console.error('Failed to read tree file:', error);
			toastStore.error('Failed to read tree file. Please ensure it is a valid Newick format file.');
		}
	}

	// Tree source selection state
	let selectedTreeSource = 'inferred'; // 'uploaded' | 'inferred' | 'upload-new' | 'partitioned'
	let uploadedTreeFile = null;

	// Calculate tree state for TreeSourceSelector
	$: hasUploadedTree = $treeStore && $treeStore.usertree;
	$: hasInferredTree = $treeStore && $treeStore.nj;

	// If datareader didn't produce an NJ tree (FILE_INFO.nj missing), the
	// 'inferred' radio is disabled in the UI but selectedTreeSource defaults
	// to 'inferred', so users hit "No NJ tree available" when they click Run.
	// Switch to whichever option is actually available — but only AFTER
	// datareader has finished. Gating on $fileMetricsStore avoids the mount-time
	// race where treeStore is briefly empty and we'd switch away from 'inferred'
	// before the file even loads.
	$: if ($fileMetricsStore && selectedTreeSource === 'inferred' && !hasInferredTree) {
		selectedTreeSource = hasUploadedTree ? 'uploaded' : 'upload-new';
	}

	// Default for a newly loaded file: a tree the user supplied (the file's per-partition trees, or a
	// tree that came with the file) is selected ahead of the inferred neighbor-joining tree. The
	// default follows the trees as they arrive, because the metrics are stored before the trees are,
	// and stops applying once the user picks a source for this file.
	$: partitions = partitionCount($fileMetricsStore);
	$: hasPartitionTrees = hasPerPartitionTrees($fileMetricsStore);
	let treeSourcePickedFor = null;
	$: if ($fileMetricsStore && treeSourcePickedFor !== $fileMetricsStore) {
		selectedTreeSource = defaultTreeSource({
			hasPartitionTrees,
			hasUploadedTree: !!hasUploadedTree,
			hasInferredTree: !!hasInferredTree
		});
	}
	$: if ($fileMetricsStore && selectedTreeSource === PARTITION_TREE_SOURCE && !hasPartitionTrees) {
		selectedTreeSource = hasInferredTree ? 'inferred' : hasUploadedTree ? 'uploaded' : 'upload-new';
	}

	// The one tree standing in for the partitioned source wherever a single tree is needed (branch
	// tagging, server runs, methods that take one partition): the neighbor-joining tree of the whole
	// alignment, or failing that the first partition's tree.
	$: singleTreeForPartitions = $treeStore?.nj || $treeStore?.usertree || '';

	// Get tree data based on user's selection
	function getSelectedTreeData() {
		switch (selectedTreeSource) {
			case PARTITION_TREE_SOURCE:
				return singleTreeForPartitions;
			case 'uploaded':
				return $treeStore?.usertree || '';
			case 'inferred':
				return $treeStore?.nj || '';
			case 'upload-new':
				return uploadedTreeFile?.content || $treeStore?.['upload-new'] || '';
			default:
				return '';
		}
	}

	// Reactive mirror of getSelectedTreeData() so the currently-selected tree can be
	// handed to MethodSelector as a prop. This is the tree the user picked in the Tree
	// Source section, so interactive branch tagging happens on the right tree.
	$: selectedTreeNewick = (() => {
		switch (selectedTreeSource) {
			case PARTITION_TREE_SOURCE:
				return singleTreeForPartitions;
			case 'uploaded':
				return $treeStore?.usertree || '';
			case 'inferred':
				return $treeStore?.nj || '';
			case 'upload-new':
				return uploadedTreeFile?.content || $treeStore?.['upload-new'] || '';
			default:
				return '';
		}
	})();

	// Toggle analysis section
	function toggleAnalysisSection() {
		analysisSectionExpanded = !analysisSectionExpanded;
	}
</script>

<div class="analyze-tab">
	<!-- File Indicator (visible when a file is selected) -->
	<FileIndicator />

	<!-- Tree Source Selector -->
	{#if $currentFile}
		<div class="mb-premium-xl">
			<h2 class="mb-premium-md flex items-center text-premium-header font-semibold text-text-rich">
				<TreeDeciduous class="mr-2 h-5 w-5 text-green-600" /> Phylogenetic Tree
			</h2>

			<div
				class="rounded-premium border border-border-platinum bg-white p-premium-lg shadow-premium"
			>
				<TreeSourceSelector
					{hasUploadedTree}
					{hasInferredTree}
					bind:treeSource={selectedTreeSource}
					disabled={false}
					uploadedTreeNewick={$treeStore?.usertree || ''}
					inferredTreeNewick={$treeStore?.nj || ''}
					canonicalFasta={$fileMetricsStore?.canonicalFasta || ''}
					{partitions}
					{hasPartitionTrees}
					on:treeSourceChange={handleTreeSourceChange}
					on:fileUploaded={handleFileUploaded}
				/>
			</div>
		</div>
	{/if}

	<!-- Analysis Section (expanded by default) -->
	<div class="mb-premium-xl rounded-premium border border-border-platinum bg-white shadow-premium">
		<!--
			The whole header row used to be a `<div on:click>`, so a section collapsed with the mouse
			could not be reopened from the keyboard — permanently shut for keyboard users. The
			disclosure is now a real button; the Console button is its SIBLING rather than a child,
			because nested buttons are invalid HTML (which is also why its stopPropagation is gone).
		-->
		<div
			class="flex items-center justify-between rounded-t-premium bg-brand-whisper p-premium-md transition-all duration-premium hover:bg-brand-ghost"
		>
			<button
				type="button"
				data-testid="analysis-section-toggle"
				class="flex flex-1 items-center justify-between rounded-premium-sm text-left focus:outline-none focus:ring-2 focus:ring-brand-royal"
				on:click={toggleAnalysisSection}
				aria-expanded={analysisSectionExpanded}
				aria-controls="analysis-section-body"
			>
				<h2 class="text-premium-header font-semibold text-text-rich">Analysis</h2>
				<ChevronDown
					class="h-6 w-6 text-brand-royal transition-transform duration-premium {analysisSectionExpanded
						? 'rotate-180'
						: ''}"
				/>
			</button>
			{#if $currentFile}
				<button
					on:click={handleToggleStdOut}
					class="ml-premium-md rounded-premium-sm bg-brand-royal px-premium-md py-premium-xs text-premium-meta font-medium text-white transition-all duration-premium hover:bg-brand-deep"
				>
					{isStdOutVisible ? 'Hide Console' : 'Show Console'}
				</button>
			{/if}
		</div>

		{#if analysisSectionExpanded}
			<div id="analysis-section-body" class="p-premium-lg">
				{#if $currentFile}
					<!-- Method Selector (includes timing estimate) -->
					<MethodSelector
						{methodConfig}
						treeNewick={selectedTreeNewick}
						runMethod={enhancedRunMethod}
						on:methodChange={handleMethodChange}
					/>

					<!-- Console output (conditionally shown) -->
					{#if isStdOutVisible}
						<div class="mt-premium-md">
							<h3 class="mb-premium-sm text-premium-title font-semibold text-text-rich">
								Console Output
							</h3>
							<pre
								class="code-output h-48 overflow-auto rounded-premium bg-text-rich p-premium-md text-premium-meta text-white text-opacity-90">{hyphyOut}</pre>
						</div>
					{/if}
				{:else if $persistentFileStore && $persistentFileStore.files && $persistentFileStore.files.length > 0}
					<div
						class="rounded-premium border border-border-platinum bg-brand-whisper p-premium-xl text-center"
					>
						<p class="text-premium-body text-text-slate">
							Select a file from the list to run analyses
						</p>
					</div>
				{:else}
					<div
						class="rounded-premium border border-border-platinum bg-brand-whisper p-premium-xl text-center"
					>
						<p class="text-premium-body text-text-slate">
							Upload a file in the Data tab to run analyses
						</p>
					</div>
				{/if}
			</div>
		{/if}
	</div>

	<!-- Tab Navigation -->
	<TabNavigation {activeTab} {onChange} />
</div>

<style>
	.code-output {
		font-family: monospace;
		font-size: 0.875rem;
		line-height: 1.5;
	}
</style>
