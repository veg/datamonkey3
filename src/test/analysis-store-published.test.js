import { describe, it, expect, beforeEach, vi } from 'vitest';
import { analysisStore } from '../stores/analyses.js';
import { analysisStorage } from '../lib/utils/indexedDBStorage.js';

vi.mock('../lib/utils/indexedDBStorage.js', () => {
	const analyses = new Map();
	return {
		analysisStorage: {
			analyses,
			getAllAnalyses: vi.fn().mockImplementation(() => Promise.resolve([...analyses.values()])),
			saveAnalysis: vi.fn().mockImplementation((a) => {
				analyses.set(a.id, a);
				return Promise.resolve(true);
			}),
			getAnalysis: vi.fn().mockImplementation((id) => Promise.resolve(analyses.get(id) ?? null))
		}
	};
});
vi.mock('$app/environment', () => ({ browser: true }));

const PUB = 'fel-7f1c2a40-5b3d-4e8f-9a6b-0c1d2e3f4a5b';
const published = { id: PUB, expiresAt: '2027-12-09T00:00:00.000Z', deleteToken: 'tok' };

describe('analysis store: published results', () => {
	beforeEach(() => {
		analysisStorage.analyses.clear();
		analysisStorage.analyses.set('a1', {
			id: 'a1',
			status: 'completed',
			metadata: { executionMode: 'wasm', keep: 1 }
		});
	});

	it('setPublished keeps the other metadata and findByJobId then matches the published id', async () => {
		await analysisStore.setPublished('a1', published);
		const saved = analysisStorage.analyses.get('a1');
		expect(saved.metadata).toEqual({ executionMode: 'wasm', keep: 1, published });
		expect((await analysisStore.findByJobId(PUB)).id).toBe('a1');
	});

	it('clearPublished removes only the publication', async () => {
		await analysisStore.setPublished('a1', published);
		await analysisStore.clearPublished('a1');
		expect(analysisStorage.analyses.get('a1').metadata).toEqual({ executionMode: 'wasm', keep: 1 });
		expect(await analysisStore.findByJobId(PUB)).toBeNull();
	});

	it('does nothing for an unknown analysis', async () => {
		expect(await analysisStore.setPublished('nope', published)).toBeNull();
		expect(await analysisStore.clearPublished('nope')).toBeNull();
	});
});
