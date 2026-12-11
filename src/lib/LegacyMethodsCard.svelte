<script>
	import { History, ExternalLink } from 'lucide-svelte';
	import { DM2_ONLY_METHODS, legacyUrl } from './config/externalLinks.js';
	import { trackEvent } from './utils/analytics.js';

	// 'card' on the landing page, 'compact' under the method dropdown.
	export let variant = 'card';
</script>

<!-- Methods that are not in DM3 and are served by classic Datamonkey (DM2) -->
<div
	class={variant === 'compact'
		? 'mt-3 text-sm text-text-slate'
		: 'mb-4 rounded-premium border border-border-platinum bg-white p-premium-lg shadow-premium'}
	data-testid="legacy-methods-{variant}"
>
	<h3 class="flex items-center gap-2 text-base font-bold text-text-rich">
		{#if variant === 'card'}<History size={18} />{/if}
		Also on classic Datamonkey
	</h3>
	<p class="mt-1 text-sm text-text-slate">
		These methods are not part of this version yet. They open on the classic Datamonkey site.
	</p>
	<ul class="mt-2 flex flex-col gap-1.5 sm:flex-row sm:flex-wrap sm:gap-x-6">
		{#each DM2_ONLY_METHODS as m (m.id)}
			<li>
				<a
					href={legacyUrl(m.path)}
					target="_blank"
					rel="noopener noreferrer"
					class="inline-flex items-center gap-1.5 font-semibold text-brand-royal hover:text-brand-deep"
					data-testid="legacy-link-{m.id}"
					title={m.description}
					onclick={() => trackEvent('legacy-method-clicked', { method: m.id, placement: variant })}
				>
					{m.name}
					<ExternalLink size={12} />
				</a>
				{#if variant === 'card'}
					<span class="block text-xs text-text-slate">{m.description}</span>
				{/if}
			</li>
		{/each}
	</ul>
</div>
