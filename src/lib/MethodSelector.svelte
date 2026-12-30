<!-- src/lib/MethodSelector.svelte -->
<script>
	import { createEventDispatcher, onMount } from 'svelte';
	import { backendConnectivity } from '../stores/backendConnectivity.js';
	import { analysisConfig } from '../stores/analysisConfig.js';
	import { engineStatus } from '../stores/engine.js';
	import { METHOD_ADVANCED_OPTIONS } from './config/methodAdvancedOptions.js';
	import { fileMetricsStore } from '../stores/fileInfo';
	import { treeStore } from '../stores/tree';
	import BranchSelector from './BranchSelector.svelte';
	import RunOutlook from './RunOutlook.svelte';
	import RunStrip from './RunStrip.svelte';
	import { analysisStore } from '../stores/analyses';
	import { currentFile, revalidatingFileId } from '../stores/fileInfo';
	import { treeHasBranchLengths } from './services/prescreen/scope.js';
	import { AlertTriangle, Play, Loader2 } from 'lucide-svelte';
	import { trackEvent } from './utils/analytics.js';
	import {
		countBranchGroups,
		contrastFelHasEnoughGroups,
		contrastFelUntaggedSets
	} from './utils/branchGroupValidation.js';
	import { executionAdvice } from './utils/executionAdvice.js';
	// callModes.js is a leaf (no imports) precisely so this line costs the main chunk nothing but the
	// constants — see the note at the top of that file.
	import { describeCallMode, CALL_DEFAULTS } from './services/axomeme/callModes.js'; // Shared with the Data tab, which needs to turn datareader's gencodeid back into a name.
	import { GENETIC_CODES } from './config/geneticCodes.js';
	import { dataTypeFromFileInfo, methodDataTypeIssue, DATA_TYPE_LABELS } from './utils/dataType.js';

	export let methodConfig;
	export let runMethod = null;
	export let onConfigureMethod = null;
	// The newick of the tree the user picked in AnalyzeTab's Tree Source section. When supplied it
	// wins over the store-order guess below, so interactive branch tagging happens on the tree the
	// user actually chose (uploaded / NJ / upload-new) rather than always the NJ tree.
	export let treeNewick = '';

	const dispatch = createEventDispatcher();

	// Supported methods - easy to update when methods are implemented
	const SUPPORTED_METHODS = [
		'axomeme',
		'b-still',
		'fel',
		'slac',
		'fubar',
		'absrel',
		'bgm',
		'busted',
		'contrast-fel',
		'gard',
		'meme',
		'multi-hit',
		'nrm',
		'prime',
		'relax'
	];

	// Method info with simplified descriptions and runtime estimates
	const METHOD_INFO = {
		axomeme: {
			name: 'AxoMEME',
			fullName: 'AxoMEME 2.0 — neural surrogate for MEME',
			// The MODEL is still under active development, not the integration. That distinction is
			// what the badge is for: a user should know the numbers may move between releases even
			// though the code around them is settled.
			beta: true,
			// Deliberately says PREDICTS. This is a fitted model estimating what MEME would report,
			// not MEME, and the dropdown is the first place a user forms that expectation.
			shortDescription: 'Predict MEME per-site selection in seconds, in your browser',
			supported: true
		},
		'b-still': {
			name: 'B-STILL',
			fullName: 'Bayesian Significance Test of Invariant Low Likelihoods',
			shortDescription:
				'Detect invariant sites via posterior probabilities and Empirical Bayes Factors',
			supported: true
		},
		fel: {
			name: 'FEL',
			fullName: 'Fixed Effects Likelihood',
			shortDescription: 'Detect selection at individual sites',
			supported: true
		},
		meme: {
			name: 'MEME',
			fullName: 'Mixed Effects Model of Evolution',
			shortDescription: 'Detect episodic selection at individual sites',
			supported: true
		},
		slac: {
			name: 'SLAC',
			fullName: 'Single-Likelihood Ancestor Counting',
			shortDescription: 'Fast approximate method for detecting selection',
			supported: true
		},
		fubar: {
			name: 'FUBAR',
			fullName: 'Fast Unconstrained Bayesian AppRoximation',
			shortDescription: 'Bayesian approach to detect selection',
			supported: true
		},
		absrel: {
			name: 'aBSREL',
			fullName: 'adaptive Branch-Site Random Effects Likelihood',
			shortDescription: 'Test for selection on specific branches',
			supported: true
		},
		busted: {
			name: 'BUSTED',
			fullName: 'Branch-site Unrestricted Statistical Test for Episodic Diversification',
			shortDescription: 'Test for gene-wide selection',
			supported: true
		},
		gard: {
			name: 'GARD',
			fullName: 'Genetic Algorithm for Recombination Detection',
			shortDescription: 'Detect recombination breakpoints',
			supported: true
		},
		bgm: {
			name: 'BGM',
			fullName: 'Bayesian Graphical Model',
			shortDescription: 'Detect correlated substitution patterns',
			supported: true
		},
		fade: {
			name: 'FADE',
			fullName: 'FUBAR Approach to Directional Evolution',
			shortDescription: 'Detect directional selection',
			supported: true
		},
		relax: {
			name: 'RELAX',
			fullName: 'Relaxation Test',
			shortDescription: 'Test for relaxed or intensified selection',
			supported: true
		},
		'multi-hit': {
			name: 'MULTI-HIT',
			fullName: 'Multiple Hit Model',
			shortDescription: 'Account for multiple substitutions',
			supported: true
		},
		nrm: {
			name: 'NRM',
			fullName: 'Non-Reversible Model',
			shortDescription: 'Directional evolution analysis',
			supported: true
		},
		prime: {
			name: 'PRIME',
			fullName: 'PRoperty Informed Models of Evolution',
			shortDescription: 'Detect property-dependent selection at individual sites',
			supported: true
		},
		'contrast-fel': {
			name: 'Contrast-FEL',
			fullName: 'Contrast Fixed Effects Likelihood',
			shortDescription: 'Compare selection between groups',
			supported: true
		}
	};

	// State management
	let selectedMethod = null;
	let geneticCode = 'Universal';
	let geneticCodeId = 0; // For matching HyPhy numeric codes
	let executionMode = 'local'; // 'local' or 'backend'
	// Local execution needs the in-browser HyPhy engine, except for AxoMEME, which scores with its
	// own ONNX runtime. When the engine failed to load, Local is switched off for the rest and the
	// default moves to the backend.
	$: engineUnavailable = $engineStatus.status === 'unavailable';
	$: localAvailable = !engineUnavailable || selectedMethod?.toLowerCase() === 'axomeme';
	// Has the user touched the execution-mode radios for the method+file currently on screen? The
	// advice below may move the radio, but only until someone disagrees with it: an estimate is a
	// curve fitted at R² ≈ 0.63, a click is a decision, and the decision wins.
	let executionModeTouched = false;
	let lastAdvisedFor = null;
	let isSubmitting = false; // Track submission state for button feedback

	// WHY THE RUN BUTTON IS BLOCKED, derived from the analysis store rather than a timer.
	//
	// The button used to re-enable on setTimeout(..., 2000) regardless of state, which is what let an
	// impatient second click create a duplicate analysis. The rule below is decided by the code, not
	// by taste:
	//
	//   - Same method already in flight for this file -> block. It is the same run.
	//   - ANY local run in flight, while this one would also run locally -> block. executeWasmAnalysis
	//     mounts a fixed user.nex into one shared Aioli instance and reads
	//     /shared/data/user.nex.{METHOD}.json, so two concurrent local runs corrupt each other and
	//     produce silently wrong results. A warning would be wrong here: clicking through it is
	//     exactly the case that must not happen.
	//   - A server run while another server run is in flight -> allowed. Distinct jobIds; running FEL
	//     and MEME together is routine.
	$: liveRuns = ($analysisStore.analyses ?? []).filter(
		(a) =>
			a.method !== 'datareader' &&
			!['completed', 'error', 'cancelled', 'interrupted', 'connection_lost'].includes(a.status)
	);
	$: sameMethodRunning = liveRuns.some(
		(a) => a.method?.toLowerCase() === selectedMethod?.toLowerCase()
	);
	$: localRunInFlight = liveRuns.some((a) => a.metadata?.executionMode !== 'backend');
	$: wouldRunLocally = executionMode !== 'backend';
	//   - The current file is being re-read after an alignment edit -> block. This one is not in
	//     liveRuns: MethodSelector filters datareader out of it (a file's own validation must never
	//     look like a running analysis), so the re-read is invisible here without its own flag. For
	//     the seconds it takes, fileMetricsStore is null and canonicalFasta does not exist, so a Run
	//     started now would submit the user's original blob — the alignment they just edited away.
	$: revalidatingThisFile =
		Boolean($revalidatingFileId) && $revalidatingFileId === $currentFile?.id;
	// Backend selected and unreachable, with no local engine to fall back on: nothing could run.
	$: noRunPath = executionMode === 'backend' && !$backendConnectivity.isConnected;
	$: runBlockedReason = revalidatingThisFile
		? 'Re-checking your edited alignment…'
		: sameMethodRunning
			? `${selectedMethod?.toUpperCase()} is already running on this file`
			: localRunInFlight && wouldRunLocally
				? 'Another analysis is running in this tab — only one can run here at a time'
				: null;

	// Method-specific advanced options state
	let methodOptions = {};

	// SURVIVING A TAB SWITCH.
	//
	// This component is mounted inside {#if activeTab === 'analyze'} in +page.svelte, so Svelte
	// destroys it — and every local below — the moment the user looks at Results. The five values are
	// kept as plain locals because ~60 references and two bind:value depend on them; they are hydrated
	// from the store here and mirrored back on every change.
	//
	// Hydration happens in onMount rather than at declaration ON PURPOSE. The reactive block that
	// initialises a method's option bag is gated on the bag being ABSENT
	// (`if (selectedMethod && !methodOptions[selectedMethod])`) because initializeMethodOptions
	// overwrites it wholesale with defaults. Restoring before that block first runs is what lets the
	// restored options survive it. Keep that gate.
	let restoredNotice = null;
	let hydrated = false;

	onMount(() => {
		const saved = analysisConfig.current();
		if (saved.selectedMethod) selectedMethod = saved.selectedMethod;
		if (saved.geneticCode) geneticCode = saved.geneticCode;
		if (Number.isFinite(saved.geneticCodeId)) geneticCodeId = saved.geneticCodeId;
		// Restoring 'backend' onto a session where the server is unreachable would arm a run that
		// fails at submission. Clamp it; the radio is still there for the user to change back.
		if (saved.executionMode) {
			executionMode =
				saved.executionMode === 'backend' && !$backendConnectivity?.isConnected
					? 'local'
					: saved.executionMode;
		}
		if (saved.methodOptions) methodOptions = { ...saved.methodOptions };

		if (saved.restoredFromAnalysisId && saved.selectedMethod) {
			// AxoMEME records carry no arguments at all, so there is nothing to claim was restored.
			// Say what is true and no more.
			restoredNotice = saved.restoredSummary
				? `Restored your ${saved.selectedMethod.toUpperCase()} settings — ${saved.restoredSummary}.`
				: `Selected ${saved.selectedMethod.toUpperCase()}.`;
		}

		// Announce a restore once, not on every subsequent tab switch.
		analysisConfig.update((state) => ({ ...state, restoredFromAnalysisId: null }));
		hydrated = true;
	});

	// Mirror back. One assignment, so the store can never hold half a configuration.
	//
	// Gated on `hydrated` because reactive statements run during the FIRST render, before onMount:
	// ungated, this would write the component's blank defaults over the very state it is about to
	// read back, and the feature would silently do nothing.
	$: if (hydrated) {
		analysisConfig.update((state) => ({
			...state,
			selectedMethod,
			geneticCode,
			geneticCodeId,
			executionMode,
			methodOptions
		}));
	}

	// Tree data from store (auto-subscription; Svelte cleans it up on destroy)
	$: trees = $treeStore;

	// Get tree data for interactive selection. Respect the user's Tree Source choice (passed down as
	// treeNewick from AnalyzeTab) first; only fall back to the store-order guess when no explicit
	// selection reached us, so tagging always happens on the tree the user is actually looking at.
	$: selectedTreeData = treeNewick || trees.nj || trees.usertree || trees.inferredNewick || '';

	// A human label for the tree currently on screen for tagging, so the user can confirm they are
	// tagging the tree they selected in the Tree Source section rather than some default.
	$: selectedTreeLabel =
		selectedTreeData && selectedTreeData === trees['upload-new']
			? 'uploaded tree'
			: selectedTreeData && selectedTreeData === trees.usertree
				? 'tree from your file'
				: selectedTreeData && selectedTreeData === trees.nj
					? 'inferred neighbor-joining tree'
					: 'selected tree';

	// Get available methods sorted by recommendation
	$: availableMethods = Object.entries(methodConfig)
		.map(([key, method]) => ({
			id: key,
			info: getMethodInfo(key),
			config: method
		}))
		.sort((a, b) => {
			// Prioritize commonly used methods
			const priority = ['fel', 'meme', 'slac', 'fubar'];
			const aIndex = priority.indexOf(a.id);
			const bIndex = priority.indexOf(b.id);
			if (aIndex !== -1 && bIndex === -1) return -1;
			if (aIndex === -1 && bIndex !== -1) return 1;
			if (aIndex !== -1 && bIndex !== -1) return aIndex - bIndex;
			return a.info.name.localeCompare(b.info.name);
		});

	// Get current method details
	$: currentMethod = selectedMethod ? availableMethods.find((m) => m.id === selectedMethod) : null;

	/**
	 * A method that runs only in this tab, with no HyPhy binary and no server job behind it.
	 *
	 * Two controls are suppressed for these, and in both cases the reason is the same: the control
	 * would imply a capability the method does not have.
	 *   - EXECUTION MODE. There is no server-side AxoMEME. Offering "Backend Server" would either be
	 *     silently ignored or would route to a socket with no handler.
	 *   - GENETIC CODE. The model's tokenizer bakes in the universal table (its GENETIC_CODE is a
	 *     hard-coded literal), so a user's choice cannot reach it. It currently defaults to Universal,
	 *     which is right, so the control looks harmless -- but changing it would do nothing and say
	 *     nothing, which is the worst of the three options.
	 */
	$: browserOnly = Boolean(currentMethod?.config?.browserOnly);
	// Separate from browserOnly on purpose. AxoMEME now HAS a server-side implementation, so the
	// execution-mode toggle applies to it -- but neither implementation can honour a genetic code,
	// because the model's tokenizer bakes in the universal table and the server descriptor hardcodes
	// it. Conflating "runs only in the browser" with "has no genetic code" meant enabling the first
	// would silently have re-enabled a control that reaches nothing.
	$: noGeneticCode = Boolean(
		currentMethod?.config?.noGeneticCode || currentMethod?.config?.browserOnly
	);

	// What the file on screen was read as (codon, non-coding nucleotide or protein), taken from the
	// datareader result that is stored with it. It decides which methods can run and whether a
	// genetic code applies at all. Null until a file has been read.
	$: fileDataType = dataTypeFromFileInfo($fileMetricsStore?.FILE_INFO);
	// The code the file was read under. Null with no file, which methodDataTypeIssue treats as "nothing
	// to contradict yet". AxoMEME is unavailable for any non-Universal code (its tokenizer and model
	// are Universal-only); the dropdown option, the warning and the Run button all follow from this.
	$: fileGeneticCodeId =
		$fileMetricsStore?.FILE_INFO == null
			? null
			: Number($fileMetricsStore.FILE_INFO.gencodeid ?? 0);
	$: dataTypeIssue = methodDataTypeIssue(selectedMethod, fileDataType, fileGeneticCodeId);
	$: genCodeNotApplicable = fileDataType !== null && fileDataType !== 'codon';
	// Keep the reported mode honest for analytics and the run-started toast — but REMEMBER what the
	// user chose and give it back.
	//
	// This used to assign `executionMode = 'local'` with no restore. Picking Backend Server for FEL,
	// then browsing to AxoMEME, then returning to FEL left the radio on Local and silently ran the
	// next analysis through WASM instead of the server — which for a large dataset is the whole reason
	// the server exists. Nothing told the user their choice had been discarded.
	let executionModeBeforeBrowserOnly = null;
	$: if (browserOnly) {
		if (executionMode !== 'local') {
			executionModeBeforeBrowserOnly = executionMode;
			executionMode = 'local';
		}
	} else if (executionModeBeforeBrowserOnly) {
		executionMode = executionModeBeforeBrowserOnly;
		executionModeBeforeBrowserOnly = null;
	}

	// WHERE THIS RUN SHOULD GO, and why the default is no longer always Local.
	//
	// executionMode was hard-coded to 'local' and nothing ever moved it, including for datasets this
	// app's own estimator calls Very Slow: BGM on 20x255 reads "~2h 15m" in the panel three rows below
	// these radios while Local sits selected, and a local run dies with the tab. The advice comes from
	// the same estimator the panel prints, so the two can never contradict each other.
	//
	// The counts are read WITHOUT AnalysisTimingEstimate's `|| 10` / `|| 1000` fallbacks. Those exist
	// so the panel can show its shape before a file is parsed; borrowing them here would let a
	// fabricated dataset move a radio with nothing loaded.
	$: seqCount = $fileMetricsStore?.FILE_INFO?.sequences ?? $currentFile?.sequences ?? 0;
	$: siteCount = $fileMetricsStore?.FILE_INFO?.sites ?? $currentFile?.sites ?? 0;
	$: advice = executionAdvice({
		method: selectedMethod,
		sequences: seqCount,
		sites: siteCount,
		methodOptions: methodOptions[selectedMethod] || {},
		serverConnected: $backendConnectivity.isConnected
	});

	// A different method, or a different file, is a different question — so the advice gets to answer
	// it again. Within one method+file, a click is final.
	$: adviceKey = `${selectedMethod ?? ''}|${$currentFile?.id ?? ''}`;
	$: if (adviceKey !== lastAdvisedFor) {
		lastAdvisedFor = adviceKey;
		executionModeTouched = false;
	}

	// ORDERED AFTER the browserOnly restore above, deliberately. Both write executionMode; if a
	// browser-only method ever returns, the restore must have the last word or the two ping-pong.
	$: if (!executionModeTouched && advice.recommend === 'backend' && executionMode !== 'backend') {
		executionMode = 'backend';
	}
	// Safety rail, and it fixes something older than the advice: pick Backend, lose the socket, and
	// the radio greys out while executionMode stays 'backend' — the run then throws "Backend server is
	// not connected" (AnalyzeTab.svelte:215-217) with a disabled radio still claiming to be selected.
	$: if (!$backendConnectivity.isConnected && executionMode === 'backend' && localAvailable) {
		executionMode = 'local';
	}
	// The mirror rail: with no local engine, Local must not stay selected. This runs after the one
	// above on purpose, so with neither engine nor server the radio rests on Backend, where the
	// "Server unavailable" message and the disabled Run button explain what is wrong.
	$: if (!localAvailable && executionMode !== 'backend') {
		executionMode = 'backend';
	}
	// Only true while the recommendation is actually in force. The advice sentence itself never claims
	// which radio is selected, because the user may have clicked Local a second ago.
	$: autoSelectedBackend =
		advice.recommend === 'backend' && !executionModeTouched && executionMode === 'backend';

	// Get current method's advanced options
	$: currentMethodOptions = selectedMethod
		? METHOD_ADVANCED_OPTIONS[selectedMethod.toLowerCase()] || {}
		: {};

	// Initialize method options when method changes (must run before renderableAdvancedOptions)
	$: if (selectedMethod && !methodOptions[selectedMethod]) {
		initializeMethodOptions(selectedMethod);
	}

	// Track method selection for analytics
	let lastTrackedMethod = null;
	$: if (selectedMethod && selectedMethod !== lastTrackedMethod) {
		lastTrackedMethod = selectedMethod;
		trackEvent('method-selected', { method: selectedMethod });
	}

	// Auto-detect data type from uploaded file for GARD
	$: if (
		$fileMetricsStore?.FILE_INFO?.gencodeid !== undefined &&
		selectedMethod?.toLowerCase() === 'gard' &&
		methodOptions[selectedMethod]
	) {
		const gencodeid = $fileMetricsStore.FILE_INFO.gencodeid;
		const detectedType = gencodeid === -2 ? 'protein' : gencodeid === -1 ? 'nucleotide' : 'codon';
		if (methodOptions[selectedMethod].datatype !== detectedType) {
			methodOptions[selectedMethod].datatype = detectedType;
			methodOptions = { ...methodOptions };
		}
	}

	// When GARD datatype changes, ensure model is compatible
	$: if (selectedMethod?.toLowerCase() === 'gard' && methodOptions[selectedMethod]) {
		const dt = methodOptions[selectedMethod].datatype;
		const modelConfig = METHOD_ADVANCED_OPTIONS.gard.model;
		const validModels = modelConfig.filteredOptions?.[dt];
		const currentModel = methodOptions[selectedMethod].model;
		if (validModels && !validModels.includes(currentModel)) {
			methodOptions[selectedMethod].model = modelConfig.filteredDefaults?.[dt] || validModels[0];
			methodOptions = { ...methodOptions };
		}
	}

	// Pre-computed renderable options array (excludes interactive-tree)
	$: renderableAdvancedOptions =
		selectedMethod && methodOptions[selectedMethod]
			? Object.entries(currentMethodOptions)
					.filter(([_, c]) => c.type !== 'interactive-tree')
					.map(([key, config]) => {
						const isEnabled =
							!config.dependsOn ||
							(methodOptions[selectedMethod] &&
								config.enabledWhen &&
								config.enabledWhen.includes(methodOptions[selectedMethod][config.dependsOn]));

						// Resolve filtered options for selects constrained by another option
						let effectiveConfig = config;
						if (config.filteredOptionsBy && config.filteredOptions) {
							const controllerValue = methodOptions[selectedMethod][config.filteredOptionsBy];
							const filtered = config.filteredOptions[controllerValue];
							if (filtered) {
								effectiveConfig = { ...config, options: filtered };
							}
						}

						return { key, config: effectiveConfig, isEnabled };
					})
			: [];

	// Update genetic code ID when name changes. The selector's VALUE is HyPhy's own identifier
	// (what the browser path passes to --code); the id is what the server path and the codon
	// validator use. Both come from the same row, so they cannot disagree.
	$: {
		const codeEntry = GENETIC_CODES.find((code) => code.hyphy === geneticCode);
		if (codeEntry) {
			geneticCodeId = codeEntry.id;
		}
	}

	// Dispatch method changes for parent components (like timing estimates)
	$: if (selectedMethod || geneticCode || methodOptions || executionMode) {
		dispatch('methodChange', {
			method: selectedMethod,
			options: selectedMethod ? methodOptions[selectedMethod] : {},
			geneticCode,
			geneticCodeId,
			executionMode
		});
	}

	// RELAX branch validation - requires TEST and REFERENCE branches to be tagged.
	//
	// Read through methodOptions[selectedMethod], NOT methodOptions.relax: this map is keyed by the
	// method string exactly as the dropdown supplies it ('RELAX'), which initializeMethodOptions and
	// handleBranchSelectionChange both use. The lowercase lookup was always undefined, so
	// relaxHasTestBranches was permanently false and RELAX's Run button could never be enabled no
	// matter what the user tagged. contrastFelBranchesValid below already uses the indexed form.
	$: relaxOptions = selectedMethod ? methodOptions?.[selectedMethod] : null;
	$: relaxHasTestBranches =
		selectedMethod?.toLowerCase() === 'relax' && relaxOptions?.interactiveTree?.includes('{TEST}');
	$: relaxHasReferenceBranches =
		selectedMethod?.toLowerCase() === 'relax' &&
		(relaxOptions?.interactiveTree?.includes('{REFERENCE}') ||
			relaxOptions?.referenceBranches === 'All');
	$: relaxBranchesValid =
		selectedMethod?.toLowerCase() !== 'relax' ||
		(relaxHasTestBranches && relaxHasReferenceBranches);

	// Contrast-FEL branch validation - compares two or more groups, so at least two
	// distinct branch groups must be defined before submission. A single group core-dumps
	// downstream in HyPhy (subtracting an empty matrix from the rate matrix), so gate it here.
	//   - Interactive mode: count distinct groups tagged on the tree (selectionSetCount).
	//   - Custom mode: require the first two branch-set text fields to be non-empty.
	//
	// Every branch set that will be requested must also be tagged on at least one branch of the tree
	// that will be submitted. The set NAMES exist as soon as the selector opens (Set1, Set2), so
	// counting names alone lets through a tree where only one of them was ever used, and HyPhy then
	// stops on the empty set after the job has been queued.
	$: contrastFelMissingSets =
		selectedMethod?.toLowerCase() === 'contrast-fel'
			? contrastFelUntaggedSets(methodOptions?.[selectedMethod] || {}, selectedTreeData)
			: [];
	$: contrastFelEnoughGroups =
		selectedMethod?.toLowerCase() !== 'contrast-fel' ||
		contrastFelHasEnoughGroups(methodOptions?.[selectedMethod] || {});
	$: contrastFelBranchesValid = contrastFelEnoughGroups && contrastFelMissingSets.length === 0;

	// Update a single method option (avoids bind:value inside {#each} which breaks in Svelte 5.23+)
	function updateMethodOption(key, value) {
		if (selectedMethod && methodOptions[selectedMethod]) {
			methodOptions[selectedMethod][key] = value;
			methodOptions = { ...methodOptions };
		}
	}

	// Initialize default values for a method's options
	function initializeMethodOptions(method) {
		const options = METHOD_ADVANCED_OPTIONS[method.toLowerCase()];
		if (options) {
			methodOptions[method] = {};
			for (const [key, config] of Object.entries(options)) {
				methodOptions[method][key] = config.default;
			}
			methodOptions = { ...methodOptions }; // Trigger reactivity
		}
	}

	// Which tree RunOutlook's MEME estimate should read depth from. Prefer the user's own tree, but
	// only while its branch lengths are usable: a NEXUS upload often carries a topology-only tree
	// alongside an inferred NJ tree that does have lengths, and depth is the whole point of the
	// estimate. The source travels with it so the estimate can disclose that NJ lengths are
	// nucleotide distances rather than the codon-model lengths MEME fits.
	// Only for a mounted RunOutlook. pickOutlookTree runs treeHasBranchLengths over the newick on every
	// tree-store update, which is wasted work when the panel is suppressed.
	$: outlookTree = browserOnly ? { newick: '', source: 'unknown' } : pickOutlookTree($treeStore);

	function pickOutlookTree(store) {
		const user = store?.usertree || '';
		const nj = store?.nj || '';
		if (treeHasBranchLengths(user)) return { newick: user, source: 'user' };
		if (treeHasBranchLengths(nj)) return { newick: nj, source: 'nj' };
		// Neither is usable; hand over whatever exists so the estimate can say why, not nothing.
		return { newick: user || nj, source: user ? 'user' : nj ? 'nj' : 'unknown' };
	}

	// Get method info helper
	function getMethodInfo(key) {
		return (
			METHOD_INFO[key.toLowerCase()] || {
				name: key.toUpperCase(),
				fullName: key,
				shortDescription: '',
				supported: false
			}
		);
	}

	// Run analysis
	function runAnalysis() {
		// Safety net: never submit Contrast-FEL with fewer than two branch groups —
		// the button is also disabled in this state, but guard the handler directly too.
		if (selectedMethod?.toLowerCase() === 'contrast-fel' && !contrastFelBranchesValid) {
			console.warn(
				'🚫 METHODSELECTOR - Blocked Contrast-FEL submission: needs at least two branch groups, each with a tagged branch'
			);
			return;
		}

		if (selectedMethod && runMethod && !isSubmitting) {
			isSubmitting = true;

			const analysisConfig = {
				method: selectedMethod,
				geneticCode,
				geneticCodeId,
				executionMode,
				...(methodOptions[selectedMethod] || {})
			};
			console.log(`🚀 METHODSELECTOR DEBUG - Running analysis with config:`, analysisConfig);
			console.log(
				`🚀 METHODSELECTOR DEBUG - methodOptions[${selectedMethod}]:`,
				methodOptions[selectedMethod]
			);
			console.log(
				`🚀 METHODSELECTOR DEBUG - branchSet1: "${analysisConfig.branchSet1}", branchSet2: "${analysisConfig.branchSet2}"`
			);
			runMethod(selectedMethod, analysisConfig);

			// The button used to re-enable on a bare 2-second timer, regardless of whether anything
			// had started. That timer WAS the duplicate-run bug: the impatient second click was
			// accepted and created a second analysis, and in local mode both runs mount the same
			// user.nex into one shared Aioli instance and read the same output path, so they corrupt
			// each other silently. Release on the submission settling instead.
			isSubmitting = false;
		}
	}

	// getSmartDefault(fileSequenceCount > 1000 ? 'backend' : 'local') used to live here. It was never
	// called by anything, and a second, contradicting threshold — sequence count alone, ignoring
	// sites and the method — would now disagree with executionAdvice() on exactly the datasets this
	// panel is about (BGM on 20 sequences is hours; FEL on 900 is not).

	// Handle branch selection from interactive tree
	function handleBranchSelectionChange(event) {
		console.log('🌳🔥 METHODSELECTOR EVENT FIRED! Branch selection changed:', event.detail);
		console.log('🌳🔥 METHODSELECTOR - selectedMethod:', selectedMethod);
		console.log('🌳🔥 METHODSELECTOR - methodOptions exist:', !!methodOptions[selectedMethod]);

		if (selectedMethod && methodOptions[selectedMethod]) {
			const { taggedNewick, selectedBranches, count, selectionSets, mode } = event.detail;
			console.log('🌳🔥 METHODSELECTOR - Setting interactive tree:', {
				taggedNewick: taggedNewick || '',
				selectedBranches: selectedBranches || [],
				count: count || 0,
				taggedTreeLength: (taggedNewick || '').length,
				hasFgTags: (taggedNewick || '').includes('{fg}'),
				selectionSets: selectionSets || [],
				mode: mode || 'single-set'
			});
			methodOptions[selectedMethod].interactiveTree = taggedNewick || '';
			methodOptions[selectedMethod].selectedBranchCount = count || 0;
			methodOptions[selectedMethod].selectedBranchNames = selectedBranches || [];

			// Track the number of distinct, non-empty branch groups tagged on the tree.
			// Contrast-FEL requires >= 2 to be a valid comparison (see contrastFelBranchesValid).
			methodOptions[selectedMethod].selectionSetCount = countBranchGroups(selectionSets);

			// For Contrast-FEL multi-set mode, use the actual set names as branch-set parameters
			console.log('🌳🔥 METHODSELECTOR - Checking Contrast-FEL conditions:', {
				selectedMethod: selectedMethod,
				selectedMethodLower: selectedMethod?.toLowerCase(),
				isContrastFel: selectedMethod?.toLowerCase() === 'contrast-fel',
				mode: mode,
				isMultiSet: mode === 'multi-set',
				selectionSets: selectionSets,
				selectionSetsLength: selectionSets?.length
			});
			if (
				selectedMethod?.toLowerCase() === 'contrast-fel' &&
				mode === 'multi-set' &&
				selectionSets &&
				selectionSets.length >= 2
			) {
				console.log('🌳🔥 METHODSELECTOR - Setting Contrast-FEL branch sets:', selectionSets);
				methodOptions[selectedMethod].branchSet1 = selectionSets[0];
				methodOptions[selectedMethod].branchSet2 = selectionSets[1];
			}

			// For RELAX multi-set mode, use TEST and REFERENCE sets
			if (
				selectedMethod?.toLowerCase() === 'relax' &&
				mode === 'multi-set' &&
				selectionSets &&
				selectionSets.length >= 2
			) {
				console.log('🌳🔥 METHODSELECTOR - Setting RELAX branch sets:', selectionSets);
				methodOptions[selectedMethod].testBranches = selectionSets[0];
				methodOptions[selectedMethod].referenceBranches = selectionSets[1];
			}

			methodOptions = { ...methodOptions }; // Trigger reactivity
			console.log(
				'🌳🔥 METHODSELECTOR - Updated methodOptions[' + selectedMethod + ']:',
				methodOptions[selectedMethod]
			);
			console.log(
				'🌳🔥 METHODSELECTOR - Stored interactiveTree length:',
				methodOptions[selectedMethod].interactiveTree.length
			);
			console.log(
				'🌳🔥 METHODSELECTOR - Stored interactiveTree has {fg}:',
				methodOptions[selectedMethod].interactiveTree.includes('{fg}')
			);
		} else {
			console.log('🌳🔥 METHODSELECTOR - Missing selectedMethod or methodOptions');
		}
	}
