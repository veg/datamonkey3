/**
 * DM2 URL shapes, and what DM3 does when one of them reaches it.
 *
 * Both the generated nginx map (scripts/gen-dm2-legacy-map.mjs) and the in-app safety net
 * (src/lib/utils/legacyRedirect.js) read this file, so the two cannot disagree about which paths
 * belong to the legacy app. A test checks DM2_SEGMENTS against datamonkey-js config/routes.js.
 *
 * Plain JS with no imports so that the generator script can load it under bare Node.
 */

/**
 * DM2 method landing paths that DM3 also serves, mapped to the DM3 method id used by the method
 * selector (the keys of methodConfig in src/routes/+page.svelte). `/fel` opens DM3 with FEL chosen;
 * `/fel/<id>` and every other sub-route stays on DM2.
 */
export const DM3_LANDING_METHODS = {
	absrel: 'aBSREL',
	bgm: 'BGM',
	busted: 'BUSTED',
	contrast_fel: 'Contrast-FEL',
	fade: 'FADE',
	fel: 'FEL',
	fubar: 'FUBAR',
	gard: 'GARD',
	meme: 'MEME',
	multihit: 'MULTI-HIT',
	nrm: 'NRM',
	prime: 'PRIME',
	relax: 'RELAX',
	slac: 'SLAC'
};

/**
 * First path segment of every active route in datamonkey-js config/routes.js (the root "/" is not
 * a segment and always belongs to whichever app is the default).
 */
export const DM2_SEGMENTS = [
	'absrel',
	'analyses',
	'analysistree',
	'api',
	'apikey',
	'bgm',
	'busted',
	'citations',
	'clusterhealth',
	'contrast_fel',
	'copyright_notice',
	'development',
	'difFubar',
	'fade',
	'fel',
	'flea',
	'fubar',
	'gard',
	'help',
	'hivtrace',
	'jobqueue',
	'keylookup',
	'keysearch',
	'meme',
	'multihit',
	'nrm',
	'relax',
	'slac',
	'stats',
	'stats_test',
	'uploads'
];

/**
 * Paths DM2 serves outside config/routes.js: express.static mounts in server.js (/assets from
 * public/, /uploads) and the FLEA upload handler (/fleaupload). They have to follow DM2 too.
 */
export const DM2_STATIC_SEGMENTS = ['assets', 'fleaupload'];

/**
 * DM2 segments whose service now lives on its own site. The DM2 route for these no longer resolves
 * (the old host forwards the path to a site that only serves its root), so links and stray requests
 * go straight to the new address instead of through the legacy host.
 */
export const MOVED_SEGMENT_URLS = {
	hivtrace: 'https://hivtrace.datamonkey.org/'
};

/** Routes deliberately not carried to the legacy host. Empty: every active DM2 route is kept. */
export const DM2_DROPPED_SEGMENTS = [];

/** Every first segment that belongs to the legacy app, compared case-insensitively (Express does). */
export const LEGACY_SEGMENTS = [...DM2_SEGMENTS, ...DM2_STATIC_SEGMENTS].filter(
	(s) => !DM2_DROPPED_SEGMENTS.includes(s)
);
