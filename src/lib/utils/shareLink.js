import { isPermalinkJobId } from './jobId.js';
import { RESULT_RETENTION_DAYS } from '../config/env.ts';

export const WASM_SHARE_MESSAGE = 'Run on the server for a shareable link, or download the JSON.';

const DAY_MS = 86400000;

/**
 * Whether an analysis can offer a "Copy share link" button, and if not, why.
 * A link is offered only for finished runs on the backend whose id is in permalink format;
 * local (WebAssembly) results exist only in this browser and are not uploaded.
 *
 * @returns {{ enabled: boolean, message: string|null, jobId: string|null, expiresAt: Date|null }}
 */
export function shareLinkState(analysis, retentionDays = RESULT_RETENTION_DAYS) {
	const no = (message) => ({ enabled: false, message, jobId: null, expiresAt: null });
	if (!analysis) return no(null);
	const mode = analysis.metadata?.executionMode;
	if (mode === 'imported')
		return no('This result was opened from a file, so there is no server copy to link to.');
	if (mode === 'wasm') return no(WASM_SHARE_MESSAGE);
	if (mode !== 'backend') return no(WASM_SHARE_MESSAGE);
	if (analysis.status !== 'completed')
		return no('A share link is available once the run completes.');
	const jobId = analysis.metadata?.jobId;
	if (!isPermalinkJobId(jobId)) {
		return no('This run was started before share links existed, so it has no shareable link.');
	}
	const completed = Number(analysis.completedAt) || Date.now();
	return {
		enabled: true,
		message: null,
		jobId,
		expiresAt: new Date(completed + retentionDays * DAY_MS)
	};
}
