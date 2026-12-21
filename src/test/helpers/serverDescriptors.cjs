/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS: patches Module._load and loads the server's CommonJS descriptors */
/**
 * Loads the REAL analysis descriptors from a datamonkey-js-server checkout so a test can feed them a
 * DM3 job payload and see what the server would read out of it.
 *
 * A descriptor's `fields(self, params, analysisParams, ctx)` is the only place the server turns the
 * socket payload into job settings (genetic code, SRV, burn-in, ...). It is a plain function, so it
 * can be called without Redis, SLURM or a config.json as long as the handful of infrastructure
 * modules the descriptor files require at load time are stubbed. Everything else (app/code.js, the
 * descriptors themselves) is the server's own code, unmodified.
 *
 * CommonJS because it patches Module._load, which an ES module cannot reach.
 */
const Module = require('node:module');
const path = require('node:path');

/** Server modules replaced by stubs: they open Redis, read config.json or touch the filesystem. */
const STUBBED = [
	'lib/config.js',
	'lib/logger.js',
	'lib/utilities.js',
	'lib/partition.js',
	'app/hyphyjob.js'
];

/** DM3 method name -> the server's app/<dir> that holds its descriptor. */
const DESCRIPTOR_DIRS = {
	fel: 'fel',
	slac: 'slac',
	meme: 'meme',
	fubar: 'fubar',
	'b-still': 'bstill',
	absrel: 'absrel',
	bgm: 'bgm',
	busted: 'busted',
	'contrast-fel': 'contrast-fel',
	'multi-hit': 'multihit',
	nrm: 'nrm',
	relax: 'relax',
	prime: 'prime',
	axomeme: 'axomeme'
};

function stubFor(file) {
	if (file.endsWith('lib/logger.js')) {
		const noop = () => {};
		return { logger: { info: noop, warn: noop, error: noop, debug: noop } };
	}
	if (file.endsWith('app/hyphyjob.js')) return { hyphyJob: class {} };
	if (file.endsWith('lib/partition.js')) return { partitionFor: () => 'stub' };
	return new Proxy({}, { get: () => () => {} });
}

/**
 * @param {string} serverDir root of a datamonkey-js-server checkout
 * @returns {{ descriptors: Record<string, object>, ctx: { code: object, model: object } }}
 */
function loadServerDescriptors(serverDir) {
	const root = path.resolve(serverDir);
	const stubbedFiles = new Set(STUBBED.map((rel) => path.join(root, rel)));
	const originalLoad = Module._load;
	Module._load = function (request, parent, isMain) {
		if (parent && request.startsWith('.')) {
			const resolved = Module._resolveFilename(request, parent, isMain);
			if (stubbedFiles.has(resolved)) return stubFor(resolved);
		}
		return originalLoad.call(this, request, parent, isMain);
	};
	try {
		const descriptors = {};
		for (const [method, dir] of Object.entries(DESCRIPTOR_DIRS)) {
			descriptors[method] = require(path.join(root, 'app', dir, 'descriptor.js')).descriptor;
		}
		const ctx = {
			code: require(path.join(root, 'app', 'code.js')).code,
			model: require(path.join(root, 'app', 'model.js')).model
		};
		return { descriptors, ctx };
	} finally {
		Module._load = originalLoad;
	}
}

/**
 * What lib/routes/analysis-routes.js hands the job class for a `<method>:spawn` event: `params.job`,
 * with the top-level `tree` merged in (standardHandlers, mergeTree).
 */
function serverJobFor(submitData) {
	const job = Object.assign({}, submitData.job);
	if (submitData.tree) job.tree = submitData.tree;
	return job;
}

/**
 * Run a descriptor's field resolution (the analysis-factory constructor's first step) against a job
 * and return the resolved settings.
 */
function resolveFields(descriptor, ctx, job) {
	const self = { params: job };
	const analysisParams = job.checkOnly ? job : job.analysis || job;
	descriptor.fields(self, job, analysisParams, ctx);
	if (descriptor.afterFields) descriptor.afterFields(self);
	delete self.params;
	return self;
}

/**
 * Every property name a descriptor reads off the job when none of its optional keys are present
 * (so no short-circuit hides a fallback). Used to build the committed snapshot.
 */
function recordReads(descriptor, ctx) {
	const reads = new Set();
	const job = new Proxy(
		{},
		{
			get(target, key) {
				if (typeof key === 'string') reads.add(key);
				return undefined;
			}
		}
	);
	try {
		resolveFields(descriptor, ctx, job);
	} catch {
		// A descriptor that needs a populated job after its reads were recorded is fine.
	}
	return [...reads].sort();
}

module.exports = {
	loadServerDescriptors,
	serverJobFor,
	resolveFields,
	recordReads,
	DESCRIPTOR_DIRS
};
