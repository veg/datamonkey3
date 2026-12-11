/**
 * WASM Analysis Runner - Handles client-side analysis execution via WebAssembly
 * Uses the Aioli library to run HyPhy analyses locally in the browser
 */

import { BaseAnalysisRunner } from './BaseAnalysisRunner.js';
import { aioliStore } from '../../stores/aioli.js';
import { toastStore } from '../../stores/toast.js';
import { get } from 'svelte/store';
import { getCachedOrCompute } from '../utils/cacheUtils.js';
import { buildWasmCacheKey } from '../utils/analysisCacheKey.js';
import { sanitizeSequenceNames } from '../utils/fastaValidation.js';
import { safeParseJSON } from '../utils/jsonUtils.js';
import { canonicalGeneticCodeName } from '../config/geneticCodes.js';
import { dataTypeFromFileInfo, hyphyDataTypeArg } from '../utils/dataType.js';
import { fileMetricsStore } from '../../stores/fileInfo.js';

/**
 * hyphy-analyses custom analyses that are NOT packed into the WASM /res/ image.
 * These `.bf` files are vendored under static/hyphy-analyses/ and mounted into the
 * WASM filesystem at runtime (their libv3/SelectionAnalyses/TemplateModels
 * dependencies are already present in the packed image). Keyed by lowercased method.
 */
const CUSTOM_ANALYSIS_BATCH_FILES = {
	nrm: {
		url: '/hyphy-analyses/NucleotideNonREV/NRM.bf',
		fileName: 'NRM.bf'
	}
};

/**
 * Resolve a `branchesToTest` UI value to the string HyPhy's `--branches` argument accepts.
 *
 * Two legacy values reach here from configs saved by older releases (the current selector no longer
 * offers either — see methodAdvancedOptions.js and issue #192):
 *   - 'Unlabeled' → 'Unlabeled branches', HyPhy's exact enum. Passing 'Unlabeled' verbatim makes
 *     HyPhy reject the run *after* the full model fit with "'Unlabeled' is not a valid choice".
 *   - 'Custom' was a UI-only mode whose companion text field was never wired to either runner, so it
 *     reached HyPhy verbatim and was rejected the same way. There is no branch set to send for it, so
 *     we throw at configuration time (before the fit) rather than let the run burn minutes and fail.
 *
 * @param {string} value raw branchesToTest value
 * @returns {string} the value to hand to --branches
 */
function resolveBranchesValue(value) {
	if (value === 'Unlabeled') return 'Unlabeled branches';
	if (value === 'Custom') {
		throw new Error(
			'The "Custom" branch option is no longer supported. Select branches interactively on the ' +
				'tree, or choose All / Internal / Leaves / Unlabeled branches.'
		);
	}
	return String(value || 'All');
}

/**
 * Strip embedded trees from alignment data
 * Both NEXUS and FASTA files can contain embedded trees that take precedence over separate tree files
 */
function stripEmbeddedTrees(alignmentData) {
	console.log('🌳 WASM: Checking for embedded trees in alignment data...');
	let cleaned = alignmentData;

	// Handle NEXUS format - look for TREES blocks
	if (alignmentData.toLowerCase().includes('#nexus')) {
		const treesBlockRegex = /begin\s+trees\s*;.*?end\s*;/gis;
		const hasTreesBlock = treesBlockRegex.test(alignmentData);

		if (hasTreesBlock) {
			console.log('🌳 WASM: Found embedded TREES block in NEXUS file, removing it...');
			cleaned = alignmentData.replace(treesBlockRegex, '');
			console.log('🌳 WASM: Stripped TREES block from NEXUS file');
		}
	}

	// Handle FASTA format - look for Newick trees appended at the end
	const lines = cleaned.split('\n');
	const filteredLines = [];

	for (let i = 0; i < lines.length; i++) {
		const line = lines[i].trim();

		// Check if this looks like a Newick tree (starts with parenthesis, contains colons and semicolon)
		if (line.startsWith('(') && line.includes(':') && line.includes(';')) {
			console.log('🌳 WASM: Found appended Newick tree in FASTA file, removing it...');
			// Skip this line
			continue;
		}

		// Keep all other lines
		filteredLines.push(lines[i]);
	}

	const result = filteredLines.join('\n');

	if (result !== alignmentData) {
		console.log('🌳 WASM: Stripped embedded tree from alignment file');
	}

	return result;
}

