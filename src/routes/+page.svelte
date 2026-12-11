<script>
	import { onMount, onDestroy } from 'svelte';
	import { get } from 'svelte/store';
	import { browser } from '$app/environment';
	import { page } from '$app/stores';
	import { goto } from '$app/navigation';
	import { aioliStore } from '../stores/aioli';
	import {
		markEngineReady,
		markEngineUnavailable,
		webAssemblySupported
	} from '../stores/engine.js';
	import { readAlignmentWithoutEngine } from '../lib/utils/engineFreeReader.js';
	import {
		alignmentFileStore,
		fileMetricsStore,
		persistentFileStore,
		currentFile,
		revalidatingFileId
	} from '../stores/fileInfo';
	import { uniqueFilename, resetFileInput } from '../lib/utils/fileIdentity.js';
	import { applyAlignmentEdits } from '../lib/utils/alignmentEdits.js';
	import { validateCodonAlignment, isJSParseableFormat } from '../lib/utils/fastaValidation.js';
	import {
		MAX_RESULT_BYTES,
		NOT_JSON_MESSAGE,
		classifyResultText,
		fetchResultText,
		isJsonFile
	} from '../lib/utils/resultImport.js';
	import {
		resolveUploadSpec,
		datareaderParams,
		dataTypeFromFileInfo,
		codonFailureHint
	} from '../lib/utils/dataType.js';
	import { uploadSpec } from '../stores/uploadSpec.js';
	import { GENETIC_CODES } from '../lib/config/geneticCodes.js';
	import {
		analysisStore,
		currentAnalysis,
		activeAnalysisProgress,
		activeAnalyses
	} from '../stores/analyses';
	import { analysisConfig } from '../stores/analysisConfig';
	import { backendAnalysisRunner } from '../lib/services/BackendAnalysisRunner.js';
	import { treeStore, addTree, updateTaggedTree, resetTrees } from '../stores/tree';
	import { syncDescriptorStoresForFile as syncDescriptorStores } from '../lib/utils/descriptorSync.js';
	import { resolveSelectedAnalysis } from '../lib/utils/analysisSelection.js';
	import { trackEvent } from '../lib/utils/analytics.js';
	import WalrusCard from '../lib/WalrusCard.svelte';
	import LegacyMethodsCard from '../lib/LegacyMethodsCard.svelte';
	import { toastStore } from '../stores/toast';
	import { pendingScreenedFile } from '../stores/gardHandoff';
	import Aioli from '@biowasm/aioli';
	import TreeSelector from '../lib/TreeSelector.svelte';
	import ErrorHandler from '../lib/ErrorHandler.svelte';
	import FileConflictPrompt from '../lib/FileConflictPrompt.svelte';
	import DemoFileSelector from '../lib/DemoFileSelector.svelte';
	import { X, FlaskConical, ExternalLink } from 'lucide-svelte';

	// New tabbed structure components
	import DataTab from '../lib/DataTab.svelte';
	import AnalyzeTab from '../lib/AnalyzeTab.svelte';
	import ResultsTab from '../lib/ResultsTab.svelte';
	import PremiumTabNavigation from '../lib/PremiumTabNavigation.svelte';
	import SmartTabNavigation from '../lib/SmartTabNavigation.svelte';
	import StepNavigation from '../lib/StepNavigation.svelte';

	// Import HyPhy dependencies
	import dataReader from '../data/datareader.bf?raw';
	import HyPhyGlobals from '../data/shared/HyPhyGlobals.ibf?raw';
	import chooseGeneticCode from '../data/shared/chooseGeneticCode.def?raw';
	import ReadDelimitedFiles from '../data/shared/ReadDelimitedFiles.bf?raw';
	import TreeTools from '../data/shared/TreeTools.ibf?raw';
	import NJ from '../data/shared/NJ.bf?raw';
	import PartitionReader from '../data/shared/PartitionReader.ibf?raw';
	import GrabBag from '../data/shared/GrabBag.bf?raw';

	let hyphyOut = '';
	let jsonOut;
	let jsonData;
	let trees = {};
	let loading = true;
	let cliObj;
	let result;
	let fileMetricsJSON;
	let showAllHistory = false;
	let activeTab = 'data'; // 'data', 'analyze', or 'results'
	let selectedTree = 'nj';
	let treeData = {};
	let showBatchExport = false;
	let analysisStartTime = null; // Track analysis start time for duration calculation

	// Engine-load state. The HyPhy WASM engine is a ~6.4 MB download and the whole app is replaced by
	// a spinner until it lands. Previously nothing caught a failure, so a mangled .wasm MIME type, a
	// dropped connection or a partial cache all produced the same spinner that never ended, with no
	// text to search for and no reason to retry. See issue #190. A failure now shows a notice above the
	// normal page and turns off Local execution only (see stores/engine.js).
	let engineError = null;
	let engineSlow = false;
	let engineWatchdog = null;
	let primeCardDismissed = false;

	// Handle URL query parameter for tab navigation (e.g., /?tab=results)
	$: {
		const tabParam = $page.url.searchParams.get('tab');
		if (tabParam && ['data', 'analyze', 'results'].includes(tabParam)) {
			activeTab = tabParam;
		}
	}

	// Consolidating methods and hyphyCommands with descriptions
	const methodConfig = {
		// AxoMEME is NOT a HyPhy method, and the fields below are shaped for one. It has no hyphy
		// command and writes no HyPhy JSON, so `command` and `outputSuffix` are null rather than
		// invented — anything that dispatches on them will fail loudly instead of running the wrong
		// binary. It is served by AxomemeAnalysisRunner, which evaluates an ONNX graph in the browser.
		AxoMEME: {
			command: null,
			// Null for the in-browser path, which writes no HyPhy JSON. A backend run does produce a
			// results file, under the server descriptor's AXOMEME suffix.
			outputSuffix: null,
			url: 'axomeme',
			args: [],
			runner: 'axomeme',
			// There IS a server-side AxoMEME now (axomeme.sh runs a Node CLI through the standard job
			// lifecycle), so the execution-mode toggle is real and `browserOnly` is gone.
			//
			// The genetic-code suppression stays, and is now its own flag rather than a side effect of
			// browserOnly: the model's tokenizer bakes in the universal table, and the SERVER agrees --
			// its descriptor hardcodes genetic_code "Universal" and warns if one is supplied. A control
			// that cannot reach the model is worse than no control, because it implies a capability.
			noGeneticCode: true,
			description:
				'Predicts what MEME would report for each site, in seconds rather than hours. A neural surrogate, not a substitute for the full analysis.'
		},
		aBSREL: {
			command: 'absrel',
			outputSuffix: 'ABSREL.json',
			url: 'absrel',
			args: [],
			description: 'A method for assessing the presence of positive selection.'
		},
		BGM: {
			command: 'bgm',
			outputSuffix: 'BGM.json',
			url: 'bgm',
			args: [],
			description: 'Bayesian graphical models for comparative analysis.'
		},
		BUSTED: {
			command: 'busted',
			outputSuffix: 'BUSTED.json',
			url: 'busted',
			args: [],
			description: 'A method for testing positive selection in gene families.'
		},
		'Contrast-FEL': {
			command: 'contrast-fel',
			outputSuffix: 'CFEL.json',
			url: 'contrast-fel',
			args: [],
			description: 'Estimates selection pressure on branches.'
		},
		FADE: {
			command: 'fade',
			outputSuffix: 'FADE.json',
			url: 'fade',
			args: [],
			description: 'Detects positive selection and adaptive evolution.'
		},
		FEL: {
			command: 'fel',
			outputSuffix: 'FEL.json',
			url: 'fel',
			args: [],
			description: 'Fixed Effects Likelihood for testing selection.'
		},
		'B-STILL': {
			command: 'b-still',
			outputSuffix: 'FUBAR-inv.json',
			url: 'fubar',
			args: [],
			description: 'Detects invariant sites using Bayesian inference.'
		},
		FUBAR: {
			command: 'fubar',
			outputSuffix: 'FUBAR.json',
			url: 'fubar',
			args: [],
			description: 'Identifies positively selected sites.'
		},
		GARD: {
			command: 'gard',
			outputSuffix: 'GARD.json',
			url: 'gard',
			args: [],
			description: 'Detects recombination in sequences.'
		},
		MEME: {
			command: 'meme',
			outputSuffix: 'MEME.json',
			url: 'meme',
			args: [],
			description: 'Identifies episodic evolution.'
		},
		'MULTI-HIT': {
			command: 'fmm',
			outputSuffix: 'FMM.json',
			url: 'multhit',
			args: [],
			description: 'Analyzes multiple hits in evolution.'
		},
		NRM: {
			command: null,
			outputSuffix: 'NRM.json',
			url: 'nrm',
			args: [],
			description: 'Nonstationary rate mixture model.'
		},
		PRIME: {
			command: 'prime',
			outputSuffix: 'PRIME.json',
			url: 'prime',
			args: [],
			description: 'Tests for property-dependent selection at individual sites.'
		},
		RELAX: {
			command: 'relax',
			outputSuffix: 'RELAX.json',
			url: 'relax',
			args: [],
			description: 'Tests for heterogeneous selection.'
		},
		SLAC: {
			command: 'slac',
			outputSuffix: 'SLAC.json',
			url: 'slac',
			args: [],
			description: 'Estimation of selection pressure.'
		}
	};

	// The dropdown's exact ids ('AxoMEME', 'aBSREL', ...). Analyses are stored upper-cased, so a
	// restore has to be matched back to these or the <select> falls through to its placeholder.
	const methodKeys = Object.keys(methodConfig);

	// Handle ?method=FEL (the redirect target for DM2 landing paths such as /fel): preselect that
	// method in the shared configuration store, which the method selector reads when it opens. An
	// unknown value is ignored. The match is case-insensitive and restoreFrom maps it back to the
	// dropdown's exact id.
	let appliedMethodParam = null;
	$: {
		const methodParam = $page.url.searchParams.get('method');
		if (methodParam && methodParam !== appliedMethodParam) {
			appliedMethodParam = methodParam;
			if (methodKeys.some((k) => k.toLowerCase() === methodParam.toLowerCase())) {
				analysisConfig.restoreFrom({ method: methodParam }, methodKeys);
			}
		}
	}

	// WHICH ANALYSIS THE DETAIL PANE SHOWS.
	//
	// This is derived from the store, not held locally. There used to be a second copy —
	// `let selectedAnalysisId = null` — that only `selectAnalysis()` ever wrote, while the history
	// list highlighted `$analysisStore.currentAnalysisId`. Every path that creates an analysis
	// WITHOUT going through `selectAnalysis` — which is every real run — left the two disagreeing:
	// the new run was highlighted blue in the list while the pane beside it still showed the previous
	// selection, on a fresh upload the invisible `datareader` job. The user clicked "View Results" on
	// their MEME run and got a screen headed "DATAREADER Analysis". See issue #188.
	//
	// Deriving it means the pane follows every `createAnalysis()` by construction, and the two can no
	// longer drift apart, because there is only one of them.
	$: selectedAnalysisId = resolveSelectedAnalysis(
		$analysisStore.currentAnalysisId,
		$analysisStore.analyses
	);

	// Select an analysis to view
	function selectAnalysis(analysisId) {
		analysisStore.setCurrentAnalysis(analysisId);
	}

	// Run or rerun an analysis method
	async function runMethod(method, options = null) {
		try {
			// Extract the method name and options
			const methodName = typeof method === 'string' ? method : 'unknown';

			// Get method configuration
			const methodInfo = methodConfig[methodName];
			if (!methodInfo) {
				hyphyOut = `Error: Method ${methodName} is not found in configuration`;
				return;
			}

			const { command, outputSuffix } = methodInfo;

			if (!command) {
				hyphyOut = `Error: Method ${methodName} is not implemented yet`;
				return;
			}

			if (!cliObj) {
				hyphyOut =
					'Error: Local execution needs the in-browser engine, which is not available. Run this analysis on the backend server instead.';
				toastStore.error(
					'Local execution is unavailable because the in-browser engine did not load. Choose Backend Server.'
				);
				return;
			}

			// Create an analysis record for tracking
			const currentFileId = $currentFile?.id;
			if (!currentFileId) {
				hyphyOut = 'Error: No file selected for analysis';
				return;
			}

			// Get the current file content
			file = await persistentFileStore.getFile(currentFileId);
			if (!file) {
				hyphyOut = 'Error: Unable to retrieve file content';
				return;
			}

			// Create a new analysis record
			const analysisId = await analysisStore.createAnalysis(currentFileId, methodName);
			console.log(`Created analysis ${analysisId} for method ${methodName}`);
			selectAnalysis(analysisId); // Select the new analysis immediately

			// Track analysis start time for duration calculation
			analysisStartTime = Date.now();

			// Switch to the analysis tab to show the analysis in progress
			changeTab('analyze');

			// Initialize progress tracking
			analysisStore.startAnalysisProgress(
				analysisId,
				`Initializing ${methodName} analysis...`,
				methodName,
				{ executionMode: 'wasm' }
			);

			// Add method-specific data if needed
			analysisStore.updateAnalysisProgressById(
				analysisId,
				'mounting',
				10,
				`Preparing files for ${methodName} analysis...`
			);
			let methodDependencies = getMethodDependencies(methodName);

			let inputFiles = await cliObj.mount([
				{ name: 'user.nex', data: await file.text() },
				...methodDependencies.map((dep) => ({ name: dep.name, data: dep.data }))
			]);

			// Show preparation message
			analysisStore.updateAnalysisProgressById(
				analysisId,
				'running',
				20,
				`Running ${methodName} analysis...`
			);

			// Prepare additional command line arguments if options are provided
			let cmdArgs = inputFiles[0];
			if (options && typeof options === 'object') {
				// Log the options for debugging
				console.log('Running with options:', options);

				// Add each option as a command line argument
				Object.entries(options).forEach(([key, value]) => {
					// Skip null or undefined values
					if (value === null || value === undefined) return;

					// Skip method-specific metadata
					if (key === 'method' || key === 'executionMode') return;

					// Map parameter names to HyPhy expected names
					let paramName = key;
					if (key === 'geneticCode') {
						paramName = 'code';
					}

					// Handle boolean values
					if (typeof value === 'boolean') {
						if (value) {
							cmdArgs += ` --${paramName}`;
						}
					} else {
						cmdArgs += ` --${paramName} ${value}`;
					}
				});
			}

			// Mounting input files for HyPhy execution
			const fullCommand = `hyphy LIBPATH=/res/ ${command} ${cmdArgs}`;
			console.log('Executing command:', fullCommand);
			result = await cliObj.exec(fullCommand);
			hyphyOut = await result.stdout;

			// Process log output to update progress indicators
			const lines = hyphyOut.split('\n');
			let progressEstimate = 20; // Start at 20%

			for (const line of lines) {
				// Increase progress based on line count, capped at 80%
				progressEstimate = Math.min(80, progressEstimate + 0.5);

				// Special progress markers
				if (line.includes('Phase 1')) {
					analysisStore.updateAnalysisProgressById(
						analysisId,
						'running',
						30,
						'Phase 1: Model fitting...'
					);
				} else if (line.includes('Phase 2')) {
					analysisStore.updateAnalysisProgressById(
						analysisId,
						'running',
						50,
						'Phase 2: Site-by-site analysis...'
					);
				} else if (line.includes('writing')) {
					analysisStore.updateAnalysisProgressById(
						analysisId,
						'processing',
						75,
						'Processing results...'
					);
				} else if (line.includes('error') || line.includes('Error')) {
					analysisStore.updateAnalysisProgressById(
						analysisId,
						'error',
						progressEstimate,
						`Error: ${line}`
					);
				}
			}

			// Handle JSON output
			analysisStore.updateAnalysisProgressById(
				analysisId,
				'processing',
				85,
				'Retrieving results...'
			);
			const outputFile = `/shared/data/user.nex.${outputSuffix}`;
			const jsonBlob = await cliObj.download(outputFile);
			const response = await fetch(jsonBlob);
			const blob = await response.blob();
			jsonOut = await blob.text();

			try {
				jsonData = JSON.parse(jsonOut);
				analysisStore.updateAnalysisProgressById(
					analysisId,
					'saving',
					95,
					'Saving analysis results...'
				);
			} catch (error) {
				analysisStore.updateAnalysisProgressById(
					analysisId,
					'error',
					85,
					'Failed to parse results'
				);
				throw new Error('Failed to parse analysis results');
			}

			// Save the analysis result to IndexedDB with completed status
			const completionTimestamp = new Date().getTime();
			await analysisStore.updateAnalysis(analysisId, {
				status: 'completed', // Set status to completed
				result: jsonOut,
				completedAt: completionTimestamp,
				options: options // Save the options used for this analysis
			});

			// Make sure to update the analysis in the store directly for immediate UI refresh
			analysisStore.update((state) => {
				const updatedAnalyses = state.analyses.map((a) =>
					a.id === analysisId
						? {
								...a,
								status: 'completed',
								result: jsonOut,
								completedAt: completionTimestamp,
								options: options
							}
						: a
				);

				return {
					...state,
					analyses: updatedAnalyses
				};
			});

			// Complete progress tracking
			analysisStore.completeAnalysisProgress(
				true,
				`${methodName} analysis completed successfully.`
			);
			console.log(`Analysis ${analysisId} for method ${methodName} completed successfully`);

			// Track analysis completion
			trackEvent('analysis-completed', {
				method: methodName,
				executionMode: 'wasm',
				durationMs: analysisStartTime ? Date.now() - analysisStartTime : 0
			});

			// Switch to results tab when analysis completes
			changeTab('results');
		} catch (error) {
			console.error(
				`Error running method ${typeof method === 'string' ? method : 'unknown'}:`,
				error
			);
			hyphyOut = `Error: ${error.message}`;

			// Track analysis failure
			trackEvent('analysis-failed', {
				method: typeof method === 'string' ? method : 'unknown',
				executionMode: 'wasm',
				errorType: error.message?.substring(0, 50) || 'Unknown error'
			});

			// Update analysis with error. currentAnalysisId lives inside the store's
			// state (createAnalysisStore returns an object literal that never surfaces
			// it as a property), so read it via get() rather than off the store object.
			const failedAnalysisId = get(analysisStore).currentAnalysisId;
			if (failedAnalysisId) {
				await analysisStore.updateAnalysis(failedAnalysisId, {
					status: 'error',
					result: JSON.stringify({ error: error.message })
				});

				// Update progress tracking
				analysisStore.completeAnalysisProgress(false, `Error: ${error.message}`);
			}
		}
	}

	// Get method-specific dependencies
	function getMethodDependencies(method) {
		switch (method) {
			case 'FEL':
			case 'BUSTED':
			case 'SLAC':
				return [];
			default:
				return [];
		}
	}

	// Track HyPhy progress from console output
	function updateHyphyProgress(payload) {
		if (payload.type === 'print') {
			// Update the console output
			console.log(payload.text);

			// Update progress indicator if we have an active analysis
			if ($activeAnalysisProgress.id && $activeAnalysisProgress.status === 'running') {
				// Extract meaningful messages
				const text = payload.text.trim();
				if (text && text.length > 5) {
					// Ignore short messages
					// Estimate progress based on various cues
					let progressUpdate = null;

					if (text.includes('Fitting')) {
						progressUpdate = { progress: 30, message: 'Fitting models...' };
					} else if (text.includes('Optimizing')) {
						progressUpdate = { progress: 40, message: 'Optimizing parameters...' };
					} else if (text.includes('Computing')) {
						progressUpdate = { progress: 60, message: 'Computing site rates...' };
					} else if (text.includes('Writing')) {
						progressUpdate = { progress: 80, message: 'Writing results...' };
					}

					// Update the progress if we found a meaningful message
					if (progressUpdate) {
						analysisStore.updateAnalysisProgressById(
							$activeAnalysisProgress.id,
							'running',
							progressUpdate.progress,
							progressUpdate.message
						);
					}

					// For all console output, add to the log
					analysisStore.updateAnalysisProgressById(
						$activeAnalysisProgress.id,
						$activeAnalysisProgress.status,
						$activeAnalysisProgress.progress,
						text
					);
				}
			}
		}
	}

	/**
	 * Load the HyPhy WASM engine. Returns true on success.
	 *
	 * Both the Aioli construction and the version exec are inside the try: the second is just as
	 * capable of rejecting as the first, and an unhandled rejection anywhere here used to skip the
	 * `loading = false` at the end of onMount and leave the spinner up permanently.
	 */
	async function initHyphyEngine() {
		engineError = null;
		engineSlow = false;
		clearTimeout(engineWatchdog);

		if (!webAssemblySupported()) {
			engineError = new Error('This browser does not support WebAssembly.');
			markEngineUnavailable(
				'This browser does not support WebAssembly, which the in-browser engine needs.'
			);
			return false;
		}

		// The download continues; this only stops the user staring at an unlabelled spinner with no
		// idea whether anything is still happening.
		engineWatchdog = setTimeout(() => {
			engineSlow = true;
		}, 45000);

		try {
			cliObj = await new Aioli(
				{
					tool: 'hyphy',
					version: '2.5.98',
					urlPrefix: `${window.location.origin}/wasm/hyphy/2.5.98`
				},
				{
					printInterleaved: false,
					callback: updateHyphyProgress
				}
			);

			aioliStore.set(cliObj);

			// Get HyPhy version
			result = await cliObj.exec('hyphy --version');
			hyphyOut = result.stdout;
			markEngineReady();
			return true;
		} catch (err) {
			engineError = err instanceof Error ? err : new Error(String(err));
			// A half-built instance must not be mistaken for a working engine by the datareader.
			cliObj = undefined;
			aioliStore.set(null);
			markEngineUnavailable(
				"The in-browser analysis engine could not be downloaded. Some networks block or rewrite .wasm files, so analyses can't run in this browser."
			);
			console.error('Failed to load the HyPhy WASM engine:', err);
			return false;
		} finally {
			clearTimeout(engineWatchdog);
		}
	}

	/**
	 * Clear the browser caches holding the engine, then reload.
	 *
	 * A partial or corrupted cached copy reproduces the identical dead spinner, and a plain retry
	 * would fetch the same bad bytes -- so this is offered as a separate action rather than folded
	 * into the first retry, which would clear caches nobody needed cleared.
	 */
	async function retryEngineLoad({ clearCache = false } = {}) {
		if (clearCache && typeof caches !== 'undefined') {
			try {
				const keys = await caches.keys();
				await Promise.all(keys.map((k) => caches.delete(k)));
			} catch (err) {
				console.error('Could not clear cached engine:', err);
			}
		}
		window.location.reload();
	}

	onMount(async () => {
		// ?results_url=<url>: start the download now; it is opened below, once the stored history has
		// loaded, so neither waits on the other.
		const resultsUrl = browser ? $page.url.searchParams.get('results_url') : null;
		const pendingResultText = resultsUrl
			? fetchResultText(resultsUrl).then(
					(text) => ({ text }),
					(error) => ({ error })
				)
			: null;

		// A failed engine disables Local execution and the HyPhy datareader only. Upload, method
		// choice and backend submission do not need it, so the rest of startup runs regardless.
		await initHyphyEngine();

		// Load any previously saved files from browser storage
		if (browser) {
			try {
				// Clean up any WASM analyses that were interrupted by a previous page refresh
				await analysisStore.cleanupInterruptedAnalyses();

				await persistentFileStore.loadFiles();
				await analysisStore.loadAnalyses();

				// Attempt to reconnect to any backend jobs that were running before page refresh
				const backendToReconnect = await analysisStore.attemptBackendReconnection();
				if (backendToReconnect && backendToReconnect.length > 0) {
					console.log(`🔄 Attempting to reconnect to ${backendToReconnect.length} backend job(s)`);
					await backendAnalysisRunner.reconnectToJobs(backendToReconnect);
				}

				// If there are analyses, select the most recent one
				if ($analysisStore.analyses.length > 0) {
					const mostRecent = [...$analysisStore.analyses].sort(
						(a, b) => b.createdAt - a.createdAt
					)[0];
					selectAnalysis(mostRecent.id);

					// Also load the alignment file for the current file if available
					if (mostRecent.fileId) {
						try {
							// Land the returning user back on the file their most recent analysis used.
							// Without this $currentFile stays null, which leaves the Data tab's Method
							// Selector and FileIndicator hidden and makes the app look like it lost the
							// user's data. See #196.
							persistentFileStore.setCurrentFile(mostRecent.fileId);

							// Keep the Results history unfiltered on a return visit. Setting the current
							// file above would otherwise flip ResultsTab's filterByCurrentFile on, silently
							// narrowing the history to just this one file's analyses; showing everything
							// preserves the full run history the user expects to see. See #196.
							showAllHistory = true;

							const alignmentFile = await persistentFileStore.getFile(mostRecent.fileId);
							if (alignmentFile) {
								alignmentFileStore.set(alignmentFile);

								// Also load the file metrics if we have a datareader result
								const datareaderAnalysis = $analysisStore.analyses.find(
									(a) =>
										a.fileId === mostRecent.fileId &&
										a.method === 'datareader' &&
										a.status === 'completed'
								);
								if (datareaderAnalysis?.result) {
									// Assign the local fileMetricsJSON (passed to DataTab) as well as the
									// store, so the Data tab shows the file's metrics on return. See #196.
									fileMetricsJSON = JSON.parse(datareaderAnalysis.result);
									fileMetricsStore.set(fileMetricsJSON);
								}
							}
						} catch (err) {
							console.error('Error loading alignment file on mount:', err);
						}
					}
				}

				// Load tree data from the store if available
				const storedTrees = $treeStore;
				if (storedTrees && Object.keys(storedTrees).length > 0) {
					trees = { ...storedTrees };
					treeData = { ...storedTrees };
				}
			} catch (error) {
				console.error('Error loading saved data:', error);
			}
		}

		if (pendingResultText) await openResultsUrl(resultsUrl, pendingResultText);

		loading = false;
	});

	async function openResultsUrl(url, pending) {
		const outcome = await pending;
		let opened = false;
		if (outcome.error) {
			toastStore.error(`Could not open the result from the link. ${outcome.error.message}`);
		} else {
			let sourceName = url;
			try {
				sourceName = new URL(url).pathname.split('/').pop() || new URL(url).host;
			} catch {
				/* the fetch already validated the URL */
			}
			opened = await openResultText(outcome.text, { sourceName, sourceUrl: url });
		}
		// The parameter has done its job. Left in place, reloading would import the same result again.
		await goto(opened ? '/?tab=results' : '/', { replaceState: true, noScroll: true });
		if (!opened) changeTab('data');
	}

	let file;
	let isStdOutVisible = false; // State for toggling stdout visibility
	let validationError = null;
	// Actions offered on the validation-error card. Currently only the alignment-edit restore.
	let validationErrorActions = [];

	// Same-name upload conflict, resolved by FileConflictPrompt.
	let fileConflict = null;
	let resolveFileConflict = null;

	/**
	 * The onConflict hook handed to persistentFileStore.uploadFile for genuine uploads.
	 * Resolves to 'replace' or 'keep-both' once the user answers the modal.
	 */
	function promptForFileConflict({ existing, incoming }) {
		const takenNames = ($persistentFileStore.files ?? []).map((f) => f.filename);
		const analysisCount = ($analysisStore.analyses ?? []).filter(
			(a) => a.fileId === existing?.id && a.method !== 'datareader'
		).length;
		fileConflict = {
			filename: incoming.name,
			keepBothName: uniqueFilename(incoming.name, takenNames),
			analysisCount
		};
		return new Promise((resolve) => {
			resolveFileConflict = (choice) => {
				fileConflict = null;
				resolveFileConflict = null;
				resolve(choice);
			};
		});
	}

	/**
	 * Open classified result text as an imported result and show it.
	 * @returns {Promise<boolean>} whether a result was opened; on false `validationError` says why
	 */
	async function openResultText(text, { sourceName = null, sourceUrl = null } = {}) {
		const classified = classifyResultText(text);
		if (classified.kind !== 'result') {
			const details = classified.kind === 'not-json' ? NOT_JSON_MESSAGE : classified.reason;
			validationError = {
				code: 'RESULT-001',
				message: 'Not a HyPhy result file',
				details,
				type: { code: 'RESULT-001', message: 'Not a HyPhy result file' }
			};
			trackEvent('result-import-rejected', { kind: classified.kind });
			return false;
		}
		const id = await analysisStore.importResult(classified.method, classified.doc, {
			sourceName,
			sourceUrl
		});
		showAllHistory = true;
		selectAnalysis(id);
		changeTab('results');
		trackEvent('result-imported', {
			method: classified.method,
			source: sourceUrl ? 'url' : 'file'
		});
		toastStore.success(
			`Opened ${classified.method.toUpperCase()} result${sourceName ? ` from ${sourceName}` : ''}.`
		);
		return true;
	}

	async function openResultFile(picked) {
		if (picked.size > MAX_RESULT_BYTES) {
			validationError = {
				code: 'RESULT-002',
				message: 'Result file too large',
				details: `Result files larger than ${Math.round(MAX_RESULT_BYTES / 1048576)} MB cannot be opened.`,
				type: { code: 'RESULT-002', message: 'Result file too large' }
			};
			return;
		}
		await openResultText(await picked.text(), { sourceName: picked.name });
	}

	async function handleFileUpload(event) {
		// Track which entry point fired this call and which awaited step we're on,
		// so the file-validation-error catch can include both in telemetry.
		const source = event.isRecheck
			? 'recheck'
			: event.isSelection
				? 'reselect'
				: event.isDemo
					? 'demo'
					: event.isRepaired
						? 'repair'
						: event.isEdited
							? 'edit'
							: event.isGardHandoff
								? 'gard-handoff'
								: 'upload';
		// Captured before the first await: the reset in `finally` needs the element even on the
		// failure path, and by then `event` may be long gone from the caller's scope.
		const inputEvent = event;
		let currentStage = 'init';
		try {
			// CLEAR THE PREVIOUS FILE'S ERROR FIRST, before any branch that can return early.
			//
			// This used to sit further down, after the selection branch -- which returns early at the
			// "loaded existing analysis" path. So selecting a file that already had a datareader result
			// skipped the reset entirely, and a validation error naming the PREVIOUS file stayed on
			// screen beside the newly selected one. Same shape as the descriptorSync bug (#168): a
			// reset placed after something that can exit early is not a reset. Issue #205.
			validationError = null;
			validationErrorActions = [];
			// Errors no longer auto-dismiss (#187), which is right for someone who stepped away --
			// but it means a stale error toast would otherwise outlive the file it describes.
			// Successes are left alone: they link to a result that still exists.
			toastStore.dismissWhere((t) => t.type === 'error' || t.type === 'warning');

			// A HyPhy result JSON is not an alignment. Decide that before anything below touches the
			// descriptor stores or IndexedDB, so opening a result never blanks the alignment on screen
			// and never leaves the JSON behind in the file manager.
			const picked = event.target?.files?.[0];
			if (
				picked &&
				!event.isSelection &&
				!event.isDemo &&
				!event.isRepaired &&
				!event.isEdited &&
				isJsonFile(picked)
			) {
				currentStage = 'result-import';
				await openResultFile(picked);
				return;
			}

			// Reset tree state at the start of every file load. addTree only ever adds
			// keys, so without this a usertree extracted from a previous alignment would
			// survive into a different file that has no tree of its own (issue #167).
			trees = {};
			treeData = resetTrees();

			// Clear the descriptor stores too, for the same reason and at the same moment.
			//
			// Reading a 4 MB alignment takes 10-60 seconds, and for all of it the page kept rendering
			// the PREVIOUS file: its metrics, its alignment viewer, its tree, and a green "Data ready
			// for analysis" button. If the new file then failed validation, that stale description sat
			// next to the red error, and Analyze happily offered to run on it. The delete path already
			// models this correctly (FileManager.svelte:245-250); the upload path did not. Issue #189.
			fileMetricsJSON = undefined;
			fileMetricsStore.set(null);
			alignmentFileStore.set(null);

			// Check if this is a file selection event (from FileManager)
			if (event.isSelection) {
				console.log('File selected from FileManager:', event.fileId);

				// Set the file from the event
				file = event.file;

				// Try to find existing DATAREADER analysis for this file
				const existingAnalyses = $analysisStore.analyses.filter(
					(a) => a.fileId === event.fileId && a.method === 'datareader' && a.status === 'completed'
				);

				// A re-check exists to read the file again under a different data type or genetic
				// code, so the stored result for the old choice must not be replayed.
				if (existingAnalyses.length > 0 && !event.isRecheck) {
					// Use the most recent completed analysis
					const mostRecentAnalysis = existingAnalyses.sort((a, b) => b.createdAt - a.createdAt)[0];
					console.log('Using existing DATAREADER analysis:', mostRecentAnalysis.id);

					// Load the file metrics from the existing analysis
					if (mostRecentAnalysis.result) {
						try {
							fileMetricsJSON = JSON.parse(mostRecentAnalysis.result);
							syncUploadSpecFromFile(fileMetricsJSON);
							applyFileGeneticCode(fileMetricsJSON);

							// Set the file and its metrics in the store
							fileMetricsStore.set(fileMetricsJSON);
							alignmentFileStore.set(file);

							// Extract trees
							trees['nj'] = fileMetricsJSON.FILE_INFO?.nj;
							trees['usertree'] = fileMetricsJSON?.FILE_PARTITION_INFO?.['0']?.usertree;

							// Save extracted trees in treeData and update the tree store
							if (trees['nj']) {
								treeData = addTree('nj', trees['nj'], treeData);
							}
							if (trees['usertree']) {
								treeData = addTree('usertree', trees['usertree'], treeData);
							}

							// Select the existing analysis
							selectAnalysis(mostRecentAnalysis.id);

							// Switch to the data tab to show the file information
							changeTab('data');

							return; // Exit early since we've loaded existing analysis
						} catch (error) {
							console.error('Error parsing existing analysis:', error);
							// Continue with new analysis if parsing fails
						}
					}
				}

				// If we get here, either there was no existing analysis or there was an error loading it
				// Proceed with a new analysis using the selected file
			} else if (event.target && event.target.files) {
				// This is a new file upload
				file = event.target.files[0];
			}

			if (!file) return; // No file selected

			// (Errors were already cleared at the top of this function, before any early return.)

			// For new uploads, save the file to browser storage
			// For selections, this is already done
			let fileId;
			if (!event.isSelection) {
				// Pass any metadata from demo files
				const metadata = event.isDemo ? event.metadata : {};
				currentStage = 'storage';
				// The conflict prompt is for GENUINE uploads only. A demo file, a repaired file and an
				// edited alignment are all deliberate in-place replacements of a file the user just
				// acted on — prompting there is noise, and for the edit case it would ask the user to
				// confirm the replace they explicitly requested one click earlier.
				// The GARD hand-off is a file the user did not pick, so a name clash is theirs to
				// resolve too: replacing a screened file in place would attach its old runs to new data.
				const hooks =
					source === 'upload' || source === 'gard-handoff'
						? { onConflict: promptForFileConflict }
						: {};
				fileId = await persistentFileStore.uploadFile(file, metadata, hooks);

				// 'Keep both' files the bytes under a new name. Keep the in-memory File in step so the
				// alignment viewer and the export panel show the name it is actually stored under.
				const storedRecord = ($persistentFileStore.files ?? []).find((f) => f.id === fileId);
				if (storedRecord && storedRecord.filename !== file.name) {
					file = new File([file], storedRecord.filename, { type: file.type });
				}
			} else {
				fileId = event.fileId;
			}

			// Check if there's already a DATAREADER analysis for this file
			const existingDatareaderAnalyses = $analysisStore.analyses.filter(
				(a) => a.fileId === fileId && a.method === 'datareader' && a.status === 'completed'
			);

			let analysisId;

			if (existingDatareaderAnalyses.length > 0 && event.isSelection && !event.isRecheck) {
				// Use the existing analysis
				analysisId = existingDatareaderAnalyses[0].id;
				console.log('Using existing DATAREADER analysis:', analysisId);

				// Load the file metrics from the existing analysis
				const existingAnalysis = await analysisStore.getAnalysis(analysisId);
				if (existingAnalysis && existingAnalysis.result) {
					fileMetricsJSON = JSON.parse(existingAnalysis.result);
					syncUploadSpecFromFile(fileMetricsJSON);
					applyFileGeneticCode(fileMetricsJSON);

					// Set the file and its metrics in the store
					fileMetricsStore.set(fileMetricsJSON);
					alignmentFileStore.set(file);

					// Extract trees
					trees['nj'] = fileMetricsJSON.FILE_INFO?.nj;
					trees['usertree'] = fileMetricsJSON?.FILE_PARTITION_INFO?.['0']?.usertree;

					// Save extracted trees in treeData and update the tree store
					if (trees['nj']) {
						treeData = addTree('nj', trees['nj'], treeData);
					}
					if (trees['usertree']) {
						treeData = addTree('usertree', trees['usertree'], treeData);
					}

					// Select the existing analysis
					selectAnalysis(analysisId);

					// Switch to the data tab to show the file information
					changeTab('data');

					return; // Exit early since we've loaded existing analysis
				}
			}

			// Create a new analysis record and start progress tracking
			currentStage = 'storage';
			analysisId = await analysisStore.createAnalysis(fileId, 'datareader');
			analysisStore.startAnalysisProgress(analysisId, 'Initializing file analysis...');

			trackEvent('file-validation-started');

			// Mount the file for analysis
			analysisStore.updateAnalysisProgressById(
				analysisId,
				'mounting',
				20,
				'Mounting files for analysis...'
			);
			currentStage = 'mount';
			const fileText = await file.text();

			// What to read the file as: the user's data type and genetic code, with 'auto' resolved
			// from the file's alphabet. This is the only place the choice becomes a number for
			// datareader.bf (genCodeID: 0-11 codon code, -1 nucleotide, -2 amino acid).
			const spec = resolveUploadSpec(fileText, $uploadSpec);

			// Pre-flight codon check, BEFORE HyPhy runs, for codon data only. A length that is not a
			// multiple of 3 or an in-frame stop codon is rejected here, under the CHOSEN genetic code
			// (TGA is a stop in the Universal code and tryptophan in vertebrate mtDNA), with a clear,
			// actionable report rather than a raw HyPhy message. It throws now, so the existing catch
			// block classifies it ('not-codon-aligned' / 'stop-codons') and the file is never sent to
			// HyPhy unnecessarily. Only for formats our JS parser recognizes (FASTA + NEXUS);
			// PHYLIP/MEGA/CLUSTAL bypass this and defer to HyPhy, matching validateInput. Protein and
			// non-coding nucleotide alignments have no reading frame to check. Issues #140 and #206.
			if (spec.dataType === 'codon' && isJSParseableFormat(fileText)) {
				const codonCheck = validateCodonAlignment(fileText, spec.geneticCodeId);
				if (!codonCheck.valid) {
					currentStage = 'preflight';
					throw new Error([...codonCheck.errors, codonFailureHint()].join('\n'));
				}
			}

			if (!cliObj) {
				// The HyPhy engine did not load (blocked download, no WebAssembly). Read the alignment in
				// JavaScript instead, so the file can still be validated and sent to the backend.
				currentStage = 'exec';
				analysisStore.updateAnalysisProgressById(
					analysisId,
					'running',
					40,
					'Checking the alignment in your browser...'
				);
				fileMetricsJSON = readAlignmentWithoutEngine(fileText);
			} else {
				let inputFiles = await cliObj.mount([
					{ name: 'user.nex', data: fileText },
					{ name: 'datareader.bf', data: dataReader },
					{ name: 'datareader_params.ibf', data: datareaderParams(spec.genCodeID) },
					{ name: 'HyPhyGlobals.ibf', data: HyPhyGlobals },
					{ name: 'chooseGeneticCode.def', data: chooseGeneticCode },
					{ name: 'ReadDelimitedFiles.bf', data: ReadDelimitedFiles },
					{ name: 'TreeTools.ibf', data: TreeTools },
					{ name: 'NJ.bf', data: NJ },
					{ name: 'PartitionReader.ibf', data: PartitionReader },
					{ name: 'GrabBag.bf', data: GrabBag }
				]);

				// Run the datareader analysis
				analysisStore.updateAnalysisProgressById(
					analysisId,
					'running',
					40,
					'Analyzing file structure...'
				);
				currentStage = 'exec';
				// argv-array form: Aioli only splits on spaces when the second argument is null.
				// The datareader takes no arguments with spaces today, but the array form is what a
				// future `--code <name>` (see UX item 1.2) would need, and it costs nothing now.
				result = await cliObj.exec('hyphy', ['LIBPATH=/res/', inputFiles[1]]);
				hyphyOut = await result.stdout;

				// Extract meaningful error from HyPhy stdout for better error reporting
				let hyphyError = null;
				if (hyphyOut) {
					const lines = hyphyOut.split('\n').filter((l) => l.trim());
					const errorPatterns = [
						/Expected \d+ sites?, but found \d+/,
						/stop codons? found/i,
						/not a valid/i,
						/divisible by 3/i,
						/at least 3 unique sequences/i,
						/too large/i
					];
					for (const line of lines) {
						if (errorPatterns.some((p) => p.test(line))) {
							hyphyError = line.trim();
							break;
						}
					}
					if (!hyphyError) {
						const errorLine = lines.find((l) => /^Error:/i.test(l.trim()));
						if (errorLine) {
							hyphyError = errorLine.trim().replace(/^Error:\s*/i, '');
						}
					}
				}

				// Check for tree-related messages in datareader output (not an error, just informational)
				const hasTreeParsingMessage =
					hyphyOut.includes('Illegal right hand side in call to Topology') ||
					hyphyOut.includes('tree string is invalid') ||
					hyphyOut.includes('Newick tree spec');

				if (hasTreeParsingMessage) {
					console.log('ℹ️ No valid tree found in file - will use inferred NJ tree');
				}

				// Log any error-like messages for debugging (but don't fail)
				if (hyphyOut.includes('Error') || hyphyOut.includes('error')) {
					const errorLines = hyphyOut
						.split('\n')
						.filter((line) => line.toLowerCase().includes('error'));
					if (errorLines.length > 0) {
						console.warn('HyPhy datareader messages:', errorLines);
					}
				}

				// Process results
				analysisStore.updateAnalysisProgressById(
					analysisId,
					'processing',
					80,
					'Processing file information...'
				);

				let jsonBlob;
				try {
					currentStage = 'download';
					jsonBlob = await cliObj.download('/shared/data/results.json');
				} catch (downloadError) {
					console.error('Failed to download results.json:', downloadError);
					throw new Error(
						hyphyError ||
							'File analysis failed. The file may be in an unsupported format or contain invalid data.'
					);
				}
				const response = await fetch(jsonBlob);
				const blob = await response.blob();
				jsonOut = await blob.text();

				// Validate that we got JSON, not an error page
				if (jsonOut.trim().startsWith('<!') || jsonOut.trim().startsWith('<html')) {
					console.error('Received HTML instead of JSON:', jsonOut.substring(0, 200));
					throw new Error(
						hyphyError ||
							'File analysis failed. Please check that your file is a valid FASTA or NEXUS alignment.'
					);
				}

				try {
					currentStage = 'parse';
					fileMetricsJSON = JSON.parse(jsonOut);
				} catch (parseError) {
					console.error(
						'Failed to parse results JSON:',
						parseError,
						'Content:',
						jsonOut.substring(0, 500)
					);
					throw new Error(
						hyphyError ||
							'File analysis produced invalid results. Please ensure your file is a valid sequence alignment.'
					);
				}

				// If datareader returned an error in JSON, surface it
				if (fileMetricsJSON?.error) {
					currentStage = 'datareader-error';
					fileMetricsStore.set(fileMetricsJSON);
					// Clean up legacy references to "detailed report below" from datareader.bf
					const cleanedError = fileMetricsJSON.error.replace(/\s*\(detailed report below\)/gi, '');
					// Only codon reads can be fixed by choosing another type or code.
					throw new Error(
						spec.dataType === 'codon' ? `${cleanedError}\n${codonFailureHint()}` : cleanedError
					);
				}

				// Datareader.bf always emits a canonical FASTA alongside its JSON so the
				// JS layer can submit a known format downstream regardless of what the
				// user uploaded (PHYLIP, MEGA, CLUSTAL, NEXUS, FASTA). Download and
				// attach it to fileMetricsJSON so it survives IndexedDB caching.
				try {
					const fastaBlobPath = await cliObj.download('/shared/data/user.fasta');
					if (fastaBlobPath && typeof fastaBlobPath === 'string') {
						const fastaResponse = await fetch(fastaBlobPath);
						const fastaBlob = await fastaResponse.blob();
						const canonicalFasta = await fastaBlob.text();
						const trimmed = canonicalFasta?.trim().toLowerCase() ?? '';
						if (canonicalFasta && !trimmed.startsWith('<!') && !trimmed.startsWith('<html')) {
							fileMetricsJSON.canonicalFasta = canonicalFasta;
						}
					}
				} catch (canonicalErr) {
					// Non-fatal: older cached files or a failed write just means downstream
					// code falls back to reading the user's original blob.
					console.warn('Failed to read canonical FASTA from datareader output:', canonicalErr);
				}
			}

			// Set the file and its metrics in the store
			fileMetricsStore.set(fileMetricsJSON);
			alignmentFileStore.set(file);
			applyFileGeneticCode(fileMetricsJSON);

			trackEvent('file-validation-success', {
				format:
					fileMetricsJSON.FILE_INFO?.gencodeid >= 0
						? 'codon'
						: fileMetricsJSON.FILE_INFO?.gencodeid === -1
							? 'nucleotide'
							: 'protein',
				sequenceCount: fileMetricsJSON.FILE_INFO?.sequences || 0,
				siteCount: fileMetricsJSON.FILE_INFO?.sites || 0
			});

			// Extract trees
			trees['nj'] = fileMetricsJSON.FILE_INFO?.nj;
			// Guard the zero-key partition dereference: a present-but-empty or
			// differently-keyed FILE_PARTITION_INFO must not throw mid-upload after
			// stores were already set (issue #181).
			trees['usertree'] = fileMetricsJSON?.FILE_PARTITION_INFO?.['0']?.usertree;

			// Save extracted trees in treeData and update the tree store
			if (trees['nj']) {
				treeData = addTree('nj', trees['nj'], treeData);
			}
			if (trees['usertree']) {
				treeData = addTree('usertree', trees['usertree'], treeData);
			}

			// Save the file metrics as an analysis result in IndexedDB
			analysisStore.updateAnalysisProgressById(
				analysisId,
				'saving',
				90,
				'Saving file information...'
			);
			const completionTimestamp = new Date().getTime();
			await analysisStore.updateAnalysis(analysisId, {
				status: 'completed',
				result: JSON.stringify(fileMetricsJSON),
				completedAt: completionTimestamp
			});

			// Make sure to update the analysis in the store directly for immediate UI refresh
			analysisStore.update((state) => {
				const updatedAnalyses = state.analyses.map((a) =>
					a.id === analysisId
						? {
								...a,
								status: 'completed',
								result: JSON.stringify(fileMetricsJSON),
								completedAt: completionTimestamp
							}
						: a
				);

				return {
					...state,
					analyses: updatedAnalyses
				};
			});

			// Complete progress tracking
			analysisStore.completeAnalysisProgress(true, 'File analysis completed successfully.');

			// Select the new analysis
			selectAnalysis(analysisId);

			// Switch to the data tab to show the file information. A GARD hand-off goes straight to
			// method choice: the file was built to be analysed, and the Data tab is one click back.
			changeTab(event.isGardHandoff ? 'analyze' : 'data');
		} catch (error) {
			console.error('Error handling file upload:', error);
			hyphyOut = `Error: ${error.message}`;

			// Update progress tracking
			analysisStore.completeAnalysisProgress(false, `Error: ${error.message}`);

			// Determine error type and provide appropriate message
			const errorMsg = error.message || '';
			const isTreeError = /Tree|tree|Topology|Newick/.test(errorMsg);

			const errorType = isTreeError
				? 'invalid-tree'
				: errorMsg.includes('divisible by 3')
					? 'not-codon-aligned'
					: errorMsg.includes('stop codon')
						? 'stop-codons'
						: /nucleotide alignment|protein alignment|character states/.test(errorMsg)
							? 'wrong-alphabet'
							: /too large|must include prebuilt/.test(errorMsg)
								? 'dataset-too-large'
								: /at least \d+ unique sequences|No sequences found|No MATRIX block/.test(errorMsg)
									? 'insufficient-sequences'
									: /Aioli|not a valid value for parameter|Invalid parameter choice/.test(errorMsg)
										? 'runtime-error'
										: /format|valid alignment|valid FASTA|valid NEXUS|valid sequence|FASTA data is empty|partition specification|Sequence data found before header|File is empty/i.test(
													errorMsg
											  )
											? 'invalid-format'
											: 'unknown';
			const eventPayload = { errorType, stage: currentStage, source };
			if (errorType === 'unknown' || errorType === 'invalid-format') {
				// Defensive fallback: 338/342 unknown events had no message field in
				// telemetry because error.message was falsy (bare throw, throw {},
				// throw new Error() with no arg). Keep digging until we find a string.
				const fallback = errorMsg || error?.name || error?.toString() || 'No message available';
				eventPayload.message = String(fallback).slice(0, 500);
			}
			trackEvent('file-validation-error', eventPayload);

			// Set validation error for display
			validationError = {
				code: isTreeError ? 'TREE-001' : 'FASTA-999',
				message: isTreeError ? 'Tree parsing issue' : 'File processing error',
				details: error.message,
				type: {
					code: isTreeError ? 'TREE-001' : 'FASTA-999',
					message: isTreeError ? 'Tree parsing issue' : 'File processing error'
				}
			};

			// An edit that the reader rejects is a dead end otherwise: the edited bytes are already in
			// IndexedDB under the same id, so there is nothing left on screen holding the pre-edit
			// alignment. Offer to put it back — as an action, never automatically. Auto-restoring
			// would silently discard work the user just did.
			if (event.isEdited && event.previous instanceof File) {
				const previous = event.previous;
				validationErrorActions = [
					{
						id: 'restore-pre-edit',
						label: 'Restore the alignment from before these edits',
						run: () => handleFileUpload({ target: { files: [previous] }, isEdited: true, previous })
					}
				];
			}
		} finally {
			// MUST be in finally. Re-selecting the same path fires no change event, so a file that
			// failed could not be retried after the user corrected it outside the browser — and the
			// failure loop is exactly the case this exists for.
			resetFileInput(inputEvent);
			// The Run gate is cleared however the re-read ended: success, rejection or throw.
			revalidatingFileId.set(null);
		}
	}

	/**
	 * Make the data type and genetic code controls describe the file on screen. A stored file
	 * carries what it was read as in FILE_INFO.gencodeid, so selecting it must not leave the
	 * controls showing the previous file's choice.
	 */
	function syncUploadSpecFromFile(metrics) {
		const info = metrics?.FILE_INFO;
		const dataType = dataTypeFromFileInfo(info);
		if (!dataType) return;
		const id = Number(info.gencodeid ?? 0);
		uploadSpec.set({
			dataType,
			geneticCodeId: GENETIC_CODES.some((c) => c.id === id) ? id : 0
		});
	}

	/**
	 * Start the method form on the genetic code the file was read under, so a mitochondrial file is
	 * analysed as mitochondrial unless the user changes it there. The form is not mounted while the
	 * Data tab is showing, so writing the shared config is how the value reaches it.
	 */
	function applyFileGeneticCode(metrics) {
		const info = metrics?.FILE_INFO;
		if (dataTypeFromFileInfo(info) !== 'codon') return;
		const entry = GENETIC_CODES.find((c) => c.id === Number(info.gencodeid ?? 0));
		if (!entry) return;
		analysisConfig.update((state) => ({
			...state,
			geneticCode: entry.hyphy,
			geneticCodeId: entry.id
		}));
	}

	/**
	 * The data type or genetic code changed: read the file on screen again under the new choice.
	 * Works for a file that was rejected too (it is stored before it is read), which is the case
	 * that matters: a mitochondrial alignment fails under the Universal code, and choosing the right
	 * code is the fix.
	 */
	async function handleSpecChange() {
		const id = $currentFile?.id;
		if (!id) return;
		try {
			const stored = await persistentFileStore.getFile(id);
			if (!stored) return;
			revalidatingFileId.set(id);
			await handleFileUpload({ isSelection: true, isRecheck: true, fileId: id, file: stored });
		} catch (err) {
			console.error('Failed to re-check file:', err);
			revalidatingFileId.set(null);
		}
	}

	/**
	 * "Save edits" in the alignment viewer. The viewer now hands the edited alignment back rather
	 * than writing the stores itself, because writing them left `fileMetricsStore.canonicalFasta`
	 * — the exact bytes every runner submits — describing the PRE-edit alignment. Re-entering the
	 * normal upload path is the whole fix: it clears the descriptor stores, re-runs datareader,
	 * regenerates canonicalFasta and files a fresh datareader analysis.
	 */
	function handleAlignmentEdited(event) {
		const { file: editedFile, previous } = event.detail ?? {};
		if (!editedFile) return;

		validationErrorActions = [];
		file = editedFile;
		return applyAlignmentEdits(editedFile, {
			// uploadFile replaces the same-name record in place, so the id does not change and the
			// analysis history stays attached.
			fileId: $currentFile?.id ?? null,
			setRevalidating: (id) => revalidatingFileId.set(id),
			revalidate: (f) => handleFileUpload({ target: { files: [f] }, isEdited: true, previous })
		});
	}

	// Toggle the stdout visibility
	const toggleStdOut = () => {
		isStdOutVisible = !isStdOutVisible;
	};

	// Toggle showing all history vs. just current file
	const toggleHistoryView = () => {
		showAllHistory = !showAllHistory;
	};

	// Toggle batch export view
	const toggleBatchExport = () => {
		showBatchExport = !showBatchExport;
	};

	// Handle validation results
	function handleValidated(event) {
		const results = event.detail;

		if (!results.valid && results.errors.length > 0) {
			validationError = results.errors[0];
		} else {
			validationError = null;
		}
	}

	// Handle using repaired FASTA file
	function handleUseRepaired(event) {
		const { content, name } = event.detail;

		if (content) {
			// Create a new file object from the repaired content
			const repairedFile = new File([content], name, {
				type: 'application/octet-stream'
			});

			// Process the repaired file
			file = repairedFile;
			handleFileUpload({ target: { files: [repairedFile] }, isRepaired: true });
		}
	}

	// A screened NEXUS built from a GARD result (GardHandoff.svelte) is registered like an upload
	// and the user lands on method choice with it selected. Taken once the page has loaded its saved
	// files, so the return-visit selection in onMount cannot overwrite it.
	$: if (!loading && $pendingScreenedFile) takeGardHandoff();

	async function takeGardHandoff() {
		const handoffFile = $pendingScreenedFile;
		pendingScreenedFile.set(null);
		if (!handoffFile) return;
		file = handoffFile;
		await handleFileUpload({ target: { files: [handoffFile] }, isGardHandoff: true });
	}

	// Handle demo file selection
	function handleDemoFileSelect(event) {
		const { file, metadata } = event.detail;

		if (file) {
			// Process the demo file
			handleFileUpload({
				target: { files: [file] },
				isSelection: false,
				isDemo: true,
				metadata
			});
		}
	}

	// Handle tree selection changes
	function handleTreeChange(newTreeId, taggedNewick) {
		selectedTree = newTreeId;

		// Update tree data in store if we have a tagged Newick
		if (taggedNewick) {
			treeData = updateTaggedTree(newTreeId, taggedNewick, treeData);
		}
	}

	// Track tab changes with analytics
	function changeTab(newTab) {
		if (newTab !== activeTab) {
			trackEvent('tab-changed', { from_tab: activeTab, to_tab: newTab });
			activeTab = newTab;
		}
	}

	// Resync the descriptor stores (alignment/metrics/trees) to a given file so they describe the file
	// that currentFile now points at. Used by the re-run path, which otherwise only flips currentFile
	// and leaves the descriptor stores holding a different file's fasta+tree (issue #168).
	//
	// The body lives in lib/utils/descriptorSync.js so it can be tested. As a local function here it
	// had no seam a unit test could reach, which left the most dangerous of the state findings
	// unverified.
	async function syncDescriptorStoresForFile(fileId) {
		const synced = await syncDescriptorStores(fileId, {
			loadFile: (id) => persistentFileStore.getFile(id),
			analyses: $analysisStore.analyses
		});
		if (synced.file) file = synced.file;
		if (synced.metrics) fileMetricsJSON = synced.metrics;
		trees = synced.trees;
		treeData = synced.treeData;
	}

	// Handle tab switching events from child components
	async function handleSwitchTab(event) {
		if (event.detail && event.detail.tabName) {
			changeTab(event.detail.tabName);

			// If we have an analysis ID, select it
			if (event.detail.analysisId) {
				selectAnalysis(event.detail.analysisId);
			}

			// Handle re-run: restore the configuration that run was made with, not just its method.
			if (event.detail.rerun && event.detail.tabName === 'analyze') {
				// ONE source of truth for the configuration: the analysisConfig store. The page-level
				// `selectedMethod` used to be a second one, and it never reached MethodSelector anyway
				// (AnalyzeTab took the prop and did not forward it), which is how "Re-run" came to
				// restore nothing at all.
				const record = ($analysisStore.analyses ?? []).find(
					(a) => a.id === event.detail.analysisId
				);
				analysisConfig.restoreFrom(record ?? { method: event.detail.method }, methodKeys);

				// Set the current file if provided, and resync the descriptor stores so
				// alignment/metrics/tree describe the re-run file rather than the
				// previously-loaded one (issue #168).
				if (event.detail.fileId) {
					persistentFileStore.setCurrentFile(event.detail.fileId);
					await syncDescriptorStoresForFile(event.detail.fileId);
				}
			}
		}
	}

	// Handle page unload warning for running analyses
	function handleBeforeUnload(event) {
		// Check if there are any running analyses (WASM or backend)
		let hasRunningWasmAnalyses = false;
		let hasRunningBackendAnalyses = false;
		const unsubscribe = activeAnalyses.subscribe((active) => {
			hasRunningWasmAnalyses = active.some(
				(a) =>
					a.metadata?.executionMode === 'wasm' &&
					!['completed', 'error', 'cancelled', 'interrupted'].includes(a.status)
			);
			hasRunningBackendAnalyses = active.some(
				(a) =>
					a.metadata?.executionMode === 'backend' &&
					!['completed', 'error', 'cancelled', 'interrupted', 'connection_lost'].includes(a.status)
			);
		});
		unsubscribe();

		if (hasRunningWasmAnalyses) {
			// Standard way to trigger browser's leave confirmation dialog
			event.preventDefault();
			// Modern browsers require returnValue to be set
			event.returnValue = 'You have running analyses that will be interrupted if you leave.';
			return event.returnValue;
		}

		// For backend analyses, show a less severe warning (they can be reconnected)
		if (hasRunningBackendAnalyses) {
			event.preventDefault();
			event.returnValue =
				'You have backend analyses running. They will continue on the server, but you may need to wait for reconnection.';
			return event.returnValue;
		}
	}

	// Handle navigation from a toast action or a run row.
	//
	// Two callers, one reason. The event carries the analysis it is about, because switching tabs
	// alone was not enough: the detail pane renders whatever was selected before, so "See what
	// happened" on a failed run, or "View results" on a finished one, could land the user on an
	// unrelated analysis — or, on a fresh upload, on the invisible datareader job.
	function handleNavigateToResults(event) {
		const analysisId = event?.detail?.analysisId;
		if (analysisId) selectAnalysis(analysisId);
		changeTab('results');
	}

	// Set up beforeunload handler
	if (browser) {
		window.addEventListener('beforeunload', handleBeforeUnload);
		window.addEventListener('navigate-to-results', handleNavigateToResults);
	}

	// Clean up event handlers on component destroy
	onDestroy(() => {
		if (browser) {
			window.removeEventListener('beforeunload', handleBeforeUnload);
			window.removeEventListener('navigate-to-results', handleNavigateToResults);
		}
	});
