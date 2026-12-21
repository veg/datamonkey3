/**
 * External sites linked from the app shell and landing page.
 * Kept here so an address change is a one-line edit.
 */

// WALRUS — HyPhy 3 stage-flow codon workbench
export const WALRUS_URL = 'https://veg.github.io/hyphy-3/';

// Datamonkey 2 (classic). A request for a DM2-shaped path that reaches DM3 is redirected to the same
// path on this host (src/lib/utils/legacyRedirect.js). DM2 will move off the main domain at
// cut-over, so the host is set per deployment with VITE_LEGACY_DM2_URL (no trailing slash needed)
// and defaults to the current production address.
const DEFAULT_LEGACY_DM2_URL = 'https://www.datamonkey.org';

export const LEGACY_DM2_URL = (import.meta.env?.VITE_LEGACY_DM2_URL || DEFAULT_LEGACY_DM2_URL)
	.trim()
	.replace(/\/+$/, '');
