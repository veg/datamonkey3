/**
 * Content-addressed cache keys for analysis results.
 *
 * The result cache used to be keyed on fasta.length and tree.length, so two different alignments
 * of the same size shared an entry and the second run silently displayed the first run's results.
 * The key now covers everything that determines the output: alignment and tree bytes, method,
 * options (canonicalised so property order is irrelevant) and the engine version.
 */

/** Version of the HyPhy WASM image shipped under static/wasm/hyphy/ (see +page.svelte urlPrefix). */
export const WASM_ENGINE_VERSION = '2.5.98';

/**
 * Hex SHA-256 of a string, or null where Web Crypto is unavailable.
 * @param {string} text
 * @returns {Promise<string|null>}
 */
export async function sha256HexOfString(text) {
	if (typeof globalThis.crypto?.subtle?.digest !== 'function') return null;
	const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
	return Array.from(new Uint8Array(digest))
		.map((b) => b.toString(16).padStart(2, '0'))
		.join('');
}

/**
 * JSON with object keys sorted at every depth; undefined-valued keys are dropped as JSON.stringify
 * does. Array order is preserved because it can be significant (branch lists, model lists).
 * @param {any} value
 * @returns {string}
 */
export function canonicalJson(value) {
	const normalise = (v) => {
		if (Array.isArray(v)) return v.map(normalise);
		if (v && typeof v === 'object') {
			return Object.fromEntries(
				Object.keys(v)
					.sort()
					.map((k) => [k, normalise(v[k])])
			);
		}
		return v;
	};
	return JSON.stringify(normalise(value)) ?? 'null';
}

/**
 * Cache key for a WASM analysis, or null when no digest can be computed (the caller then skips
 * the cache rather than risk a collision).
 *
 * @param {string} method
 * @param {Object} config
 * @param {string} fastaData
 * @param {string} treeData
 * @param {string} [engineVersion]
 * @returns {Promise<string|null>}
 */
export async function buildWasmCacheKey(
	method,
	config,
	fastaData,
	treeData,
	engineVersion = WASM_ENGINE_VERSION
) {
	// Each part is hashed separately so content cannot slide between fields.
	const [alignment, tree] = await Promise.all([
		sha256HexOfString(fastaData ?? ''),
		sha256HexOfString(treeData ?? '')
	]);
	if (alignment === null || tree === null) return null;
	const optionsDigest = await sha256HexOfString(
		canonicalJson({ method: String(method).toLowerCase(), config: config ?? {}, engineVersion })
	);
	return `wasm:${alignment}:${tree}:${optionsDigest}`;
}
