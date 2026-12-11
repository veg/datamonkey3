<script>
	import { onMount } from 'svelte';
	import { browser } from '$app/environment';
	import { page } from '$app/state';
	import { analysisStore } from '../../../stores/analyses';
	import ViewerBoundary from '../../../lib/ViewerBoundary.svelte';
	import AnalysisResultViewer from '../../../lib/AnalysisResultViewer.svelte';
	import { fetchSharedResult } from '../../../lib/services/sharedResultService.js';
	import { methodFromJobIdShape, isKnownMethod } from '../../../lib/utils/jobId.js';
	import { RESULT_RETENTION_DAYS } from '../../../lib/config/env.ts';
	import { exportData } from '../../../lib/utils/exportUtils.js';
	import { safeParseJSON } from '../../../lib/utils/jsonUtils';

	const jobId = page.params.jobId;

	// view.kind: loading | invalid | unreachable | not_found | in_progress | failed |
	//            unknown_method | ready
	let view = $state({ kind: 'loading' });

	const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'long' });

	function localResult(analysis) {
		if (!analysis || analysis.status !== 'completed' || !analysis.result) return null;
		const doc =
			typeof analysis.result === 'string' ? safeParseJSON(analysis.result) : analysis.result;
		return doc && typeof doc === 'object' ? doc : null;
	}

	async function load() {
		view = { kind: 'loading' };
		if (!methodFromJobIdShape(jobId)) {
			view = { kind: 'invalid' };
			return;
		}

		// The submitting browser keeps its own copy, which outlives the server's.
		try {
			const analysis = await analysisStore.findByJobId(jobId);
			const doc = localResult(analysis);
			if (doc) {
				view = { kind: 'ready', source: 'local', result: doc, method: methodFromJobIdShape(jobId) };
				return;
			}
		} catch (e) {
			console.warn('Could not read the local analysis history; asking the server.', e);
		}

		const reply = await fetchSharedResult(jobId);
		switch (reply.state) {
			case 'found':
				view = {
					kind: 'ready',
					source: 'server',
					result: reply.result,
					method: reply.method,
					origin: reply.origin,
					expiresAt: reply.expiresAt
				};
				break;
			case 'invalid':
				view = { kind: 'invalid' };
				break;
			default:
				view = { kind: reply.state, ...reply };
		}
	}

	function downloadJson() {
		exportData(view.result, `${view.method}_${jobId}.json`, 'json');
	}

	onMount(() => {
		if (browser) load();
	});
</script>

<svelte:head>
	<title>Shared result | Datamonkey</title>
	<!-- The job id in this URL is the whole access control; keep it out of Referer headers. -->
	<meta name="referrer" content="no-referrer" />
</svelte:head>

