/**
 * Decide what to do with a request for a DM2-shaped path that has reached DM3.
 *
 * At cut-over nginx sends these paths to the legacy app (deploy/nginx/dm2-legacy-paths.map). This is
 * the safety net for when that does not happen: a stale bookmark, a misconfigured proxy, or a
 * deployment that is not behind the map. Rather than a 404, the visitor is sent to the same path on
 * the legacy host, or into DM3 with the method already chosen when DM3 serves that method.
 */
import {
	DM3_LANDING_METHODS,
	LEGACY_SEGMENTS,
	MOVED_SEGMENT_URLS
} from '../config/legacyRoutes.js';

const LANDING_BY_SEGMENT = new Map(
	Object.entries(DM3_LANDING_METHODS).map(([seg, method]) => [seg.toLowerCase(), method])
);
const LEGACY_BY_SEGMENT = new Set(LEGACY_SEGMENTS.map((s) => s.toLowerCase()));

/**
 * @param {URL} url request URL
 * @param {string} legacyBase configured legacy origin, no trailing slash
 * @returns {{status: number, location: string} | null} null when DM3 should handle the request
 */
export function resolveLegacyRedirect(url, legacyBase) {
	const parts = url.pathname.split('/').filter(Boolean);
	if (parts.length === 0) return null;

	const segment = parts[0].toLowerCase();

	// A method DM3 serves, asked for at its bare landing path (with or without a trailing slash).
	if (parts.length === 1 && LANDING_BY_SEGMENT.has(segment)) {
		const params = new URLSearchParams(url.searchParams);
		params.set('method', LANDING_BY_SEGMENT.get(segment));
		return { status: 302, location: `/?${params.toString()}` };
	}

	// A service that left DM2 for its own site. Its old sub-paths do not exist there, so every
	// request goes to the site root.
	if (Object.hasOwn(MOVED_SEGMENT_URLS, segment)) {
		return { status: 302, location: MOVED_SEGMENT_URLS[segment] };
	}

	if (!LEGACY_BY_SEGMENT.has(segment)) return null;

	// With no usable legacy host (unset, or the same origin as this request) a redirect would loop.
	if (!legacyBase) return null;
	let legacyOrigin;
	try {
		legacyOrigin = new URL(legacyBase).origin;
	} catch {
		return null;
	}
	if (legacyOrigin === url.origin) return null;

	// 302 rather than 301: the cut-over may be reversed, and a cached permanent redirect would
	// outlive that.
	return { status: 302, location: `${legacyBase}${url.pathname}${url.search}` };
}