</script>

<svelte:window on:switchTab={handleSwitchTab} />

<div class="container mx-auto min-h-screen bg-brand-ghost">
	{#if loading}
		<div class="flex h-screen flex-col items-center justify-center px-4 text-center">
			<div class="loader mb-premium-md"></div>
			<p class="text-lg font-semibold text-brand-royal sm:text-premium-header">
				Loading the HyPhy analysis engine
			</p>
			<!-- Name the cost. It is a 6.4 MB download and the whole app is blocked on it; a bare
			     spinner makes a normal wait indistinguishable from a hang. -->
			<p class="text-text-muted mt-2 max-w-md text-sm">
				About 6 MB, downloaded once and cached in your browser after this.
			</p>
			{#if engineSlow}
				<p class="mt-4 max-w-md text-sm text-amber-700">
					This is taking longer than usual. The download is still running — on a slow connection it
					can take a few minutes. If it never finishes, reload the page to start over.
				</p>
			{/if}
		</div>
	{:else}
		<div class="pb-6 sm:pb-premium-xl">
			<h1
				class="mb-4 text-xl font-bold tracking-premium-tight text-text-rich sm:mb-premium-xl sm:text-premium-headline"
			>
				Sequence Analysis Platform
			</h1>

			<WalrusCard />

			<LegacyMethodsCard />

			{#if engineError}
				<!-- The engine only powers Local execution and the HyPhy file reader. Everything else, the
				     backend included, works without it, so this is a notice and not a replacement page. -->
				<div
					class="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900"
					role="status"
					data-testid="engine-unavailable-notice"
				>
					<p class="font-semibold">Local execution is unavailable</p>
					<p class="mt-1">
						The HyPhy analysis engine that runs analyses in your browser could not be loaded. You
						can still upload and check alignments and run every method on the backend server. Some
						institutional networks block or rewrite <code class="rounded bg-amber-100 px-1"
							>.wasm</code
						> files, and a few browsers have no WebAssembly support.
					</p>
					<p class="mt-2 break-words rounded bg-white/70 p-2 font-mono text-xs">
						{engineError.message}
					</p>
					<div class="mt-3 flex flex-wrap gap-3">
						<button
							class="rounded bg-amber-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-amber-700"
							onclick={() => retryEngineLoad()}
						>
							Try again
						</button>
						<button
							class="rounded border border-amber-300 bg-white px-3 py-1.5 text-xs font-medium text-amber-800 hover:bg-amber-100"
							onclick={() => retryEngineLoad({ clearCache: true })}
						>
							Clear cached engine and retry
						</button>
					</div>
				</div>
			{/if}

			<!-- PRIME Feature Card -->
			{#if !primeCardDismissed}
				<div class="prime-card">
					<button
						class="prime-card-close"
						onclick={() => (primeCardDismissed = true)}
						aria-label="Dismiss"
					>
						<X size={14} />
					</button>
					<div class="prime-card-inner">
						<div class="prime-card-icon">
							<FlaskConical size={24} />
						</div>
						<div class="prime-card-content">
							<h3 class="prime-card-title">Introducing PRIME</h3>
							<p class="prime-card-subtitle">Property-Informed Models of Evolution</p>
							<p class="prime-card-desc">
								Characterize physicochemical selection in protein evolution. PRIME incorporates
								amino acid properties like molecular volume, hydropathy, and structural propensities
								to resolve the biophysical basis of selective constraint.
							</p>
							<div class="prime-card-actions">
								<a
									href="https://www.biorxiv.org/content/10.64898/2026.03.09.710461v1"
									target="_blank"
									rel="noopener noreferrer"
									class="prime-card-btn-preprint"
								>
									Read the preprint <ExternalLink size={13} />
								</a>
							</div>
						</div>
					</div>
				</div>
			{/if}

			<!-- Main Tabbed Interface with Smart Navigation -->
			<SmartTabNavigation {activeTab} onChange={changeTab} />

			<!-- Tab Content with Progressive Enhancement -->
			<!-- Single panel for all three tabs: only one is mounted at a time, so `aria-controls`
			     on every tab resolves here and aria-labelledby tracks whichever tab is active. -->
			<div id="tab-panel" role="tabpanel" aria-labelledby={'tab-' + activeTab}>
				{#if activeTab === 'data'}
					<!-- Data Tab -->
					<DataTab
						{handleFileUpload}
						{handleDemoFileSelect}
						{validationError}
						{validationErrorActions}
						{fileMetricsJSON}
						{handleValidated}
						{handleUseRepaired}
						{handleAlignmentEdited}
						{handleSpecChange}
						{activeTab}
						onChange={changeTab}
					/>
				{:else if activeTab === 'analyze'}
					<!-- Analyze Tab -->
					<AnalyzeTab
						{methodConfig}
						{runMethod}
						{hyphyOut}
						{isStdOutVisible}
						{toggleStdOut}
						{showAllHistory}
						{selectAnalysis}
						{activeTab}
						onChange={changeTab}
					/>
				{:else if activeTab === 'results'}
					<!-- Results Tab -->
					<ResultsTab
						{selectedAnalysisId}
						{selectAnalysis}
						{showAllHistory}
						{showBatchExport}
						{toggleBatchExport}
						{activeTab}
						onChange={changeTab}
					/>
				{/if}
			</div>
		</div>
	{/if}
</div>

<!-- Rendered at the page root so it overlays whichever tab is open. -->
<FileConflictPrompt conflict={fileConflict} on:choose={(e) => resolveFileConflict?.(e.detail)} />

<style>
	.loader {
		border: 16px solid var(--tw-border-platinum, #f1f5f9);
		border-top: 16px solid var(--tw-brand-royal, #7c3aed);
		border-radius: 50%;
		width: 120px;
		height: 120px;
		animation: spin 2s cubic-bezier(0.4, 0, 0.2, 1) infinite;
	}

	@keyframes spin {
		0% {
			transform: rotate(0deg);
		}
		100% {
			transform: rotate(360deg);
		}
	}

	/* PRIME Feature Card */
	.prime-card {
		position: relative;
		margin-bottom: 1rem;
		border-radius: 12px;
		border: 1px solid #e9d5ff;
		background: linear-gradient(135deg, #faf5ff 0%, #f3e8ff 50%, #ede9fe 100%);
		overflow: hidden;
	}

	.prime-card::before {
		content: '';
		position: absolute;
		top: 0;
		left: 0;
		right: 0;
		height: 3px;
		background: linear-gradient(90deg, #7c3aed, #c2410c);
	}

	.prime-card-close {
		position: absolute;
		top: 10px;
		right: 10px;
		padding: 4px;
		border-radius: 6px;
		color: #9ca3af;
		cursor: pointer;
		transition: all 200ms;
	}

	.prime-card-close:hover {
		color: #6b7280;
		background: rgba(0, 0, 0, 0.05);
	}

	.prime-card-inner {
		display: flex;
		align-items: flex-start;
		gap: 16px;
		padding: 20px 24px;
	}

	.prime-card-icon {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 48px;
		height: 48px;
		border-radius: 12px;
		background: linear-gradient(135deg, #7c3aed, #6d28d9);
		color: white;
		flex-shrink: 0;
	}

	.prime-card-content {
		flex: 1;
		min-width: 0;
	}

	.prime-card-title {
		font-size: 16px;
		font-weight: 700;
		color: #111827;
		margin: 0;
		line-height: 1.2;
	}

	.prime-card-subtitle {
		font-size: 13px;
		font-weight: 500;
		color: #7c3aed;
		margin: 2px 0 0;
	}

	.prime-card-desc {
		font-size: 13px;
		color: #475569;
		margin: 8px 0 0;
		line-height: 1.5;
	}

	.prime-card-actions {
		display: flex;
		align-items: center;
		gap: 12px;
		margin-top: 12px;
		flex-wrap: wrap;
	}

	.prime-card-btn-preprint {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		padding: 6px 14px;
		font-size: 13px;
		font-weight: 600;
		color: white;
		background: #7c3aed;
		border-radius: 6px;
		text-decoration: none;
		transition: background 200ms;
	}

	.prime-card-btn-preprint:hover {
		background: #6d28d9;
	}

	@media (max-width: 639px) {
		.prime-card-inner {
			padding: 16px;
		}

		.prime-card-icon {
			display: none;
		}

		.prime-card-desc {
			display: none;
		}
	}
</style>