<div class="container mx-auto p-8" data-testid="shared-result">
	<h1 class="mb-4 text-2xl font-bold text-text-rich">Shared result</h1>

	{#if view.kind === 'loading'}
		<div class="flex flex-col items-center justify-center p-12" data-testid="shared-loading">
			<p class="text-text-slate">Loading result from the server...</p>
		</div>
	{:else if view.kind === 'invalid'}
		<div
			class="rounded-premium border border-status-error-border bg-status-error-bg p-4 text-status-error-text"
			data-testid="shared-invalid"
		>
			<h2 class="font-bold">This link is not valid</h2>
			<p>
				A result link looks like <code>/results/fel-</code> followed by a long identifier. Check that
				the whole link was copied.
			</p>
		</div>
	{:else if view.kind === 'unreachable'}
		<div
			class="rounded-premium border border-status-warning bg-status-warning-bg p-4 text-status-warning-text"
			data-testid="shared-unreachable"
		>
			<h2 class="font-bold">Could not reach the server</h2>
			<p class="mb-3">
				{view.reason || 'The request failed.'} This does not mean the result is gone.
			</p>
			<button
				type="button"
				onclick={load}
				class="rounded bg-status-warning px-3 py-1 text-sm text-white hover:bg-accent-copper"
			>
				Retry
			</button>
		</div>
	{:else if view.kind === 'not_found'}
		<div
			class="rounded-premium border border-status-error-border bg-status-error-bg p-4 text-status-error-text"
			data-testid="shared-not-found"
		>
			<h2 class="font-bold">Result not found, expired or unpublished</h2>
			<p>
				The server keeps results for about {RESULT_RETENTION_DAYS} days, and a result that was published
				from a browser can be unpublished by the person who published it. If this link is older than
				that, was unpublished, or was mistyped, the result is no longer available. The person who ran
				it may still have a copy in their browser or as a downloaded JSON file.
			</p>
		</div>
	{:else if view.kind === 'in_progress'}
		<div class="rounded-premium bg-surface-sunken p-4" data-testid="shared-in-progress">
			<h2 class="font-bold">This analysis has not finished</h2>
			<p class="mb-3">
				It is currently {view.status}. Reload this page once it has completed.
			</p>
			<button
				type="button"
				onclick={load}
				class="rounded bg-brand-royal px-3 py-1 text-sm text-white hover:bg-brand-deep"
			>
				Reload
			</button>
		</div>
	{:else if view.kind === 'failed'}
		<div
			class="rounded-premium border border-status-error-border bg-status-error-bg p-4 text-status-error-text"
			data-testid="shared-failed"
		>
			<h2 class="font-bold">
				{view.status === 'cancelled' ? 'This analysis was cancelled' : 'This analysis failed'}
			</h2>
			{#if view.error}
				<pre class="mt-2 overflow-x-auto whitespace-pre-wrap font-mono text-xs">{view.error}</pre>
			{/if}
		</div>
	{:else if view.kind === 'ready'}
		<div class="mb-4 rounded-premium bg-surface-sunken p-4 text-sm text-text-slate">
			{#if view.source === 'local'}
				<p data-testid="shared-source-local">
					This result is in your browser's own history, so it is shown from there rather than from
					the server.
				</p>
			{:else if view.origin === 'published'}
				<p data-testid="shared-published-notice">
					This result was uploaded from a browser run. Datamonkey did not run the analysis and
					cannot vouch for its numbers. It is visible to anyone with this link.
					{#if view.expiresAt}
						The server plans to keep it until about {dateFormat.format(view.expiresAt)}, unless the
						person who published it removes it sooner.
					{/if}
				</p>
			{:else}
				<p data-testid="shared-notice">
					Shared results are visible to anyone with this link.
					{#if view.expiresAt}
						The server plans to keep this one until about {dateFormat.format(view.expiresAt)}.
					{/if}
				</p>
			{/if}
			<button
				type="button"
				onclick={downloadJson}
				data-testid="shared-download"
				class="mt-2 rounded bg-brand-royal px-3 py-1 text-white hover:bg-brand-deep"
			>
				Download JSON
			</button>
		</div>

		{#if !isKnownMethod(view.method)}
			<div
				class="rounded-premium bg-status-warning-bg p-4 text-status-warning-text"
				data-testid="shared-unknown-method"
			>
				<h2 class="font-bold">This version of Datamonkey cannot display "{view.method}" results</h2>
				<p>Download the JSON above to view them elsewhere.</p>
			</div>
		{:else}
			<ViewerBoundary>
				<AnalysisResultViewer result={view.result} method={view.method} />
				{#snippet failed(error)}
					<div
						class="rounded-premium border border-status-error-border bg-status-error-bg p-4 text-status-error-text"
						data-testid="shared-viewer-error"
					>
						<h2 class="font-bold">The result could not be displayed</h2>
						<p>
							The viewer failed on this result ({error?.message || 'unknown error'}). Download the
							JSON above to inspect it directly.
						</p>
					</div>
				{/snippet}
			</ViewerBoundary>
		{/if}
	{/if}
</div>
