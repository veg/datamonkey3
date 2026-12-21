<script>
	import { shareLinkState } from './utils/shareLink.js';
	import { createShareableLink, copyToClipboard } from './utils/exportUtils.js';
	import { trackEvent } from './utils/analytics.js';
	import { publishResult, unpublishResult } from './services/publishResultService.js';
	import { analysisStore } from '../stores/analyses';
	import { PUBLISHED_RETENTION_DAYS, PUBLISH_MAX_BYTES } from './config/env.ts';
	import { Link } from 'lucide-svelte';

	export let analysis = null;

	let copied = false;
	let failed = false;
	let link = '';

	// 'idle' | 'confirm' | 'publishing' | 'unpublishing'
	let step = 'idle';
	let problem = null;
	// A publication made or withdrawn in this session, ahead of the analysis prop catching up.
	// undefined: use the prop; null: withdrawn; object: just published.
	let localPublished = undefined;

	$: effective =
		localPublished === undefined
			? analysis
			: {
					...analysis,
					metadata: { ...analysis?.metadata, published: localPublished ?? undefined }
				};
	$: share = shareLinkState(effective);

	const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'long' });

	function resultDocument() {
		const r = analysis?.result;
		if (typeof r === 'string') return JSON.parse(r);
		return r;
	}

	function resultSummary() {
		try {
			const doc = resultDocument();
			const input = doc?.input || {};
			return {
				fileName: input['file name'] || null,
				sequences: input['number of sequences'] ?? null,
				hasTree: Boolean(input.trees && Object.keys(input.trees).length)
			};
		} catch {
			return { fileName: null, sequences: null, hasTree: false };
		}
	}

	$: summary = step === 'confirm' ? resultSummary() : null;
	$: keepUntil = new Date(Date.now() + PUBLISHED_RETENTION_DAYS * 86400000);
	$: maxMiB = Math.round(PUBLISH_MAX_BYTES / (1024 * 1024));

	async function copy() {
		if (!share.enabled) return;
		link = createShareableLink(share.jobId);
		failed = !(await copyToClipboard(link));
		copied = !failed;
		trackEvent('share-link-copied', { method: analysis?.method || 'unknown' });
	}

	const PROBLEMS = {
		disabled: 'Publishing is not enabled on this server.',
		invalid_method: 'The server does not accept this kind of result.',
		invalid_json: 'The result could not be read as JSON.',
		not_a_result: 'The server did not recognise this as a result of this method.',
		quota_exceeded: 'The server has reached its storage limit for published results.',
		error: 'The server could not store the result. Try again later.'
	};

	function describe(res) {
		switch (res.state) {
			case 'too_large':
				return `This result is larger than the ${maxMiB} MiB the server accepts, so it cannot be published. Download the JSON instead.`;
			case 'rate_limited':
				return res.retryAfterSeconds
					? `Too many publications from your network. Try again in about ${Math.ceil(res.retryAfterSeconds / 60)} minute(s).`
					: 'Too many publications from your network. Try again later.';
			case 'unreachable':
				return `Could not reach the server. ${res.reason || ''} The result is still saved in this browser and can be downloaded.`;
			case 'not_a_result':
				return res.reason ? `${PROBLEMS.not_a_result} (${res.reason})` : PROBLEMS.not_a_result;
			default:
				return PROBLEMS[res.state] || 'The server sent a reply this page cannot read.';
		}
	}

	function begin() {
		problem = null;
		step = 'confirm';
	}

	function cancel() {
		step = 'idle';
		problem = null;
	}

	async function publish() {
		step = 'publishing';
		problem = null;
		let res;
		try {
			res = await publishResult({
				method: String(analysis.method).toLowerCase(),
				result: analysis.result
			});
		} catch (e) {
			res = { state: 'unreachable', reason: e?.message };
		}
		if (res.state !== 'published') {
			problem = describe(res);
			step = 'idle';
			return;
		}
		// Written only after the server has acknowledged, so a failed publish leaves no stale record.
		const published = {
			id: res.id,
			expiresAt: res.expiresAt.toISOString(),
			deleteToken: res.deleteToken
		};
		localPublished = published;
		try {
			await analysisStore.setPublished(analysis.id, published);
		} catch (e) {
			console.error('Could not save the publication record', e);
			problem =
				'Published, but this browser could not remember it. Copy the link now; you will not be able to unpublish later.';
		}
		step = 'idle';
		trackEvent('result-published', { method: analysis?.method || 'unknown' });
		await copy();
	}

	async function unpublish() {
		const p = effective?.metadata?.published;
		if (!p) return;
		step = 'unpublishing';
		problem = null;
		const res = await unpublishResult({ id: p.id, deleteToken: p.deleteToken });
		step = 'idle';
		if (res.state === 'deleted' || res.state === 'not_found') {
			localPublished = null;
			copied = false;
			try {
				await analysisStore.clearPublished(analysis.id);
			} catch (e) {
				console.error('Could not clear the publication record', e);
			}
			return;
		}
		problem =
			res.state === 'forbidden'
				? "The server did not accept this browser's delete token, so the result was not removed."
				: describe(res);
	}
</script>

