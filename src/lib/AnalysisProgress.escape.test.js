import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/svelte';
import { readable } from 'svelte/store';

// The progress card prints the backend job log. HyPhy echoes sequence names and the input file
// name into that log, so a name that is an HTML payload must be shown as text.
const { PAYLOAD } = vi.hoisted(() => ({ PAYLOAD: '<img src=x onerror=window.xss>' }));

vi.mock('../stores/analyses', () => {
	const progress = {
		id: 'job-1',
		status: 'running',
		progress: 20,
		message: `Reading ${PAYLOAD}`,
		logs: [{ message: `Sequence ${PAYLOAD} loaded`, status: 'running', timestamp: Date.now() }],
		metadata: { method: 'FEL', filename: 'x.fa', startTime: new Date().toISOString() }
	};
	return {
		activeAnalysisProgress: readable(progress),
		analysisStore: readable({ analyses: [], activeAnalyses: [progress] })
	};
});

import AnalysisProgress from './AnalysisProgress.svelte';

afterEach(cleanup);

describe('AnalysisProgress log rendering', () => {
	it('does not create elements from HTML echoed in the job log', () => {
		const { container } = render(AnalysisProgress, { props: {} });
		expect(container.querySelectorAll('img').length).toBe(0);
		expect(container.querySelectorAll('[onerror]').length).toBe(0);
		expect(container.textContent).toContain(PAYLOAD);
	});
});
