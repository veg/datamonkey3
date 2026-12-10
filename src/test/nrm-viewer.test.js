import { describe, it, expect } from 'vitest';
import * as hyphyScope from 'hyphy-scope';
import { pickNrmViewer } from '../lib/utils/nrmViewer.js';
import { getHyphyScopeVisualization } from '../lib/utils/viewerComponents.js';

describe('pickNrmViewer', () => {
	it('uses the dedicated NRM viewer when hyphy-scope exports one', () => {
		const Dedicated = { name: 'NrmVisualization' };
		expect(pickNrmViewer({ NrmVisualization: Dedicated })).toBe(Dedicated);
	});

	it('returns null on a hyphy-scope release without it, so the raw results show', () => {
		expect(pickNrmViewer({ FelVisualization: {} })).toBeNull();
	});

	it('agrees with the viewer map for the installed hyphy-scope', () => {
		expect(getHyphyScopeVisualization('nrm')).toBe(hyphyScope.NrmVisualization ?? null);
		expect(getHyphyScopeVisualization('NRM')).toBe(hyphyScope.NrmVisualization ?? null);
	});
});
