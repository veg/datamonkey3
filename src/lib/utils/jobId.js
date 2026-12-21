// Backend job ids look like `<method>-<uuid v4>`, e.g. `fel-3b1f2c0e-....`. The uuid comes from
// crypto.randomUUID(), so an id is unguessable and doubles as the capability in a result link
// (/results/<jobId>). Older ids (`<method>-<timestamp>-<base36>`) still work for reconnecting to a
// run but are never offered as share links.

// Method prefixes the backend accepts: DM3 method names plus the backend's own spellings of three
// of them (contrast-fel/cfel, multi-hit/multihit, b-still/bstill).
export const KNOWN_METHODS = [
	'absrel',
	'axomeme',
	'bgm',
	'b-still',
	'bstill',
	'busted',
	'contrast-fel',
	'cfel',
	'fade',
	'fel',
	'fubar',
	'gard',
	'meme',
	'multi-hit',
	'multihit',
	'nrm',
	'prime',
	'relax',
	'slac'
];

const UUID_V4_LENGTH = 36;
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** The uuid-bearing job id for a new backend run. */
export function newJobId(method) {
	return `${String(method).toLowerCase()}-${crypto.randomUUID()}`;
}

const METHOD_PREFIX = /^[a-z]+(?:-[a-z]+)*$/;

/**
 * Method prefix of an id shaped like `<method>-<uuid v4>`, or null. Lowercase letters and hyphens
 * only, so a path-like or arbitrary string never passes. Does not check the method is one this
 * version knows: a newer backend may serve methods an older page cannot draw.
 */
export function methodFromJobIdShape(id) {
	if (typeof id !== 'string') return null;
	const cut = id.length - UUID_V4_LENGTH - 1;
	if (cut < 1 || id[cut] !== '-') return null;
	if (!UUID_V4.test(id.slice(cut + 1))) return null;
	const method = id.slice(0, cut);
	return METHOD_PREFIX.test(method) ? method : null;
}

/** Method prefix of a permalink-format id for a method this version knows, or null. */
export function methodFromJobId(id) {
	const method = methodFromJobIdShape(id);
	return method && KNOWN_METHODS.includes(method) ? method : null;
}

export function isKnownMethod(method) {
	return KNOWN_METHODS.includes(String(method).toLowerCase());
}

/** True when `id` can be used in a /results/<id> link. */
export function isPermalinkJobId(id) {
	return methodFromJobId(id) !== null;
}
