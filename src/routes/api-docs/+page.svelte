<script>
	import { onMount } from 'svelte';
	import { DATAMONKEY_SERVER_URL } from '$lib/config/env';

	const API = `${DATAMONKEY_SERVER_URL.replace(/\/+$/, '')}/api/v1`;

	// The method list is read from the server so this page cannot drift from what it accepts.
	let methods = $state([]);
	let methodsState = $state('loading');

	onMount(async () => {
		try {
			const res = await fetch(`${API}/methods`);
			if (!res.ok) throw new Error(`HTTP ${res.status}`);
			const body = await res.json();
			methods = Array.isArray(body.methods) ? body.methods : [];
			methodsState = 'ready';
		} catch {
			methodsState = 'unavailable';
		}
	});

	const example = `API=${API}

# 1. Get a key (shown once; keep it)
KEY=$(curl -s -X POST $API/issueKey | jq -r .api_key)

# 2. Submit an alignment and a tree
ID=$(curl -s -X POST $API/submit \\
  -H "X-API-Key: $KEY" -H 'content-type: application/json' \\
  -d "$(jq -n --rawfile a aln.fasta --rawfile t tree.nwk \\
        '{method:"FEL", alignment:$a, tree:$t}')" | jq -r .id)

# 3. Poll until the status is "completed"
curl -s "$API/status?id=$ID"

# 4. Download the HyPhy result JSON
curl -s "$API/results/$ID" > fel.json`;

	const submitResponse = `{
  "time_stamp": "2026-12-07T12:00:00.000Z",
  "id": "5446bc0d355080301f18a8c6",
  "method": "fel",
  "status": "pending",
  "url": "/api/v1/results/5446bc0d355080301f18a8c6",
  "status_url": "/api/v1/status?id=5446bc0d355080301f18a8c6",
  "warnings": [],
  "ignored": []
}`;

	const submitFields = [
		['method', 'Required. Case-insensitive method name, for example FEL, MEME or BUSTED.'],
		['alignment', 'Required. The alignment as FASTA or NEXUS text.'],
		[
			'tree',
			'Newick tree, with branch labels where the method needs them. nwk_tree is accepted too.'
		],
		['gencodeid', 'Genetic code id, as in Datamonkey 2. Defaults to the Universal code.'],
		['params', 'Object of method parameters. Names and defaults are listed under Methods below.']
	];

	const errors = [
		['400', 'The request or the alignment failed validation; details lists each problem.'],
		['401 / 403', 'The key is missing or invalid (401), or has expired (403).'],
		['404', 'No job has that id.'],
		[
			'409',
			'Results were requested before the job completed; the body carries the current status.'
		],
		['413', 'The request, alignment or tree is over the size limit.'],
		['429', 'The key has used its job quota, or a rate limit was hit (see Retry-After).']
	];

	const differences = [
		'Job ids are Datamonkey 3 ids. Ids issued by Datamonkey 2 do not resolve.',
		'fastaLoc is not supported. Send the alignment text in alignment.',
		'status takes the id from the query string and no longer needs method.',
		'url in the submit response is a path to the result JSON, not a web page.',
		'issueKey returns a JSON object rather than a quoted string.',
		'mail is accepted and ignored: there is no completion e-mail.',
		'Key and quota errors use 400, 401, 403, 413 and 429 instead of 500.'
	];
</script>

<svelte:head>
	<title>REST API — Datamonkey 3</title>
	<meta
		name="description"
		content="Submit HyPhy analyses to Datamonkey from scripts and fetch their status and results over HTTP."
	/>
</svelte:head>

