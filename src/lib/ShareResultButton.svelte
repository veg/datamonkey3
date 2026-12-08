<script>
	import { shareLinkState } from './utils/shareLink.js';
	import { createShareableLink, copyToClipboard } from './utils/exportUtils.js';
	import { trackEvent } from './utils/analytics.js';
	import { Link } from 'lucide-svelte';

	export let analysis = null;

	let copied = false;
	let failed = false;
	let link = '';

	$: share = shareLinkState(analysis);

	async function copy() {
		if (!share.enabled) return;
		link = createShareableLink(share.jobId);
		failed = !(await copyToClipboard(link));
		copied = !failed;
		trackEvent('share-link-copied', { method: analysis?.method || 'unknown' });
	}

	const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'long' });
</script>

<div class="share-result mb-4 rounded-lg border border-border-subtle bg-white p-4 shadow-md">
	<div class="flex flex-wrap items-center gap-3">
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
		{#if !share.enabled && share.message}
			<span class="text-sm text-text-slate" data-testid="share-disabled-reason"
				>{share.message}</span
			>
		{/if}
	</div>

	{#if share.enabled && (copied || failed)}
		<div class="mt-3 text-sm text-text-slate" data-testid="share-dialog">
			<input
				type="text"
				readonly
				value={link}
				on:focus={(e) => e.currentTarget.select()}
				class="mb-2 w-full rounded border border-border-subtle p-2 font-mono text-xs"
				aria-label="Share link"
			/>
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
				The server plans to keep the result until about {dateFormat.format(share.expiresAt)}. The
				link stops working after that.
			</p>
		</div>
	{/if}
</div>
