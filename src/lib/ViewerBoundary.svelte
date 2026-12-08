<script>
	// Catches a render error thrown by a result viewer so the surrounding page can offer the raw JSON
	// instead of going blank. Lives in its own file because the installed eslint-plugin-svelte parser
	// predates <svelte:boundary> (see eslint.config.js).
	let { children, failed } = $props();
</script>

<svelte:boundary {failed}>{@render children()}</svelte:boundary>