class WasmAnalysisRunner extends BaseAnalysisRunner {
	constructor() {
		super();
		this.isInitialized = false;
	}

	/**
	 * Initialize WASM environment
	 */
	async initialize() {
		if (this.isInitialized) return;

		const cliObj = get(aioliStore);
		if (!cliObj) {
			throw new Error('Aioli CLI object not available. Please initialize WASM first.');
		}

		this.isInitialized = true;
	}

	/**
	 * Run analysis using WebAssembly
	 */
	/**
	 * @param {object} [inputOptions]
	 * @param {boolean} [inputOptions.partitioned] fastaData is the original multi-partition NEXUS;
	 *   it is sent to HyPhy untouched (no tree stripping, no renaming) so its CHARSETs survive.
	 * @param {boolean} [inputOptions.useFileTrees] additionally send no --tree, so HyPhy reads one
	 *   tree per partition from the NEXUS TREES block. treeData is then ignored.
	 */
	async runAnalysis(method, config, fastaData, treeData, fileId = null, inputOptions = {}) {
		console.log('🚀 WasmAnalysisRunner.runAnalysis called with:', {
			method,
			fastaDataLength: fastaData?.length || 0,
			treeDataLength: treeData?.length || 0,
			configKeys: Object.keys(config || {}),
			config: config
		});

		console.log('🌳 TREE DEBUG - Input tree data:');
		console.log('Tree data length:', treeData?.length || 0);
		if (treeData) {
			console.log(
				'Tree preview:',
				treeData.substring(0, 300) + (treeData.length > 300 ? '...' : '')
			);
			console.log('Tree contains {FG} tags:', treeData.includes('{FG}'));
		} else {
			console.log('No tree data provided');
		}

		// Validate input using base class method (includes codon alignment check)
		this.validateInput(fastaData, treeData, method, config, inputOptions);

		// Ensure WASM is initialized
		await this.initialize();

		// Create analysis entry in store
		const analysisId = await this.createAnalysis(fileId, method.toUpperCase());
		const jobId = this.generateJobId(method);

		// Track this analysis
		this.activeAnalyses.set(jobId, analysisId);

		try {
			// Build arguments preview for tracking (before actual execution)
			const argsPreview = this.buildArgumentsPreview(
				method,
				config,
				inputOptions.useFileTrees ? '' : treeData
			);

			// Start analysis tracking using base class method
			this.startAnalysisTracking(analysisId, method, 'wasm', null, argsPreview);

			// Content-addressed key: alignment, tree, method, options and engine version. A null key
			// (no Web Crypto) skips the cache instead of risking a collision.
			const cacheKey = await buildWasmCacheKey(
				method,
				// partitioned/useFileTrees change what HyPhy is given, so they are part of the key
				{
					...config,
					__input: {
						partitioned: !!inputOptions.partitioned,
						useFileTrees: !!inputOptions.useFileTrees
					}
				},
				fastaData,
				treeData
			);
			const compute = () =>
				this.executeWasmAnalysis(analysisId, method, config, fastaData, treeData, inputOptions);

			const result = cacheKey
				? await getCachedOrCompute(cacheKey, compute, 30 * 60 * 1000) // 30 minute cache
				: { ...(await compute()), cached: false };

			// Complete the analysis
			await this.completeAnalysis(analysisId, true, result.json || result);
			this.activeAnalyses.delete(jobId);

			console.log(
				`Analysis ${method} completed successfully${result.cached ? ' (from cache)' : ''}`
			);

			return {
				analysisId,
				jobId,
				message: `Analysis completed ${result.cached ? '(from cache)' : ''}`
			};
		} catch (error) {
			console.error('❌ WASM analysis execution failed:', error);
			await this.completeAnalysis(analysisId, false, null, error.message);
			this.activeAnalyses.delete(jobId);
			throw error;
		}
	}

