/**
 * External sites linked from the app shell and landing page.
 * Kept here so an address change is a one-line edit.
 */

import { MOVED_SEGMENT_URLS } from './legacyRoutes.js';

// WALRUS — HyPhy 3 stage-flow codon workbench
export const WALRUS_URL = 'https://veg.github.io/hyphy-3/';

// Datamonkey 2 (classic). Methods that DM3 does not port are handed off to the DM2 site. DM2 will
// move off the main domain at cut-over, so the host is set per deployment with VITE_LEGACY_DM2_URL
// (no trailing slash needed) and defaults to the current production address.
const DEFAULT_LEGACY_DM2_URL = 'https://www.datamonkey.org';

export const LEGACY_DM2_URL = (import.meta.env?.VITE_LEGACY_DM2_URL || DEFAULT_LEGACY_DM2_URL)
	.trim()
	.replace(/\/+$/, '');

// Methods DM3 does not port (paths from datamonkey-js config/routes.js). TN93 distance
// calculation has no route of its own in DM2; it runs inside HIV-TRACE, so it is named in that
// entry rather than listed separately. An entry with `url` has moved to its own site and is linked
// there directly; the rest are linked at `path` on the legacy host.
export const DM2_ONLY_METHODS = [
	{
		id: 'difFubar',
		name: 'difFUBAR',
		description: 'Bayesian test for differential selection between branch groups',
		path: '/difFubar'
	},
	{
		id: 'hivtrace',
		name: 'HIV-TRACE',
		description: 'Transmission clusters from TN93 pairwise distances',
		path: '/hivtrace',
		url: MOVED_SEGMENT_URLS.hivtrace
	},
	{
		id: 'flea',
		name: 'FLEA',
		description: 'Within-host evolution from longitudinal sequence samples',
		path: '/flea'
	}
];

/** Full DM2 URL for a method path, using the configured legacy host. */
export function legacyUrl(path) {
	return `${LEGACY_DM2_URL}${path}`;
}

/** Where a hand-off entry is linked: its own site when it has one, else its path on the legacy host. */
export function handoffUrl(method) {
	return method.url || legacyUrl(method.path);
}
