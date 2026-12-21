/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS: patches Module._load and loads the server's CommonJS descriptors */
/**
 * Regenerates src/test/fixtures/server-descriptor-reads.json from a datamonkey-js-server checkout:
 *
 *   node src/test/helpers/generate-server-reads.cjs /path/to/datamonkey-js-server > src/test/fixtures/server-descriptor-reads.json
 *
 * The snapshot lists, per method, the job properties the server's descriptor reads. It lets
 * server-param-contract.test.js check the key names without a server checkout on the machine; the
 * value checks run against the real descriptors when DM_SERVER_DIR is set.
 */
const { execFileSync } = require('node:child_process');
const { loadServerDescriptors, recordReads } = require('./serverDescriptors.cjs');

const serverDir = process.argv[2];
if (!serverDir) {
	console.error('usage: generate-server-reads.cjs <datamonkey-js-server dir>');
	process.exit(1);
}
const { descriptors, ctx } = loadServerDescriptors(serverDir);
const reads = {};
for (const method of Object.keys(descriptors).sort()) {
	reads[method] = recordReads(descriptors[method], ctx);
}
let commit = 'unknown';
try {
	commit = execFileSync('git', ['-C', serverDir, 'rev-parse', '--short', 'HEAD']).toString().trim();
} catch {
	// not a git checkout
}
process.stdout.write(
	JSON.stringify(
		{ source: 'datamonkey-js-server app/*/descriptor.js', commit, reads },
		null,
		'\t'
	) + '\n'
);
process.exit(0);
