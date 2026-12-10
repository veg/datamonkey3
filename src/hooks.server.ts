// Sentry disabled on server-side for Cloudflare Workers compatibility
// Client-side Sentry still works via hooks.client.ts
import type { Handle, HandleServerError } from '@sveltejs/kit';
import { LEGACY_DM2_URL } from '$lib/config/externalLinks.js';
import { resolveLegacyRedirect } from '$lib/utils/legacyRedirect.js';

export const handle: Handle = async ({ event, resolve }) => {
	// DM2-shaped paths that reach DM3 go to the legacy host (or open DM3 on the right method).
	// Only reads are redirected: a redirected POST would silently turn into a GET.
	if (event.request.method === 'GET' || event.request.method === 'HEAD') {
		const target = resolveLegacyRedirect(event.url, LEGACY_DM2_URL);
		if (target) {
			return new Response(null, { status: target.status, headers: { location: target.location } });
		}
	}
	return resolve(event);
};

export const handleError: HandleServerError = async ({ error, event }) => {
	console.error('Server error:', error);
	return {
		message: 'Internal server error'
	};
};