	/**
	 * Execute the actual WASM analysis
	 */
	async executeWasmAnalysis(analysisId, method, config, fastaData, treeData, inputOptions = {}) {
		const cliObj = get(aioliStore);

		this.updateProgress(analysisId, 'mounting', 10, 'Preparing analysis files...');

		// A partitioned NEXUS goes to HyPhy as the user wrote it: stripping its TREES block would
		// discard the per-partition trees, and the renaming below only understands FASTA headers.
		// HyPhy reads the file's names and trees the same way, so they agree with each other.
		let sanitizedFasta;
		let sanitizedTree;
		if (inputOptions.partitioned) {
			sanitizedFasta = fastaData;
			sanitizedTree = inputOptions.useFileTrees ? '' : treeData;
		} else {
			// Strip any embedded trees from alignment data (NEXUS or FASTA)
			const cleanedFastaData = stripEmbeddedTrees(fastaData);

			// Sanitize sequence names to remove characters invalid in Newick format
			({ sanitizedFasta, sanitizedTree } = sanitizeSequenceNames(cleanedFastaData, treeData));
		}

		// Create temporary file from cleaned FASTA data
		const inputFile = new File([sanitizedFasta], 'user.nex', { type: 'text/plain' });

		// Prepare files to mount
		const filesToMount = [{ name: 'user.nex', data: sanitizedFasta }];

		// Add tree file if provided
		if (sanitizedTree && sanitizedTree.trim()) {
			console.log('🌳 TREE DEBUG - Tree data being mounted:');
			console.log('Tree length:', sanitizedTree.length);
			console.log(
				'Tree content (first 200 chars):',
				sanitizedTree.substring(0, 200) + (sanitizedTree.length > 200 ? '...' : '')
			);
			console.log('Tree has {FG} tags:', sanitizedTree.includes('{FG}'));
			console.log('🌳🔥 FULL TREE FILE CONTENTS BEING WRITTEN TO /shared/data/user.tree:');
			console.log('=== START TREE FILE ===');
			console.log(sanitizedTree);
			console.log('=== END TREE FILE ===');
			filesToMount.push({ name: 'user.tree', data: sanitizedTree });
		}

		// Some analyses (e.g. NRM) are hyphy-analyses custom batch files that are NOT
		// packed into the WASM /res/ image. Vendor them under static/hyphy-analyses/
		// and mount the required one at runtime. All of their LoadFunctionLibrary
		// dependencies (libv3/*, SelectionAnalyses/modules/*, TemplateModels/*) ARE
		// already in /res/, so only the top-level .bf needs mounting.
		const customAnalysisPath = CUSTOM_ANALYSIS_BATCH_FILES[method.toLowerCase()];
		let mountedCustomBatchFile = null;
		if (customAnalysisPath) {
			const bfResponse = await fetch(customAnalysisPath.url);
			if (!bfResponse.ok) {
				throw new Error(
					`Failed to fetch custom analysis batch file for ${method}: ${customAnalysisPath.url} (${bfResponse.status})`
				);
			}
			const bfText = await bfResponse.text();
			filesToMount.push({ name: customAnalysisPath.fileName, data: bfText });
		}

		// Mount the files
		const inputFiles = await cliObj.mount(filesToMount);

		// The custom batch file (if any) is the last entry we pushed onto filesToMount.
		if (customAnalysisPath) {
			mountedCustomBatchFile = inputFiles[inputFiles.length - 1];
		}

		this.updateProgress(analysisId, 'running', 20, 'Building analysis command...');

		// Build arguments as an argv ARRAY — one shell token per element, never
		// "--flag value" in a single string. Aioli's exec() only splits on spaces when it is
		// handed a command string, so under the old form any value containing a space was torn
		// apart before HyPhy saw it. See the exec() call below for the full mechanism.
		const args = [];
		args.push('--alignment', inputFiles[0]);

		// Add tree argument if tree data was provided
		if (sanitizedTree && sanitizedTree.trim()) {
			args.push('--tree', inputFiles[1]);
		}

		// NRM (nucleotide non-reversibility) writes its JSON to <alignment>.NRM.json by
		// default; pass --output explicitly so the result path matches what we download
		// below, regardless of how the batch file derives its default.
		if (method.toLowerCase() === 'nrm') {
			args.push('--output', `${inputFiles[0]}.NRM.json`);
		}

		// Contrast-FEL's batch file defaults its output to <alignment>.FEL.json, but the result
		// is downloaded below as <alignment>.CONTRAST-FEL.json, so name the file explicitly.
		if (method.toLowerCase() === 'contrast-fel') {
			args.push('--output', `${inputFiles[0]}.CONTRAST-FEL.json`);
		}

		// Map configuration parameters to HyPhy command line arguments
		for (const [key, value] of Object.entries(config)) {
			if (
				key !== 'tree' &&
				key !== 'method' &&
				key !== 'executionMode' &&
				key !== 'interactiveTree' &&
				key !== 'selectedBranchCount' &&
				key !== 'selectedBranchNames' &&
				key !== 'branchSet1' &&
				key !== 'branchSet2' &&
				key !== 'testBranches' &&
				key !== 'referenceBranches' &&
				key !== 'variant' &&
				// UI-side companion of geneticCode. HyPhy's CLI takes the NAME, not the id;
				// without this skip the generic branch below emitted a bogus
				// '--genetic-code-id 0' on every local run.
				key !== 'geneticCodeId'
			) {
				// Handle specific FEL parameter mappings
				if (key === 'branchesToTest') {
					// Handle branch selection - convert Interactive to FG for HyPhy
					// EXCEPT for Contrast-FEL which uses --branch-set parameters instead
					if (value === 'Interactive') {
						if (method.toLowerCase() === 'contrast-fel') {
							console.log(
								'🌳 WASM - Skipping --branches FG for Contrast-FEL (uses --branch-set instead)'
							);
							// Skip - Contrast-FEL uses --branch-set parameters
						} else if (method.toLowerCase() === 'relax') {
							console.log(
								'🌳 WASM - Skipping --branches FG for RELAX (uses --test and --reference instead)'
							);
							// Skip - RELAX uses --test and --reference parameters
						} else {
							console.log('🌳 WASM - Converting Interactive to FG for HyPhy');
							args.push('--branches', 'FG');
						}
					} else {
						// Always pass --branches explicitly (including 'All') to avoid
						// stale state issues with Emscripten's callMain between invocations.
						// resolveBranchesValue maps legacy 'Unlabeled' → 'Unlabeled branches' and
						// rejects the unwired 'Custom' mode before the run. Issue #192.
						args.push('--branches', resolveBranchesValue(value));
					}
				} else if (key === 'propertySet') {
					// PRIME property set parameter
					args.push('--property-set', String(value));
				} else if (key === 'imputeStates') {
					// PRIME impute states parameter
					args.push('--impute-states', String(value));
				} else if (key === 'geneticCode') {
					// HyPhy's CLI takes the code's NAME, not the numeric id, and the shipped engine
					// accepts only the identifiers it declares — hyphenated ones like
					// 'Vertebrate-mtDNA'. Normalise the spellings older builds stored so a saved
					// config keeps running the code it names instead of being rejected outright.
					// See src/lib/config/geneticCodes.js for where that list comes from.
					const codeName = canonicalGeneticCodeName(String(value));
					console.log('🧬 WASM - Using genetic code:', codeName);
					args.push('--code', codeName);
				} else if (key === 'datatype') {
					// GARD's data type. HyPhy's option is called `type`, and it spells protein
					// 'amino-acid'; passing `--datatype` left GARD reading every file as nucleotides.
					args.push('--type', hyphyDataTypeArg(String(value)));
				} else if (key === 'posteriorMethod') {
					// FADE's estimator. The key cannot be `method`: that name is the analysis itself and is
					// skipped above.
					args.push('--method', String(value));
				} else if (key === 'concentrationParameter') {
					// FADE declares this one with an underscore, so the kebab-case fall-through would
					// send a flag HyPhy does not know.
					args.push('--concentration_parameter', String(value));
				} else if (key === 'srv') {
					// Synonymous rate variation
					args.push('--srv', String(value));
				} else if (key === 'multipleHits') {
					// Multiple hits parameter
					if (value !== 'None') {
						args.push('--multiple-hits', String(value));
					}
				} else if (key === 'siteMultihit') {
					// Site multihit parameter (only when multiple hits enabled)
					if (config.multipleHits && config.multipleHits !== 'None') {
						args.push('--site-multihit', String(value));
					}
				} else if (key === 'resample' && value > 0) {
					// Bootstrap resampling
					args.push('--resample', String(value));
				} else if (key === 'confidenceIntervals') {
					// Confidence intervals
					args.push('--ci', value ? 'Yes' : 'No');
				} else if (key === 'blb') {
					// Bag of Little Bootstrap parameter for aBSREL
					args.push('--blb', String(value));
				} else if (key === 'pValueThreshold') {
					// P-value threshold (custom parameter, not standard HyPhy)
					// This would be handled post-processing
					continue;
				} else if (key === 'steps') {
					// BGM chain length steps
					args.push('--steps', String(value));
				} else if (key === 'burnIn') {
					// BGM burn-in samples
					args.push('--burn-in', String(value));
				} else if (key === 'samples') {
					// BGM samples
					args.push('--samples', String(value));
				} else if (key === 'maxParents') {
					// BGM maximum parents per node
					args.push('--max-parents', String(value));
				} else if (key === 'minSubs') {
					// BGM minimum substitutions per site
					args.push('--min-subs', String(value));
				} else if (key === 'rates') {
					// Multi-Hit rate classes parameter
					args.push('--rates', String(value));
				} else if (key === 'rate_classes') {
					// NRM rate classes parameter (convert underscore to hyphen)
					args.push('--rate-classes', String(value));
				} else if (key === 'triple_islands') {
					// Multi-Hit triple islands parameter (convert underscore to hyphen)
					args.push('--triple-islands', String(value));
				} else if (key === 'mode') {
					// RELAX mode parameter - skip if default value to avoid space-in-value issues
					// "Classic mode" is the default, so we only need to pass it if different
					if (value !== 'Classic mode') {
						// For now, only Classic mode is supported, so this shouldn't happen
						console.warn('🚨 WASM - Non-default mode value:', value);
					}
					// Skip passing --mode parameter
				} else if (typeof value === 'boolean') {
					// Boolean parameters
					args.push(`--${key.replace(/([A-Z])/g, '-$1').toLowerCase()}`, value ? 'Yes' : 'No');
				} else if (value !== null && value !== undefined && value !== '') {
					// All other parameters. Values containing spaces are safe now that each
					// argv token is its own array element.
					args.push(`--${key.replace(/([A-Z])/g, '-$1').toLowerCase()}`, String(value));
				}
			}
		}

		// Add Contrast-FEL branch set parameters (repeatable --branch-set with tag names)
		if (method.toLowerCase() === 'contrast-fel') {
			if (config.branchSet1) {
				console.log('🌳 WASM - Adding Contrast-FEL branch-set:', config.branchSet1);
				args.push(`--branch-set`);
				args.push(config.branchSet1);
			}
			if (config.branchSet2) {
				console.log('🌳 WASM - Adding Contrast-FEL branch-set:', config.branchSet2);
				args.push(`--branch-set`);
				args.push(config.branchSet2);
			}
		}

		// Add RELAX test and reference branch parameters
		if (method.toLowerCase() === 'relax') {
			if (config.testBranches) {
				console.log('🌳 WASM - Adding RELAX test branches:', config.testBranches);
				args.push('--test');
				args.push(config.testBranches);
			}
			if (config.referenceBranches) {
				console.log('🌳 WASM - Adding RELAX reference branches:', config.referenceBranches);
				args.push('--reference');
				args.push(config.referenceBranches);
			}
		}

		// Add method-specific default arguments for BGM.
		// Flags are their own argv tokens now, so an exact match is both correct and cheaper
		// than the substring scan this used to do.
		if (method.toLowerCase() === 'bgm') {
			// BGM requires explicit data type specification: whatever datareader read the file as.
			if (!args.includes('--type')) {
				args.push(
					'--type',
					hyphyDataTypeArg(dataTypeFromFileInfo(get(fileMetricsStore)?.FILE_INFO))
				);
			}
			// BGM requires branches specification
			if (!args.includes('--branches')) {
				args.push('--branches', 'All');
			}
		}

		// Map method names to HyPhy batch file paths (relative to LIBPATH/TemplateBatchFiles/)
		// Using explicit paths avoids issues with method name resolution across multiple callMain invocations
		const methodBatchFileMap = {
			'multi-hit': 'SelectionAnalyses/FitMultiModel.bf',
			multihit: 'SelectionAnalyses/FitMultiModel.bf',
			'MULTI-HIT': 'SelectionAnalyses/FitMultiModel.bf',
			absrel: 'SelectionAnalyses/aBSREL.bf',
			bgm: 'BGM.bf',
			busted: 'SelectionAnalyses/BUSTED.bf',
			'contrast-fel': 'SelectionAnalyses/contrast-fel.bf',
			fade: 'SelectionAnalyses/FADE.bf',
			fel: 'SelectionAnalyses/FEL.bf',
			fubar: 'SelectionAnalyses/FUBAR.bf',
			gard: 'GARD.bf',
			meme: 'SelectionAnalyses/MEME.bf',
			prime: 'SelectionAnalyses/PRIME.bf',
			relax: 'SelectionAnalyses/RELAX.bf',
			slac: 'SelectionAnalyses/SLAC.bf',
			'b-still': 'SelectionAnalyses/B-STILL.bf'
		};
		const methodKey = method.toLowerCase();
		const batchFile = methodBatchFileMap[methodKey];
		// Custom analyses run from the runtime-mounted batch file path; stock analyses
		// run from the packed /res/ tree; anything else falls back to the bare method name.
		const hyphyCommand = mountedCustomBatchFile
			? mountedCustomBatchFile
			: batchFile
				? `/res/TemplateBatchFiles/${batchFile}`
				: methodKey;

		// Build and execute the command.
		//
		// The argv array is passed to exec() as its SECOND argument. Aioli's worker only does
		// `command.split(' ')` when that second argument is null; given an array it hands the
		// tokens to Emscripten's callMain untouched, so a value keeps whatever characters it has.
		// In this form the first argument must be the bare program name and must NOT be repeated
		// inside the array — the worker looks the tool up by `program == 'hyphy'` and throws
		// 'Program ... not found' otherwise.
		//
		// displayCommand is for humans (logs, the stored arguments record) only. It is NOT what
		// runs, and it is ambiguous for any value containing a space; do not feed it back to exec.
		const argv = ['LIBPATH=/res/', hyphyCommand, ...args];
		const displayCommand = ['hyphy', ...argv].join(' ');
		console.log(`Executing HyPhy command: ${displayCommand}`);

		this.updateProgress(analysisId, 'running', 40, `Executing ${method} analysis...`);

		// Run the analysis
		const cmdResult = await cliObj.exec('hyphy', argv);
		const stdout = await cmdResult.stdout;

		// Add command execution details to stdout for debugging
		const commandInfo = `\n=== HyPhy Command Execution ===\nCommand: ${displayCommand}\nFiles mounted: ${filesToMount.map((f) => f.name).join(', ')}\nTree data provided: ${sanitizedTree && sanitizedTree.trim() ? 'Yes' : 'No'}\n================================\n\n`;
		const enhancedStdout = commandInfo + stdout;

		// Check for common HyPhy errors
		if (stdout.includes('is not a valid choice passed to')) {
			const errorMatch = stdout.match(/'([^']+)' is not a valid choice passed to '([^']+)'/);
			if (errorMatch) {
				const [_, invalidValue, paramName] = errorMatch;
				throw new Error(
					`HyPhy error: '${invalidValue}' is not a valid value for parameter '${paramName}'. Please check your input parameters.`
				);
			} else {
				throw new Error(
					'HyPhy error: Invalid parameter choice. Please check your input parameters.'
				);
			}
		}

		// Check for tree-related errors
		if (
			stdout.includes('Illegal right hand side in call to Topology') ||
			stdout.includes('tree string is invalid') ||
			stdout.includes('Newick tree spec')
		) {
			throw new Error(
				'Tree format error. Please select "Inferred NJ tree" in the Analyze tab, or upload a valid Newick tree file.'
			);
		}

		this.updateProgress(analysisId, 'processing', 80, 'Processing results...');

		// Map method names to their result file extensions
		const resultFileMap = {
			'multi-hit': 'FITTER',
			multihit: 'FITTER',
			'MULTI-HIT': 'FITTER',
			'b-still': 'FUBAR-inv',
			'B-STILL': 'FUBAR-inv'
		};
		const resultFileSuffix = resultFileMap[method] || method.toUpperCase();

		// Get the JSON result
		const jsonBlob = await cliObj.download(`/shared/data/user.nex.${resultFileSuffix}.json`);
		const response = await fetch(jsonBlob);
		const blob = await response.blob();
		const jsonText = await blob.text();

		// Guard against HTML responses (e.g. dev-server 404 when HyPhy produced no result file).
		// Without this, safeParseJSON surfaces the raw V8 message ("Unexpected token '<', \"<!doctype...\"")
		// which is meaningless to users and noisy in telemetry.
		if (jsonText.trim().startsWith('<!') || jsonText.trim().startsWith('<html')) {
			throw new Error(
				`HyPhy ${method} analysis did not produce a result file. Check the analysis output for errors.`
			);
		}

		const jsonData = safeParseJSON(jsonText);

		this.updateProgress(analysisId, 'saving', 95, 'Saving results...');

		// Return the combined result
		return {
			stdout: enhancedStdout,
			json: jsonData,
			cached: false
		};
	}

