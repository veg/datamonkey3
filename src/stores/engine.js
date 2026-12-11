import { writable } from 'svelte/store';

/**
 * Whether the in-browser HyPhy (WASM) engine can be used.
 *
 * `status` is 'loading' until the page has tried to start the engine, then 'ready' or
 * 'unavailable'. Everything that needs the engine (Local execution, the datareader) reads this
 * rather than the Aioli instance, so a failed or unsupported engine turns off those features
 * individually instead of taking the page down. `reason` is the sentence shown to the user.
 */
export const engineStatus = writable({ status: 'loading', reason: null });

export function markEngineReady() {
	engineStatus.set({ status: 'ready', reason: null });
}

export function markEngineUnavailable(reason) {
	engineStatus.set({ status: 'unavailable', reason });
}

/** True when this browser can run WebAssembly at all. */
export function webAssemblySupported() {
	return typeof WebAssembly === 'object' && typeof WebAssembly.instantiate === 'function';
}
