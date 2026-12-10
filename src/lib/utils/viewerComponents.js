// Which result component renders a method's HyPhy JSON. Shared by the local analysis page and the
// server-backed /results/<jobId> page.
import {
	FelVisualization as HyphyScopeFel,
	MemeVisualization,
	BustedVisualization,
	RelaxVisualization,
	SlacVisualization,
	BgmVisualization,
	FadeVisualization,
	GardVisualization,
	PrimeVisualization
} from 'hyphy-scope';
import * as hyphyScope from 'hyphy-scope';
import { pickContrastFelViewer } from './contrastFelViewer.js';
import { pickNrmViewer } from './nrmViewer.js';
import AxomemeResults from '../AxomemeResults.svelte';
import AbsrelVisualizationWrapper from '../AbsrelVisualizationWrapper.svelte';
import FubarVisualizationWrapper from '../FubarVisualizationWrapper.svelte';
import MultiHitVisualizationWrapper from '../MultiHitVisualizationWrapper.svelte';

/**
 * @param {string} method
 * @returns {import('svelte').Component | null} null when the method has no visualisation
 */
export function getHyphyScopeVisualization(method) {
	const methodLower = method.toLowerCase();
	switch (methodLower) {
		case 'fel':
			return HyphyScopeFel;
		case 'contrast-fel':
			// Group-difference tests, per-group rates and q-values need hyphy-scope's own viewer
			return pickContrastFelViewer(hyphyScope, HyphyScopeFel);
		case 'axomeme':
			// Not a hyphy-scope visualiser — AxoMEME emits per-site predictions rather than a HyPhy
			// results document — but it renders through the same slot, which takes any component
			// accepting `data`.
			return AxomemeResults;
		case 'meme':
			return MemeVisualization;
		case 'absrel':
		case 'abserel':
			return AbsrelVisualizationWrapper;
		case 'busted':
			return BustedVisualization;
		case 'relax':
			return RelaxVisualization;
		case 'slac':
			return SlacVisualization;
		case 'fubar':
		case 'b-still':
		case 'bstill':
			return FubarVisualizationWrapper;
		case 'bgm':
			return BgmVisualization;
		case 'fade':
			return FadeVisualization;
		case 'gard':
			return GardVisualization;
		case 'multi-hit':
		case 'multihit':
			return MultiHitVisualizationWrapper;
		case 'nrm':
			// Null (raw results) until the installed hyphy-scope exports NrmVisualization
			return pickNrmViewer(hyphyScope);
		case 'prime':
			return PrimeVisualization;
		default:
			return null;
	}
}
