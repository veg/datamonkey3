import { describe, it, expect } from 'vitest';
import * as hyphyScope from 'hyphy-scope';
import { pickContrastFelViewer } from '../lib/utils/contrastFelViewer.js';

const Fallback = { name: 'FelVisualization' };

describe('pickContrastFelViewer', () => {
	it('uses the dedicated Contrast-FEL viewer when hyphy-scope exports one', () => {
		const Dedicated = { name: 'ContrastFelVisualization' };
		expect(pickContrastFelViewer({ ContrastFelVisualization: Dedicated }, Fallback)).toBe(Dedicated);
	});

	it('falls back to the FEL viewer on a hyphy-scope release without it', () => {
		expect(pickContrastFelViewer({ FelVisualization: Fallback }, Fallback)).toBe(Fallback);
	});

	it('resolves against the installed hyphy-scope namespace without throwing', () => {
		expect(pickContrastFelViewer(hyphyScope, Fallback)).toBeTruthy();
	});
});