</script>

<div class="method-selector">
	<!-- Unified Interface Container -->
	<div class="interface-container">
		<!-- Method Selection Row -->
		<div class="method-selection">
			<select bind:value={selectedMethod} class="method-dropdown" data-testid="method-dropdown">
				<option value={null}>Select an analysis method</option>
				{#each availableMethods as method}
					<option
						value={method.id}
						disabled={!method.info.supported ||
							Boolean(methodDataTypeIssue(method.id, fileDataType, fileGeneticCodeId))}
					>
						{method.info.name} - {method.info.fullName}
						{#if method.info.beta}(Beta){/if}
						{#if !method.info.supported}(Coming Soon){:else if methodDataTypeIssue(method.id, fileDataType, fileGeneticCodeId)}{#if fileDataType === 'codon'}(Universal
								genetic code only){:else}(not available for {DATA_TYPE_LABELS[fileDataType]} data){/if}{/if}
					</option>
				{/each}
			</select>
		</div>

		<!-- What a Re-run actually brought back. Built from the restored values, never from a fixed
		     field list, so it cannot claim to have restored something it did not. -->
		{#if restoredNotice}
			<div class="restored-notice" data-testid="restored-settings-notice">
				<span>{restoredNotice}</span>
				<button
					type="button"
					class="restored-dismiss"
					aria-label="Dismiss"
					on:click={() => (restoredNotice = null)}>×</button
				>
			</div>
		{/if}

		<!-- Method Description -->
		{#if currentMethod}
			<div class="method-description">
				{currentMethod.info.shortDescription}
				{#if currentMethod.info.beta}
					<div
						class="beta-badge"
						title="The underlying model is still under active development; results may change between releases."
					>
						<span class="badge-text">Beta</span>
					</div>
				{/if}
				{#if !currentMethod.info.supported}
					<div class="coming-soon-badge">
						<span class="badge-text">Coming Soon</span>
					</div>
				{/if}
			</div>
		{/if}

		<!-- Execution Mode Selection -->
		{#if selectedMethod && currentMethod?.info.supported && browserOnly}
			<div class="execution-mode-section">
				<h4 class="execution-mode-title">Execution Mode</h4>
				<p class="browser-only-note">
					Runs in your browser. There is no server-side version of this method, so there is nothing
					to choose. The first run downloads about 17 MB of model and runtime; after that scoring
					takes a few seconds, and the page is briefly unresponsive while the tree embedding is
					computed.
				</p>
			</div>
		{:else if selectedMethod && currentMethod?.info.supported}
			<div class="execution-mode-section">
				<h4 class="execution-mode-title">Execution Mode</h4>
				<div class="execution-mode-options">
					<label class="execution-mode-option">
						<input
							type="radio"
							bind:group={executionMode}
							value="local"
							class="execution-mode-radio"
							disabled={!localAvailable}
							on:change={() => (executionModeTouched = true)}
						/>
						<div class="execution-mode-content">
							<div class="execution-mode-name">Local (Browser)</div>
							<!-- "Fast • Small datasets" was a claim about the dataset the app had already
							     measured and disagreed with. Where there is a fitted equation, say the number;
							     where there is not, say the consequence, which is true either way. -->
							<div class="execution-mode-desc">
								{#if !localAvailable}
									Unavailable: the in-browser engine did not load
								{:else}
									{advice.local
										? `${advice.local.description} in this tab`
										: 'Runs in this tab — it must stay open'}
								{/if}
							</div>
						</div>
					</label>
					<label class="execution-mode-option">
						<input
							type="radio"
							bind:group={executionMode}
							value="backend"
							class="execution-mode-radio"
							disabled={!$backendConnectivity.isConnected}
							on:change={() => (executionModeTouched = true)}
						/>
						<div class="execution-mode-content">
							<div class="execution-mode-name">Backend Server</div>
							<div class="execution-mode-desc">
								{#if $backendConnectivity.isConnected}
									{advice.server
										? `${advice.server.description} on the server`
										: 'Runs on the server — you can close the tab'}
								{:else}
									Server unavailable
								{/if}
							</div>
						</div>
					</label>
				</div>
				{#if !localAvailable}
					<p class="execution-mode-advice" data-testid="local-unavailable-notice">
						Local execution is off: {$engineStatus.reason}
						{#if $backendConnectivity.isConnected}Runs go to the backend server.{/if}
					</p>
				{/if}
				{#if $backendConnectivity.isConnected && advice.advice}
					<p class="execution-mode-advice" data-testid="execution-mode-advice">
						{advice.advice}{#if autoSelectedBackend}
							The server is selected; choose Local to run it here anyway.{/if}
					</p>
				{/if}
				{#if !$backendConnectivity.isConnected}
					<div class="backend-status-warning">
						<AlertTriangle class="warning-icon" />
						<!-- The slow-run sentence extends the existing warning rather than opening a second,
						     competing box next to it. The two branches are mutually exclusive, so the testid
						     stays unique on the page. -->
						<div class="warning-lines">
							{#if localAvailable}
								<span>Server temporarily unavailable. Please use Local mode.</span>
							{:else}
								<span data-testid="no-run-path"
									>Server temporarily unavailable, and Local execution is unavailable too. You can
									keep working with your data and run once the server is back.</span
								>
							{/if}
							{#if advice.advice}
								<p class="execution-mode-advice" data-testid="execution-mode-advice">
									{advice.advice}
								</p>
							{/if}
						</div>
					</div>
				{/if}
			</div>
		{/if}

		<!-- What we can say before the run: runtime, plus the MEME outcome estimate.
		     Its own condition rather than nested inside the execution-mode branch. It used to live in
		     there, so making AxoMEME browser-only silently removed the whole panel as a side effect of
		     which branch the div sat in. Browser-only methods are excluded DELIBERATELY: RunOutlook's
		     runtime model is built for HyPhy analyses and has nothing to say about a fixed neural model,
		     so it would render an empty "Runtime" row. Their cost is stated in the note above instead,
		     where the actual numbers are known. -->
		{#if selectedMethod && currentMethod?.info.supported && !browserOnly}
			<div class="mt-3">
				<RunOutlook
					method={selectedMethod}
					methodOptions={methodOptions[selectedMethod] || {}}
					{geneticCode}
					executionMode={executionMode === 'local' ? 'wasm' : 'backend'}
					alignment={$fileMetricsStore?.canonicalFasta || ''}
					tree={outlookTree.newick}
					treeSource={outlookTree.source}
				/>
			</div>
		{/if}

		<!-- Options Container -->
		{#if selectedMethod}
			<div class="options-container">
				<!-- Essential Options -->
				<div class="essential-options">
					<div class="options-header">
						<span class="options-label">Essential</span>
					</div>

					{#if genCodeNotApplicable}
						<p class="browser-only-note" data-testid="genetic-code-not-applicable">
							This file was read as {DATA_TYPE_LABELS[fileDataType]} data, so no genetic code applies.
						</p>
					{:else if noGeneticCode}
						<p class="browser-only-note">
							This model reads the standard genetic code. It cannot be changed for this method, in
							the browser or on the server.
						</p>
					{:else}
						<div class="option-group">
							<label class="option-label">
								Genetic Code:
								<select bind:value={geneticCode} class="option-select">
									{#each GENETIC_CODES as code}
										<!-- value is HyPhy's own identifier, label is ours: the value is
										     passed verbatim to `hyphy --code`, so it is not free text. -->
										<option value={code.hyphy}>{code.label}</option>
									{/each}
								</select>
							</label>
						</div>
					{/if}
				</div>

				<!-- Divider -->
				<div class="options-divider"></div>

				<!-- Advanced Options -->
				<div class="advanced-options">
					<div class="options-header">
						<span class="options-label">Advanced</span>
					</div>

					<div class="advanced-content">
						{#if renderableAdvancedOptions.length > 0}
							{#each renderableAdvancedOptions as opt}
								<div class="option-group" class:disabled={!opt.isEnabled}>
									{#if opt.config.type === 'number'}
										<label class="option-label">
											{opt.config.label}:
											<input
												type="number"
												value={methodOptions[selectedMethod]?.[opt.key]}
												on:input={(e) => updateMethodOption(opt.key, +e.target.value)}
												min={opt.config.min || 0}
												max={opt.config.max || 1000}
												step={opt.config.step || 1}
												class="option-input"
												disabled={!opt.isEnabled}
											/>
										</label>
									{:else if opt.config.type === 'boolean'}
										<label class="option-checkbox">
											<input
												type="checkbox"
												checked={methodOptions[selectedMethod]?.[opt.key]}
												on:change={(e) => updateMethodOption(opt.key, e.target.checked)}
												disabled={!opt.isEnabled}
											/>
											{opt.config.label}
										</label>
									{:else if opt.config.type === 'select'}
										<label class="option-label">
											{opt.config.label}:
											<select
												value={methodOptions[selectedMethod]?.[opt.key]}
												on:change={(e) => updateMethodOption(opt.key, e.target.value)}
												class="option-select"
												disabled={!opt.isEnabled}
											>
												{#each opt.config.options as option}
													{#if typeof option === 'object'}
														<option value={option.value} disabled={option.disabled}
															>{option.label || option.value}</option
														>
													{:else}
														<option value={option}>{option}</option>
													{/if}
												{/each}
											</select>
										</label>
									{:else if opt.config.type === 'text'}
										<label class="option-label">
											{opt.config.label}:
											<input
												type="text"
												value={methodOptions[selectedMethod]?.[opt.key]}
												on:input={(e) => updateMethodOption(opt.key, e.target.value)}
												placeholder={opt.config.placeholder || ''}
												class="option-input"
												disabled={!opt.isEnabled}
											/>
										</label>
									{/if}

									{#if opt.config.description}
										<div class="option-description">
											{opt.config.description}
										</div>
									{/if}
								</div>
							{/each}
							<!-- What the SELECTED mode will actually do, which the option renderer above cannot
							     say: it prints one static `config.description` for all three modes, and the
							     consequence that matters here is specific to one of them. percentile always
							     calls a fixed share of the variable sites, whether or not any site is under
							     selection — the results table says so afterwards ("Top 2%"), and before the run
							     nothing did. -->
							{#if selectedMethod?.toLowerCase() === 'axomeme'}
								<p class="call-mode-consequence" data-testid="axomeme-call-consequence">
									{describeCallMode(methodOptions[selectedMethod]?.callMode ?? CALL_DEFAULTS.mode)}
								</p>
							{/if}
						{:else}
							<div class="no-options">
								<span class="no-options-text">This method uses default parameters</span>
							</div>
						{/if}
					</div>
				</div>
			</div>
		{/if}

		<!-- Interactive Tree Section (shown only when Interactive branch selection is enabled) -->
		{#if selectedMethod && methodOptions[selectedMethod] && methodOptions[selectedMethod].branchesToTest === 'Interactive'}
			<div class="interactive-tree-section">
				<div class="tree-section-header">
					{#if selectedMethod?.toLowerCase() === 'contrast-fel'}
						<h4 class="tree-section-title">Interactive Branch Set Selection</h4>
						<p class="tree-section-description">
							Click on tree branches to assign them to different <strong>branch sets</strong> for comparison.
							Use the dropdown menu on nodes to assign branches to Set 1, Set 2, or Set 3.
						</p>
					{:else if selectedMethod?.toLowerCase() === 'relax'}
						<h4 class="tree-section-title">Interactive TEST and REFERENCE Branch Selection</h4>
						<p class="tree-section-description">
							Click on tree branches to assign them to <strong>TEST</strong> or
							<strong>REFERENCE</strong> branch sets. RELAX compares selection pressures between these
							two sets to detect relaxation or intensification of selection.
						</p>
					{:else}
						<h4 class="tree-section-title">Interactive Foreground Branch Selection</h4>
						<p class="tree-section-description">
							Click on tree branches to select them as <strong>foreground branches</strong> for
							testing. All other branches will be treated as <strong>background branches</strong>.
							Use the dropdown menu on nodes for additional options.
						</p>
					{/if}
				</div>

				{#if selectedTreeData}
					<p class="tagging-tree-label" data-testid="tagging-tree-label">
						Tagging branches on the <strong>{selectedTreeLabel}</strong>.
					</p>
					<div class="tree-selector-wrapper">
						{#key `${selectedMethod}|${selectedTreeData}`}
							<!-- Keyed on method AND the selected tree's newick: switching the Tree Source
							     in AnalyzeTab remounts BranchSelector so tags from the previous tree don't
							     linger on a different topology.
							     No `width`: BranchSelector measures its own pan box and draws at least
							     minWidth, scrolling inside the box. The hard-coded 1000px used to push the
							     PAGE 693px wider than a 393px phone. Do NOT widen this {#key} to include a
							     width — every resize would remount and discard the current selection. -->
							<BranchSelector
								treeData={selectedTreeData}
								height={500}
								mode={selectedMethod?.toLowerCase() === 'contrast-fel' ||
								selectedMethod?.toLowerCase() === 'relax'
									? 'multi-set'
									: 'single-set'}
								initialSetNames={selectedMethod?.toLowerCase() === 'relax'
									? ['TEST', 'REFERENCE']
									: selectedMethod?.toLowerCase() === 'contrast-fel'
										? ['Set1', 'Set2']
										: null}
								on:selectionChange={handleBranchSelectionChange}
							/>
						{/key}
					</div>

					{#if methodOptions[selectedMethod].selectedBranchCount > 0}
						<div class="selection-summary">
							<strong>Selected {methodOptions[selectedMethod].selectedBranchCount} branches:</strong
							>
							<div class="selected-branches-list">
								{#each (methodOptions[selectedMethod].selectedBranchNames || []).slice(0, 5) as branchName}
									<span class="branch-tag">{branchName}</span>
								{/each}
								{#if methodOptions[selectedMethod].selectedBranchCount > 5}
									<span class="more-branches"
										>+{methodOptions[selectedMethod].selectedBranchCount - 5} more</span
									>
								{/if}
							</div>
						</div>
					{:else}
						<div class="no-selection-message">
							No branches selected. Click on tree branches to select them for testing.
						</div>
					{/if}
				{:else}
					<div class="no-tree-message">
						<div class="no-tree-icon">🌳</div>
						<div class="no-tree-text">
							<strong>No tree data available</strong>
							<p>
								Please upload a tree file or generate a neighbor-joining tree from your alignment
								data first.
							</p>
						</div>
					</div>
				{/if}
			</div>
		{/if}
	</div>

	<!-- Run Analysis Button - Always at bottom -->
	{#if selectedMethod}
		<div class="run-analysis-container">
			{#if dataTypeIssue}
				<div class="branch-validation-warning" data-testid="data-type-warning">
					<AlertTriangle class="warning-icon" />
					<span>{dataTypeIssue}</span>
				</div>
			{/if}
			{#if selectedMethod?.toLowerCase() === 'relax' && !relaxBranchesValid}
				<div class="branch-validation-warning">
					<AlertTriangle class="warning-icon" />
					<span>Please select TEST and REFERENCE branches on the tree before running RELAX.</span>
				</div>
			{/if}
			{#if selectedMethod?.toLowerCase() === 'contrast-fel' && contrastFelEnoughGroups && contrastFelMissingSets.length > 0}
				<div class="branch-validation-warning" data-testid="contrast-fel-untagged-warning">
					<AlertTriangle class="warning-icon" />
					<span>
						{#if methodOptions?.[selectedMethod]?.branchesToTest === 'Custom'}
							No branch in the selected tree is tagged {contrastFelMissingSets.join(', ')}. Use
							branch set names that appear in the tree as {'{name}'} tags, or switch to Interactive mode
							to tag branches.
						{:else}
							No branch is assigned to {contrastFelMissingSets.join(', ')} — please assign at least one
							branch to each group.
						{/if}
					</span>
				</div>
			{/if}
			{#if selectedMethod?.toLowerCase() === 'contrast-fel' && !contrastFelEnoughGroups}
				<div class="branch-validation-warning" data-testid="contrast-fel-groups-warning">
					<AlertTriangle class="warning-icon" />
					<span>
						{#if methodOptions?.[selectedMethod]?.branchesToTest === 'Custom'}
							Contrast-FEL compares two or more groups — please define at least two branch sets.
						{:else}
							Contrast-FEL compares two or more groups — please tag at least two branch groups on
							the tree.
						{/if}
					</span>
				</div>
			{/if}
			<button
				class="run-button-large"
				class:submitting={isSubmitting}
				on:click={runAnalysis}
				disabled={!selectedMethod ||
					!currentMethod?.info.supported ||
					Boolean(dataTypeIssue) ||
					isSubmitting ||
					Boolean(runBlockedReason) ||
					noRunPath ||
					!relaxBranchesValid ||
					!contrastFelBranchesValid}
				title={runBlockedReason ??
					(noRunPath ? 'The backend server is unreachable and Local execution is unavailable' : '')}
				data-testid="run-analysis-btn"
			>
				{#if isSubmitting}
					<Loader2 class="run-icon spinning" />
					Starting Analysis...
				{:else if runBlockedReason}
					<Loader2 class="run-icon spinning" />
					{revalidatingThisFile
						? 'Re-checking alignment…'
						: sameMethodRunning
							? `${currentMethod?.info.name ?? ''} running`
							: 'Analysis running'}
				{:else if currentMethod?.info.supported}
					<Play class="run-icon" />
					Run {currentMethod?.info.name || ''} Analysis
				{:else}
					Coming Soon
				{/if}
			</button>

			<!-- Status belongs beside the button that created it. Below the button, never above: at the
			     top of the tab it would shift the button 44px down at the instant the pointer is
			     travelling toward it. -->
			<RunStrip fileId={$currentFile?.id ?? null} />
		</div>
	{/if}

	<!-- Help hint (subtle) -->
	{#if !selectedMethod}
		<div class="help-hint">
			<span class="help-icon">?</span>
			<span class="help-text">
				For detecting selection at sites, try FEL or MEME. For recombination detection, use GARD.
			</span>
		</div>
	{/if}
</div>

<style>
	.method-selector {
		width: 100%;
		padding: 0;
	}

	.interface-container {
		background: transparent;
		border: none;
		border-radius: 0;
		padding: 0;
		box-shadow: none;
	}

	.interface-header {
		margin-bottom: 20px;
	}

	.interface-title {
		font-size: 18px;
		font-weight: 600;
		color: #1a202c;
		margin: 0;
	}

	.method-selection {
		display: flex;
		align-items: center;
		gap: 16px;
		margin-bottom: 12px;
	}

	.browser-only-note {
		margin: 0;
		font-size: 0.8125rem;
		line-height: 1.4;
		color: #475569;
	}

	.restored-notice {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		margin-top: 8px;
		padding: 6px 10px;
		border: 1px solid #cbd5e0;
		border-radius: 6px;
		background: #f7fafc;
		color: #2d3748;
		font-size: 13px;
	}

	.restored-dismiss {
		border: none;
		background: none;
		color: #4a5568;
		cursor: pointer;
		font-size: 16px;
		line-height: 1;
		padding: 0 2px;
	}

	.method-dropdown {
		flex: 1;
		padding: 8px 12px;
		border: 1px solid #cbd5e0;
		border-radius: 6px;
		font-size: 14px;
		background: white;
		color: #2d3748;
		cursor: pointer;
	}

	.method-dropdown:focus {
		outline: none;
		border-color: #4299e1;
		box-shadow: 0 0 0 1px #4299e1;
	}

	.method-dropdown option:disabled {
		color: #a0aec0;
		background-color: #f7fafc;
		font-style: italic;
	}

	.method-description {
		font-size: 13px;
		color: #4a5568;
		margin-bottom: 24px;
		padding: 8px 0;
		display: flex;
		align-items: center;
		gap: 12px;
	}

	.beta-badge {
		display: inline-flex;
		align-items: center;
		padding: 2px 8px;
		background: #ede9fe;
		border: 1px solid #8b5cf6;
		border-radius: 12px;
		font-size: 11px;
		font-weight: 500;
		color: #5b21b6;
		text-transform: uppercase;
		letter-spacing: 0.025em;
	}

	.coming-soon-badge {
		display: inline-flex;
		align-items: center;
		padding: 2px 8px;
		background: #fef3c7;
		border: 1px solid #f59e0b;
		border-radius: 12px;
		font-size: 11px;
		font-weight: 500;
		color: #92400e;
		text-transform: uppercase;
		letter-spacing: 0.025em;
	}

	.badge-text {
		line-height: 1;
	}

	.execution-mode-section {
		margin-bottom: 24px;
		padding: 16px 0;
		border-top: 1px solid #f7fafc;
	}

	.execution-mode-title {
		font-size: 13px;
		font-weight: 500;
		color: #4a5568;
		text-transform: uppercase;
		letter-spacing: 0.05em;
		margin-bottom: 12px;
	}

	.execution-mode-options {
		display: grid;
		grid-template-columns: 1fr;
		gap: 8px;
	}

	@media (min-width: 640px) {
		.execution-mode-options {
			grid-template-columns: 1fr 1fr;
			gap: 12px;
		}
	}

	.execution-mode-option {
		display: flex;
		align-items: flex-start;
		gap: 12px;
		padding: 12px;
		border: 1px solid #e2e8f0;
		border-radius: 6px;
		cursor: pointer;
		transition: all 0.2s ease;
	}

	.execution-mode-option:hover {
		border-color: #cbd5e0;
		background-color: #f7fafc;
	}

	.execution-mode-option:has(:checked) {
		border-color: #4299e1;
		background-color: #ebf8ff;
	}

	.execution-mode-option:has(:disabled) {
		opacity: 0.6;
		cursor: not-allowed;
		background-color: #f9fafb;
	}

	.execution-mode-radio {
		margin-top: 2px;
		cursor: pointer;
	}

	.execution-mode-radio:disabled {
		cursor: not-allowed;
	}

	.execution-mode-content {
		flex: 1;
	}

	.execution-mode-name {
		font-size: 14px;
		font-weight: 500;
		color: #2d3748;
		margin-bottom: 2px;
	}

	.execution-mode-desc {
		font-size: 12px;
		color: #718096;
	}

	/* Sits directly under the two radios and reads as their caption, not as an alert: it is a
	   comparison of two durations the user can act on, and colouring it would make an ordinary
	   large-dataset run look like an error. */
	.execution-mode-advice {
		margin: 8px 0 0;
		font-size: 12px;
		line-height: 1.45;
		color: #4a5568;
	}

	.backend-status-warning {
		display: flex;
		align-items: flex-start;
		gap: 8px;
		margin-top: 12px;
		padding: 8px 12px;
		background-color: #fef3cd;
		border: 1px solid #f59e0b;
		border-radius: 4px;
		font-size: 12px;
		color: #92400e;
	}

	.warning-lines {
		display: flex;
		flex-direction: column;
		gap: 4px;
	}

	/* Inside the warning it is a second line of the same message, so it takes the warning's colour
	   and drops its own top margin. */
	.backend-status-warning .execution-mode-advice {
		margin: 0;
		color: inherit;
	}

	.warning-icon {
		width: 16px;
		height: 16px;
		flex-shrink: 0;
		color: #f59e0b;
	}

	.options-container {
		display: flex;
		flex-direction: column;
		gap: 16px;
		border-top: 1px solid #f7fafc;
		padding-top: 20px;
	}

	@media (min-width: 640px) {
		.options-container {
			flex-direction: row;
			gap: 24px;
		}
	}

	.essential-options,
	.advanced-options {
		flex: 1;
		min-width: 0;
	}

	.options-divider {
		display: none;
		width: 1px;
		background: #e2e8f0;
		margin: -8px 0;
	}

	@media (min-width: 640px) {
		.options-divider {
			display: block;
		}
	}

	.options-header {
		margin-bottom: 16px;
	}

	.options-label {
		font-size: 13px;
		font-weight: 500;
		color: #4a5568;
		text-transform: uppercase;
		letter-spacing: 0.05em;
	}

	.option-group {
		margin-bottom: 16px;
	}

	.option-label {
		display: flex;
		flex-direction: column;
		gap: 6px;
		font-size: 13px;
		color: #2d3748;
		font-weight: 500;
	}

	.option-select,
	.option-input {
		padding: 6px 10px;
		border: 1px solid #cbd5e0;
		border-radius: 4px;
		font-size: 13px;
		background: white;
		color: #2d3748;
	}

	.option-select:focus,
	.option-input:focus {
		outline: none;
		border-color: #4299e1;
		box-shadow: 0 0 0 1px #4299e1;
	}

	.option-input {
		width: 100%;
	}

	.option-checkbox {
		display: flex;
		align-items: center;
		gap: 8px;
		font-size: 13px;
		color: #2d3748;
		font-weight: 500;
		cursor: pointer;
	}

	.option-checkbox input {
		cursor: pointer;
	}

	/* Run Analysis Container - Always at bottom */
	.run-analysis-container {
		margin-top: 24px;
		padding-top: 24px;
		border-top: 1px solid #e2e8f0;
	}

	.branch-validation-warning {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 12px 16px;
		margin-bottom: 16px;
		background-color: #fef3c7;
		border: 1px solid #f59e0b;
		border-radius: 8px;
		color: #92400e;
		font-size: 14px;
	}

	.branch-validation-warning :global(.warning-icon) {
		flex-shrink: 0;
		width: 18px;
		height: 18px;
		color: #f59e0b;
	}

	.run-button-large {
		width: 100%;
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 10px;
		background: linear-gradient(135deg, #2563eb 0%, #1d4ed8 100%);
		color: white;
		padding: 16px 32px;
		border: none;
		border-radius: 10px;
		font-size: 18px;
		font-weight: 600;
		cursor: pointer;
		transition: all 0.2s ease;
		box-shadow: 0 4px 14px rgba(37, 99, 235, 0.25);
	}

	.run-button-large:hover:not(:disabled) {
		background: linear-gradient(135deg, #1d4ed8 0%, #1e40af 100%);
		box-shadow: 0 6px 20px rgba(37, 99, 235, 0.35);
		transform: translateY(-1px);
	}

	.run-button-large:active:not(:disabled) {
		transform: translateY(1px);
		box-shadow: 0 2px 8px rgba(37, 99, 235, 0.25);
	}

	.run-button-large:disabled {
		background: linear-gradient(135deg, #cbd5e0 0%, #a0aec0 100%);
		cursor: not-allowed;
		box-shadow: none;
	}

	.run-icon {
		width: 20px;
		height: 20px;
		fill: currentColor;
		stroke: none;
	}

	.run-icon.spinning {
		animation: spin 1s linear infinite;
	}

	@keyframes spin {
		from {
			transform: rotate(0deg);
		}
		to {
			transform: rotate(360deg);
		}
	}

	.run-button-large.submitting {
		background: linear-gradient(135deg, #6366f1 0%, #4f46e5 100%);
		cursor: wait;
	}

	.advanced-content {
		display: flex;
		flex-direction: column;
		justify-content: flex-start;
	}

	.help-hint {
		display: flex;
		align-items: center;
		gap: 8px;
		margin-top: 12px;
		padding: 12px 16px;
		background: #f7fafc;
		border-radius: 6px;
		font-size: 13px;
		color: #4a5568;
	}

	.help-icon {
		width: 16px;
		height: 16px;
		display: flex;
		align-items: center;
		justify-content: center;
		background: #cbd5e0;
		color: white;
		border-radius: 50%;
		font-size: 11px;
		font-weight: 600;
	}

	.help-text {
		flex: 1;
	}

	.no-options {
		padding: 16px;
		text-align: center;
		color: #718096;
		background: #f7fafc;
		border-radius: 4px;
		border: 1px solid #e2e8f0;
	}

	.no-options-text {
		font-size: 13px;
		font-style: italic;
	}

	.option-description {
		font-size: 12px;
		color: #718096;
		margin-top: 4px;
		line-height: 1.4;
		font-style: italic;
	}

	/* Upright, unlike .option-description above it: that one compares the three modes, this one states
	   what the chosen mode will do to this alignment. Different job, so it should not look like more
	   of the same caption. */
	.call-mode-consequence {
		margin: 8px 0 0;
		font-size: 12px;
		line-height: 1.45;
		color: #4a5568;
	}

	.option-group.disabled {
		opacity: 0.5;
	}

	.option-group.disabled input,
	.option-group.disabled select {
		cursor: not-allowed;
	}

	.interactive-tree-section {
		margin-top: 24px;
		padding: 24px;
		border: 1px solid #e2e8f0;
		border-radius: 8px;
		background: #f7fafc;
	}

	.tree-section-header {
		margin-bottom: 20px;
	}

	.tree-section-title {
		font-size: 16px;
		font-weight: 600;
		color: #2d3748;
		margin-bottom: 8px;
	}

	.tree-section-description {
		font-size: 13px;
		color: #4a5568;
		margin: 0;
		line-height: 1.5;
	}

	.tagging-tree-label {
		margin: 0 0 12px;
		font-size: 13px;
		color: #4a5568;
	}

	.tree-selector-wrapper {
		border: 2px solid #cbd5e0;
		border-radius: 8px;
		background: white;
		overflow: visible;
		margin-bottom: 16px;
	}

	.selection-summary {
		padding: 16px;
		background: #e6fffa;
		border: 1px solid #38b2ac;
		border-radius: 6px;
		font-size: 14px;
		color: #234e52;
	}

	.selected-branches-list {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		margin-top: 8px;
	}

	.branch-tag {
		display: inline-block;
		padding: 2px 8px;
		background: #38b2ac;
		color: white;
		border-radius: 4px;
		font-size: 12px;
		font-weight: 500;
	}

	.more-branches {
		display: inline-block;
		padding: 2px 8px;
		background: #718096;
		color: white;
		border-radius: 4px;
		font-size: 12px;
		font-style: italic;
	}

	.no-selection-message {
		padding: 20px;
		text-align: center;
		background: #f0f4f8;
		border: 1px dashed #cbd5e0;
		border-radius: 6px;
		color: #4a5568;
		font-style: italic;
	}

	.no-tree-message {
		display: flex;
		align-items: center;
		gap: 16px;
		padding: 24px;
		background: #f9fafb;
		border: 1px solid #e2e8f0;
		border-radius: 6px;
	}

	.no-tree-icon {
		font-size: 32px;
		opacity: 0.5;
	}

	.no-tree-text strong {
		display: block;
		font-size: 14px;
		color: #2d3748;
		margin-bottom: 4px;
	}

	.no-tree-text p {
		margin: 0;
		font-size: 13px;
		color: #718096;
		line-height: 1.4;
	}
</style>