<div class="share-result mb-4 rounded-lg border border-border-subtle bg-white p-4 shadow-md">
	<div class="flex flex-wrap items-center gap-3">
		{#if share.kind === 'publish'}
			<button
				type="button"
				data-testid="publish-result"
				on:click={begin}
				disabled={step !== 'idle'}
				class="flex items-center rounded bg-brand-royal px-4 py-2 font-semibold text-white hover:bg-brand-deep focus:outline-none focus:ring-2 focus:ring-brand-royal focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
			>
				<Link class="mr-2 h-5 w-5" />
				Publish to get a share link
			</button>
		{:else}
			<button
				type="button"
				data-testid="copy-share-link"
				on:click={copy}
				disabled={!share.enabled}
				class="flex items-center rounded bg-brand-royal px-4 py-2 font-semibold text-white hover:bg-brand-deep focus:outline-none focus:ring-2 focus:ring-brand-royal focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
			>
				<Link class="mr-2 h-5 w-5" />
				{copied ? 'Link copied' : 'Copy share link'}
			</button>
		{/if}
		{#if share.kind === 'published'}
			<button
				type="button"
				data-testid="unpublish-result"
				on:click={unpublish}
				disabled={step !== 'idle'}
				class="rounded border border-border-subtle px-4 py-2 text-text-rich hover:bg-surface-sunken disabled:opacity-50"
			>
				{step === 'unpublishing' ? 'Removing...' : 'Unpublish'}
			</button>
		{/if}
		{#if !share.enabled && share.message}
			<span class="text-sm text-text-slate" data-testid="share-disabled-reason"
				>{share.message}</span
			>
		{/if}
	</div>

	{#if problem}
		<p class="mt-3 text-sm text-status-error-text" role="alert" data-testid="publish-problem">
			{problem}
		</p>
	{/if}

	{#if step === 'confirm' || step === 'publishing'}
		<div
			class="mt-3 rounded border border-border-subtle bg-surface-sunken p-3 text-sm text-text-slate"
			data-testid="publish-confirm"
		>
			<p class="mb-2 font-semibold text-text-rich">Publish this result to the Datamonkey server?</p>
			<p class="mb-1">
				This uploads the result JSON to the Datamonkey server. Anyone with the link can then open
				it, and the page they see says the analysis was run in a browser and not by Datamonkey.
			</p>
			<ul class="mb-2 ml-5 list-disc">
				<li>
					The result is uploaded as it is. It includes the input file name as recorded in the result{#if summary?.fileName}:
						<code class="break-all">{summary.fileName}</code>{/if}, the number of sequences{#if summary?.sequences != null}&nbsp;({summary.sequences}){/if},
					and
					{#if summary?.hasTree}the tree, which contains sequence names{:else}any tree it contains,
						which has sequence names{/if}.
				</li>
				<li>
					Your alignment file is not uploaded. The result does include the settings HyPhy recorded
					and per-sequence and per-site results.
				</li>
				<li>
					The server keeps the result until about {dateFormat.format(keepUntil)}
					({PUBLISHED_RETENTION_DAYS} days), then it stops being available. The upload cannot be edited.
				</li>
				<li>
					You can remove it earlier with Unpublish, but only from this browser. If you clear this
					browser's data, you lose that ability.
				</li>
				<li>
					The server does not store your IP address with the result. It counts requests per address
					for up to 24 hours to limit abuse.
				</li>
			</ul>
			<div class="flex gap-2">
				<button
					type="button"
					data-testid="publish-confirm-yes"
					on:click={publish}
					disabled={step === 'publishing'}
					class="rounded bg-brand-royal px-3 py-1 font-semibold text-white hover:bg-brand-deep disabled:opacity-50"
				>
					{step === 'publishing' ? 'Uploading...' : 'Upload and publish'}
				</button>
				<button
					type="button"
					data-testid="publish-confirm-cancel"
					on:click={cancel}
					disabled={step === 'publishing'}
					class="rounded border border-border-subtle px-3 py-1 text-text-rich hover:bg-white disabled:opacity-50"
				>
					Cancel
				</button>
			</div>
		</div>
	{/if}

	{#if share.enabled && (copied || failed || share.kind === 'published')}
		<div class="mt-3 text-sm text-text-slate" data-testid="share-dialog">
			{#if copied || failed}
				<input
					type="text"
					readonly
					value={link}
					on:focus={(e) => e.currentTarget.select()}
					class="mb-2 w-full rounded border border-border-subtle p-2 font-mono text-xs"
					aria-label="Share link"
				/>
			{/if}
			{#if failed}
				<p class="mb-1 text-status-error-text">
					Your browser blocked copying. Select the link above and copy it manually.
				</p>
			{/if}
			<p class="mb-1">
				Anyone with this link can view these results, including sequence names and trees. Do not
				share it if the data is confidential.
			</p>
			<p>
				{#if share.kind === 'published'}
					You published this result from this browser. The server keeps it until about {dateFormat.format(
						share.expiresAt
					)}, or until you unpublish it. The link stops working after that.
				{:else}
					The server plans to keep the result until about {dateFormat.format(share.expiresAt)}. The
					link stops working after that.
				{/if}
			</p>
		</div>
	{/if}
</div>
