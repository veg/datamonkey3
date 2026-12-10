import { isPermalinkJobId } from './jobId.js';
import { RESULT_RETENTION_DAYS, PUBLISH_ENABLED } from '../config/env.ts';

export const WASM_SHARE_MESSAGE = 'Run on the server for a shareable link, or download the JSON.';
export const PUBLISH_SHARE_MESSAGE =
	'This result exists only in this browser. Publish it to the server for a shareable link, or download the JSON.';

const DAY_MS = 86400000;

// Results made or loaded in this browser, which can be published when the deployment allows it.
const LOCAL_MODES = ['wasm', 'imported'];

/**
 * What the share control should offer for an analysis.
 *
 * kind:
 *   'link'       copy a link (a finished backend run, or a result already published)
 *   'published'  a local result that has been published: copy the link, or unpublish it
 *   'publish'    a finished local result that may be published (opt-in, needs confirmation)
 *   'disabled'   nothing to offer; `message` says why
 *
 * `enabled` is true exactly when there is a link to copy ('link' and 'published').
 *
 * @returns {{ kind: string, enabled: boolean, canPublish: boolean, message: string|null,
 *   jobId: string|null, expiresAt: Date|null }}
 */
export function shareLinkState(
	analysis,
	retentionDays = RESULT_RETENTION_DAYS,
	{ publishEnabled = PUBLISH_ENABLED, now = Date.now() } = {}
) {
	const no = (message) => ({
		kind: 'disabled',
		enabled: false,
		canPublish: false,
		message,
		jobId: null,
		expiresAt: null
	});
	if (!analysis) return no(null);
	const mode = analysis.metadata?.executionMode;

	if (LOCAL_MODES.includes(mode)) {
		const done = analysis.status === 'completed';
		const published = analysis.metadata?.published;
		if (done && published && isPermalinkJobId(published.id)) {
			const expiresAt = new Date(published.expiresAt);
			if (!Number.isNaN(expiresAt.getTime()) && expiresAt.getTime() > now) {
				return {
					kind: 'published',
					enabled: true,
					canPublish: false,
					message: null,
					jobId: published.id,
					expiresAt
				};
			}
			// An expired publication is gone from the server; fall through so it can be republished.
		}
		if (done && publishEnabled) {
			return {
				kind: 'publish',
				enabled: false,
				canPublish: true,
				message: PUBLISH_SHARE_MESSAGE,
				jobId: null,
				expiresAt: null
			};
		}
		return no(
			mode === 'imported'
				? 'This result was opened from a file, so there is no server copy to link to.'
				: WASM_SHARE_MESSAGE
		);
	}

	if (mode !== 'backend') return no(WASM_SHARE_MESSAGE);
	if (analysis.status !== 'completed')
		return no('A share link is available once the run completes.');
	const jobId = analysis.metadata?.jobId;
	if (!isPermalinkJobId(jobId)) {
		return no('This run was started before share links existed, so it has no shareable link.');
	}
	const completed = Number(analysis.completedAt) || Date.now();
	return {
		kind: 'link',
		enabled: true,
		canPublish: false,
		message: null,
		jobId,
		expiresAt: new Date(completed + retentionDays * DAY_MS)
	};
}