	/**
	 * Build arguments preview for database storage (before actual execution)
	 */
	buildArgumentsPreview(method, config, treeData) {
		// Same argv-array tokenisation as executeWasmAnalysis — see the comments there. The two
		// must stay in step: this is the record a user reads when an analysis fails, and a preview
		// that differs from what actually ran is worse than no preview.
		const args = [];
		args.push('--alignment', 'user.nex');

		// Add tree argument if tree data was provided
		if (treeData && treeData.trim()) {
			args.push('--tree', 'user.tree');
		}

		// Map configuration parameters to HyPhy command line arguments
		for (const [key, value] of Object.entries(config)) {
			if (
				key !== 'tree' &&
				key !== 'method' &&
				key !== 'executionMode' &&
				key !== 'interactiveTree' &&
				key !== 'selectedBranchCount' &&
				key !== 'selectedBranchNames' &&
				key !== 'branchSet1' &&
				key !== 'branchSet2' &&
				key !== 'testBranches' &&
				key !== 'referenceBranches' &&
				key !== 'variant' &&
				// See executeWasmAnalysis: the id is UI state, the CLI takes the name.
				key !== 'geneticCodeId'
			) {
				// Handle specific FEL parameter mappings
				if (key === 'branchesToTest') {
					// Handle branch selection - convert Interactive to FG for HyPhy
					// EXCEPT for Contrast-FEL which uses --branch-set parameters instead
					if (value === 'Interactive') {
						if (method.toLowerCase() === 'contrast-fel') {
							// Skip - Contrast-FEL uses --branch-set parameters
						} else if (method.toLowerCase() === 'relax') {
							// Skip - RELAX uses --test and --reference parameters
						} else {
							args.push('--branches', 'FG');
						}
					} else {
						// Always pass --branches explicitly (including 'All') to avoid
						// stale state issues with Emscripten's callMain between invocations.
						// resolveBranchesValue maps legacy 'Unlabeled' → 'Unlabeled branches' and
						// rejects the unwired 'Custom' mode here, at configuration time — this runs in
						// runAnalysis before executeWasmAnalysis, so the error surfaces before the model
						// fit rather than after it. Issue #192.
						args.push('--branches', resolveBranchesValue(value));
					}
				} else if (key === 'propertySet') {
					// PRIME property set parameter
					args.push('--property-set', String(value));
				} else if (key === 'imputeStates') {
					// PRIME impute states parameter
					args.push('--impute-states', String(value));
				} else if (key === 'geneticCode') {
					// Normalised to the HyPhy identifier, exactly as the executed command does.
					const codeName = canonicalGeneticCodeName(String(value));
					console.log('🧬 WASM - Using genetic code:', codeName);
					args.push('--code', codeName);
				} else if (key === 'datatype') {
					// GARD's data type. HyPhy's option is called `type`, and it spells protein
					// 'amino-acid'; passing `--datatype` left GARD reading every file as nucleotides.
					args.push('--type', hyphyDataTypeArg(String(value)));
				} else if (key === 'srv') {
					// Synonymous rate variation
					args.push('--srv', String(value));
				} else if (key === 'multipleHits') {
					// Multiple hits parameter
					if (value !== 'None') {
						args.push('--multiple-hits', String(value));
					}
				} else if (key === 'siteMultihit') {
					// Site multihit parameter (only when multiple hits enabled)
					if (config.multipleHits && config.multipleHits !== 'None') {
						args.push('--site-multihit', String(value));
					}
				} else if (key === 'resample' && value > 0) {
					// Bootstrap resampling
					args.push('--resample', String(value));
				} else if (key === 'confidenceIntervals') {
					// Confidence intervals
					args.push('--ci', value ? 'Yes' : 'No');
				} else if (key === 'blb') {
					// Bag of Little Bootstrap parameter for aBSREL
					args.push('--blb', String(value));
				} else if (key === 'pValueThreshold') {
					// P-value threshold (custom parameter, not standard HyPhy)
					// This would be handled post-processing
					continue;
				} else if (key === 'steps') {
					// BGM chain length steps
					args.push('--steps', String(value));
				} else if (key === 'burnIn') {
					// BGM burn-in samples
					args.push('--burn-in', String(value));
				} else if (key === 'samples') {
					// BGM samples
					args.push('--samples', String(value));
				} else if (key === 'maxParents') {
					// BGM maximum parents per node
					args.push('--max-parents', String(value));
				} else if (key === 'minSubs') {
					// BGM minimum substitutions per site
					args.push('--min-subs', String(value));
				} else if (key === 'rates') {
					// Multi-Hit rate classes parameter
					args.push('--rates', String(value));
				} else if (key === 'triple_islands') {
					// Multi-Hit triple islands parameter (convert underscore to hyphen)
					args.push('--triple-islands', String(value));
				} else if (key === 'mode') {
					// RELAX mode parameter - skip if default value to avoid space-in-value issues
					if (value !== 'Classic mode') {
						console.warn('🚨 WASM - Non-default mode value:', value);
					}
					// Skip passing --mode parameter
				} else if (typeof value === 'boolean') {
					// Boolean parameters
					args.push(`--${key.replace(/([A-Z])/g, '-$1').toLowerCase()}`, value ? 'Yes' : 'No');
				} else if (value !== null && value !== undefined && value !== '') {
					// All other parameters. Values containing spaces are safe now that each
					// argv token is its own array element.
					args.push(`--${key.replace(/([A-Z])/g, '-$1').toLowerCase()}`, String(value));
				}
			}
		}

		// Add Contrast-FEL branch set parameters (repeatable --branch-set with tag names)
		if (method.toLowerCase() === 'contrast-fel') {
			if (config.branchSet1) {
				args.push(`--branch-set`);
				args.push(config.branchSet1);
			}
			if (config.branchSet2) {
				args.push(`--branch-set`);
				args.push(config.branchSet2);
			}
		}
		// Add RELAX test and reference branch parameters (preview version)
		if (method.toLowerCase() === 'relax') {
			if (config.testBranches) {
				args.push('--test');
				args.push(config.testBranches);
			}
			if (config.referenceBranches) {
				args.push('--reference');
				args.push(config.referenceBranches);
			}
		}

		// Add method-specific default arguments for BGM (preview version)
		if (method.toLowerCase() === 'bgm') {
			// BGM requires explicit data type specification: whatever datareader read the file as.
			if (!args.includes('--type')) {
				args.push(
					'--type',
					hyphyDataTypeArg(dataTypeFromFileInfo(get(fileMetricsStore)?.FILE_INFO))
				);
			}
			// BGM requires branches specification
			if (!args.includes('--branches')) {
				args.push('--branches', 'All');
			}
		}

		// Preview shows the method name rather than the batch-file path, for readability.
		// `argv` is the exact token list; `command` is the same thing joined for display, and is
		// ambiguous wherever a value contains a space — which is why both are stored.
		const argv = ['LIBPATH=/res/', method.toLowerCase(), ...args];

		return {
			command: ['hyphy', ...argv].join(' '),
			argv,
			method: method.toUpperCase(),
			parameters: config,
			treeData: treeData
				? {
						provided: true,
						length: treeData.length,
						source: 'user-provided'
					}
				: {
						provided: false,
						source: 'none'
					},
			executionMode: 'wasm'
		};
	}

