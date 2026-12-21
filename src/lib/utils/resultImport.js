// Opening a HyPhy result document (the .json a HyPhy run writes) as a result, without an alignment.
//
// The Data tab used to treat every selected file as an alignment, so a result JSON went straight to
// datareader and died with FASTA-999. Detection runs first instead: if the text is a HyPhy result
// the viewer opens it; if it is JSON that is not one, the user is told so; anything else carries on
// down the alignment path.

import { safeParseJSON } from './jsonUtils.js';

/** Largest result document accepted, from a file or from a URL (bytes). */
export const MAX_RESULT_BYTES = 64 * 1024 * 1024;

// Matched in order against analysis.info. The first token of the info text names the method for
// every HyPhy release since 2.3, so the anchored patterns come first; the unanchored ones cover
// batch files whose info text opens with a sentence (FUBAR, B-STILL, NRM, multi-hit).
const INFO_PATTERNS = [
	['contrast-fel', /^\s*FEL-contrast|contrast[- ]FEL/i],
	['absrel', /^\s*aBSREL/i],
	['bgm', /^\s*BGM\b/],
	['busted', /^\s*BUSTED/i],
	['fade', /^\s*FADE\b/],
	['fel', /^\s*FEL\b/],
	['gard', /^\s*GARD\b/],
	['meme', /^\s*MEME\b/],
	['prime', /^\s*PRIME\b/],
	['relax', /^\s*RELAX/i],
	['slac', /^\s*SLAC\b/],
	['b-still', /B-STILL/i],
	['fubar', /\bFUBAR\b/],
	['multi-hit', /multiple (instantaneous|[- ]?hit)|\bFITTER\b|multi-hit/i],
	['nrm', /non-?reversible/i]
];

/**
 * The DM3 method id for a parsed HyPhy result document, or null when it is not one this app can
 * show. Reads analysis.info as hyphy-vision does, then falls back to structural keys (older GARD
 * output has no analysis block) and to the method DM3 itself stamps into its exports.
 */
export function detectResultMethod(doc) {
	if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return null;

	const info = doc.analysis && typeof doc.analysis.info === 'string' ? doc.analysis.info : '';
	for (const [method, pattern] of INFO_PATTERNS) {
		if (pattern.test(info)) return method;
	}

	if ('breakpointData' in doc && 'baselineScore' in doc) return 'gard';

	const stamped = doc.exportMetadata?.method;
	if (typeof stamped === 'string' && doc.analysis) {
		const m = stamped.toLowerCase();
		if (INFO_PATTERNS.some(([id]) => id === m) || m === 'axomeme') return m;
	}
	return null;
}

/** Looks like a JSON file by name or declared type; the content decides the rest. */
export function isJsonFile(file) {
	if (!file) return false;
	const name = String(file.name || '').toLowerCase();
	return name.endsWith('.json') || file.type === 'application/json';
}

/**
 * Parse text as a HyPhy result.
 * @returns {{kind:'result', method:string, doc:object} | {kind:'not-json'} | {kind:'unrecognised', reason:string}}
 */
export function classifyResultText(text) {
	let doc;
	try {
		doc = safeParseJSON(text);
	} catch {
		return { kind: 'not-json' };
	}
	const method = detectResultMethod(doc);
	if (method) return { kind: 'result', method, doc };
	if (doc && typeof doc === 'object' && doc.compartments) {
		return {
			kind: 'unrecognised',
			reason:
				'This looks like a Slatkin-Maddison result, which Datamonkey 3 cannot display. Open it on vision.hyphy.org.'
		};
	}
	return {
		kind: 'unrecognised',
		reason:
			'This JSON file is not a HyPhy analysis result that Datamonkey can display. Select an alignment, or a result file written by HyPhy or Datamonkey.'
	};
}

/** Message for a file that claims to be JSON but is not parseable. */
export const NOT_JSON_MESSAGE = 'This file has a .json name but is not valid JSON.';

/**
 * Only plain http(s) URLs are fetched; javascript:, data:, file: and the like are refused.
 * @returns {URL} the parsed URL
 */
export function parseResultsUrl(raw) {
	let url;
	try {
		url = new URL(String(raw ?? '').trim());
	} catch {
		throw new Error('The results_url is not a valid URL.');
	}
	if (url.protocol !== 'http:' && url.protocol !== 'https:') {
		throw new Error('The results_url must start with http:// or https://.');
	}
	return url;
}

/**
 * Fetch result text from a URL, enforcing the scheme and the size cap while streaming.
 * @param {string} rawUrl
 * @param {{fetchImpl?: typeof fetch, maxBytes?: number}} [opts]
 * @returns {Promise<string>}
 */
export async function fetchResultText(
	rawUrl,
	{ fetchImpl = fetch, maxBytes = MAX_RESULT_BYTES } = {}
) {
	const url = parseResultsUrl(rawUrl);
	const tooBig = () =>
		new Error(`The result is larger than the ${Math.round(maxBytes / 1048576)} MB limit.`);

	let response;
	try {
		response = await fetchImpl(url.href, { redirect: 'follow', credentials: 'omit' });
	} catch {
		// A browser reports CORS refusals and network failures identically, so say both.
		throw new Error(
			`Could not download ${url.host}. The server may be unreachable or may not allow cross-origin requests (CORS).`
		);
	}
	if (!response.ok) {
		throw new Error(
			`The server at ${url.host} answered ${response.status} ${response.statusText || ''}`.trim()
		);
	}
	const declared = Number(response.headers?.get?.('content-length'));
	if (Number.isFinite(declared) && declared > maxBytes) throw tooBig();

	if (!response.body?.getReader) {
		const text = await response.text();
		if (text.length > maxBytes) throw tooBig();
		return text;
	}
	const reader = response.body.getReader();
	const decoder = new TextDecoder();
	let received = 0;
	let text = '';
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		received += value.byteLength;
		if (received > maxBytes) {
			await reader.cancel();
			throw tooBig();
		}
		text += decoder.decode(value, { stream: true });
	}
	return text + decoder.decode();
}