<div class="container mx-auto max-w-4xl p-2 sm:p-6" data-testid="api-docs">
	<div class="mb-8">
		<h1 class="mb-2 text-4xl font-bold text-gray-900">REST API</h1>
		<p class="text-lg text-gray-600">
			Submit analyses from a script and fetch their status and results over HTTP. Jobs run on the
			same cluster, with the same validation, as jobs submitted from this site.
		</p>
		<p class="mt-3 text-sm text-gray-700">
			Base URL: <code class="rounded bg-gray-100 px-1.5 py-0.5" data-testid="api-base">{API}</code>
		</p>
	</div>

	<p class="mb-8 text-sm text-gray-700" data-testid="api-cite">
		Work that uses this API should cite Datamonkey 3 and the methods it ran; see
		<a class="font-medium text-brand-royal underline" href="/cite">How to cite</a>.
	</p>

	<section class="mb-8">
		<h2 class="mb-3 text-2xl font-semibold text-gray-900">Quick start</h2>
		<pre class="overflow-x-auto rounded-lg bg-gray-900 p-4 text-sm text-gray-100"><code
				>{example}</code
			></pre>
	</section>

	<section class="mb-8">
		<h2 class="mb-3 text-2xl font-semibold text-gray-900">Keys</h2>
		<p class="mb-3 text-sm text-gray-700">
			<code>POST /issueKey</code> returns a new key. The key is shown once and only its hash is
			stored, so keep it somewhere safe. A key allows a fixed number of submissions over a fixed
			lifetime; both are in the response as <code>job_request_limit</code> and
			<code>expires</code>. <code>POST /keyInfo</code> reports how much of a key is left and the jobs
			submitted with it.
		</p>
		<p class="text-sm text-gray-700">
			Send the key as an <code>X-API-Key</code> header, as
			<code>Authorization: Bearer &lt;key&gt;</code>, or as <code>api_key</code> in the JSON body.
			Only <code>submit</code> and <code>keyInfo</code> need a key. A job id is enough to read that job's
			status and results, so treat job ids as private if the data is.
		</p>
	</section>

	<section class="mb-8">
		<h2 class="mb-3 text-2xl font-semibold text-gray-900">Endpoints</h2>

		<h3 class="mb-2 mt-4 font-mono text-base font-semibold text-gray-900">POST /submit</h3>
		<p class="mb-2 text-sm text-gray-700">Starts a job. The body is JSON:</p>
		<div class="overflow-x-auto">
			<table class="mb-3 w-full text-left text-sm">
				<tbody>
					{#each submitFields as [name, text] (name)}
						<tr class="border-t border-gray-200">
							<td class="whitespace-nowrap py-2 pr-4 align-top font-mono">{name}</td>
							<td class="py-2 text-gray-700">{text}</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
		<p class="mb-2 text-sm text-gray-700">
			Other top-level fields are passed through as parameters, so Datamonkey 2 field names keep
			working; <code>params</code> wins on a conflict. The response:
		</p>
		<pre class="overflow-x-auto rounded-lg bg-gray-100 p-4 text-sm text-gray-800"><code
				>{submitResponse}</code
			></pre>

		<h3 class="mb-2 mt-6 font-mono text-base font-semibold text-gray-900">GET /status?id=ID</h3>
		<p class="text-sm text-gray-700">
			Returns <code>id</code>, <code>status</code> (<code>queued</code>, <code>running</code>,
			<code>completed</code>, <code>aborted</code> and so on), <code>url</code> and, for a failed
			job, <code>error</code>. <code>/status/ID</code> works as well.
		</p>

		<h3 class="mb-2 mt-6 font-mono text-base font-semibold text-gray-900">GET /results/ID</h3>
		<p class="text-sm text-gray-700">
			Returns the HyPhy result JSON for a completed job. The same file can be opened on this site
			from the Data tab to view it.
		</p>

		<h3 class="mb-2 mt-6 font-mono text-base font-semibold text-gray-900">GET /methods</h3>
		<p class="text-sm text-gray-700">
			Returns every method with its parameters and defaults, plus the accepted method-name aliases.
		</p>
	</section>

	<section class="mb-8">
		<h2 class="mb-3 text-2xl font-semibold text-gray-900">Errors</h2>
		<div class="overflow-x-auto">
			<table class="w-full text-left text-sm">
				<tbody>
					{#each errors as [code, text] (code)}
						<tr class="border-t border-gray-200">
							<td class="whitespace-nowrap py-2 pr-4 align-top font-mono">{code}</td>
							<td class="py-2 text-gray-700">{text}</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
		<p class="mt-2 text-sm text-gray-700">
			A submission that is rejected does not count against the key's quota.
		</p>
	</section>

	<section class="mb-8">
		<h2 class="mb-3 text-2xl font-semibold text-gray-900">Methods</h2>
		{#if methodsState === 'loading'}
			<p class="text-sm text-gray-600">Loading the method list from the server…</p>
		{:else if methodsState === 'unavailable'}
			<p class="text-sm text-gray-700" data-testid="api-methods-unavailable">
				The method list could not be loaded from the server just now. Request
				<code>{API}/methods</code> directly to see it.
			</p>
		{:else}
			<div class="space-y-3" data-testid="api-methods">
				{#each methods as m (m.method)}
					<details class="rounded-lg border border-gray-200 bg-white p-3">
						<summary class="cursor-pointer text-sm">
							<span class="font-mono font-semibold text-gray-900">{m.method}</span>
							<span class="text-gray-700"> — {m.name}: {m.description}</span>
						</summary>
						{#if m.params && Object.keys(m.params).length}
							<div class="overflow-x-auto">
								<table class="mt-3 w-full text-left text-sm">
									<thead>
										<tr class="text-gray-500">
											<th class="py-1 pr-4 font-medium">Parameter</th>
											<th class="py-1 pr-4 font-medium">Default</th>
											<th class="py-1 font-medium">Meaning</th>
										</tr>
									</thead>
									<tbody>
										{#each Object.entries(m.params) as [name, p] (name)}
											<tr class="border-t border-gray-200">
												<td class="whitespace-nowrap py-1.5 pr-4 align-top font-mono">{name}</td>
												<td class="whitespace-nowrap py-1.5 pr-4 align-top font-mono"
													>{p.default ?? ''}</td
												>
												<td class="py-1.5 text-gray-700">{p.description ?? ''}</td>
											</tr>
										{/each}
									</tbody>
								</table>
							</div>
						{:else}
							<p class="mt-2 text-sm text-gray-600">No parameters.</p>
						{/if}
					</details>
				{/each}
			</div>
		{/if}
	</section>

	<section>
		<h2 class="mb-3 text-2xl font-semibold text-gray-900">Coming from the Datamonkey 2 API</h2>
		<ul class="list-disc space-y-1 pl-5 text-sm text-gray-700">
			{#each differences as d (d)}
				<li>{d}</li>
			{/each}
		</ul>
	</section>
</div>