	/**
	 * Clean up WASM resources
	 */
	destroy() {
		super.destroy();
		this.isInitialized = false;
	}

	/**
	 * Cancel a local run.
	 *
	 * WHAT THIS DOES AND DOES NOT DO, stated plainly because the previous behaviour was a lie.
	 *
	 * It marks the analysis cancelled and suppresses its completion, so the record stays cancelled
	 * and no success toast or result arrives later. Before this, completeAnalysis wrote
	 * status:'completed' over the cancelled record minutes afterwards and the card visibly
	 * un-cancelled itself, presenting a result produced by settings the user had rejected.
	 *
	 * It does NOT stop the computation. hyphy.wasm keeps running to completion in Aioli's Web
	 * Worker, so the tab stays busy. Terminating it is not reachable through Aioli's public API:
	 * Aioli.init() creates the Worker as a local (`new v()` in aioli.mjs), wraps it with Comlink and
	 * returns only the proxy -- the Worker handle is never retained, and the bundle exports no
	 * `terminate`. Fixing that needs an upstream change, or capturing the Worker at construction
	 * time where the instance is built. Tracked in issue #201.
	 *
	 * The user is told, rather than left to wonder why the tab is still busy.
	 */
	async cancelAnalysis(analysisId) {
		await super.cancelAnalysis(analysisId);

		toastStore.info(
			'Analysis cancelled. Its results will not be saved or reported, but the computation ' +
				'already running in this tab cannot be interrupted and will finish in the background.',
			{ duration: 12000 }
		);
	}
}

// Export singleton instance
export const wasmAnalysisRunner = new WasmAnalysisRunner();
export default wasmAnalysisRunner;
