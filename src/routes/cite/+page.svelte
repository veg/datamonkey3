<script>
	import {
		DM3_CITATION,
		DM3_CITATION_TEXT,
		DM3_CITATION_BIBTEX,
		DM3_DOI_URL
	} from '$lib/config/citation.js';
	import { LEGACY_DM2_URL } from '$lib/config/externalLinks.js';

	let copied = $state('');

	async function copy(what, text) {
		try {
			await navigator.clipboard.writeText(text);
			copied = what;
			setTimeout(() => {
				if (copied === what) copied = '';
			}, 2000);
		} catch {
			copied = '';
		}
	}
</script>

<svelte:head>
	<title>How to cite — Datamonkey 3</title>
	<meta name="description" content="How to cite Datamonkey 3 and the methods it runs." />
	<meta name="citation_title" content={DM3_CITATION.title} />
	<meta name="citation_journal_title" content={DM3_CITATION.journalFull} />
	<meta name="citation_publication_date" content={String(DM3_CITATION.year)} />
	<meta name="citation_doi" content={DM3_CITATION.doi} />
</svelte:head>

<div class="container mx-auto max-w-4xl p-2 sm:p-6" data-testid="cite-page">
	<div class="mb-8">
		<h1 class="mb-2 text-4xl font-bold text-gray-900">How to cite</h1>
		<p class="text-lg text-gray-600">
			If you publish results obtained with Datamonkey 3, please cite the paper below together with
			the paper for each method you used.
		</p>
	</div>

	<section class="mb-8">
		<h2 class="mb-3 text-2xl font-semibold text-gray-900">Datamonkey 3</h2>
		<p class="mb-3 text-base text-gray-800" data-testid="cite-text">{DM3_CITATION_TEXT}</p>
		<div class="flex flex-wrap items-center gap-3 text-sm">
			<a
				class="font-medium text-brand-royal underline"
				href={DM3_DOI_URL}
				target="_blank"
				rel="noopener noreferrer"
				data-testid="cite-doi">{DM3_DOI_URL}</a
			>
			<button
				type="button"
				class="rounded border border-gray-300 px-3 py-1 text-gray-800 hover:bg-gray-50"
				onclick={() => copy('text', DM3_CITATION_TEXT)}
				data-testid="cite-copy-text"
			>
				{copied === 'text' ? 'Copied' : 'Copy citation'}
			</button>
		</div>

		<h3 class="mb-2 mt-6 text-base font-semibold text-gray-900">BibTeX</h3>
		<pre
			class="overflow-x-auto rounded-lg bg-gray-900 p-4 text-sm text-gray-100"
			data-testid="cite-bibtex"><code>{DM3_CITATION_BIBTEX}</code></pre>
		<button
			type="button"
			class="mt-2 rounded border border-gray-300 px-3 py-1 text-sm text-gray-800 hover:bg-gray-50"
			onclick={() => copy('bibtex', DM3_CITATION_BIBTEX)}
			data-testid="cite-copy-bibtex"
		>
			{copied === 'bibtex' ? 'Copied' : 'Copy BibTeX'}
		</button>
	</section>

	<section class="mb-8">
		<h2 class="mb-3 text-2xl font-semibold text-gray-900">Methods</h2>
		<p class="text-sm text-gray-700">
			Each analysis has its own paper. HyPhy records that reference in the result file under
			<code class="rounded bg-gray-100 px-1.5 py-0.5">analysis.citation</code>, and most result pages
			show it in their summary.
		</p>
	</section>

	<section class="mb-8">
		<h2 class="mb-3 text-2xl font-semibold text-gray-900">Datamonkey 2</h2>
		<p class="text-sm text-gray-700">
			Results produced on the previous version of the site should cite it as listed on
			<a
				class="font-medium text-brand-royal underline"
				href={`${LEGACY_DM2_URL}/citations`}
				target="_blank"
				rel="noopener noreferrer">its citations page</a
			>.
		</p>
	</section>
</div>
