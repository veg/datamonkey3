import { describe, it, expect, vi } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
	detectResultMethod,
	classifyResultText,
	isJsonFile,
	parseResultsUrl,
	fetchResultText
} from '../lib/utils/resultImport.js';

const DIR = join(process.cwd(), 'src/test-data/results');
const load = (name) => readFileSync(join(DIR, name), 'utf8');

// Real HyPhy output, one per method (see src/test-data/results).
const EXPECTED = {
	'CD2.FEL.json': 'fel',
	'CD2.MEME.json': 'meme',
	'Flu.GARD.json': 'gard',
	'GARD_old.json': 'gard',
	'CD2.ABSREL.json': 'absrel',
	'simulated.BUSTED.json': 'busted',
	'CD2.RELAX.json': 'relax',
	'simulated.SLAC.json': 'slac',
	'simulated.FUBAR.json': 'fubar',
	'P01.CONTRAST-FEL.json': 'contrast-fel',
	'test.NRM.json': 'nrm',
	'yokoyama.MULTIHIT.json': 'multi-hit'
};

describe('detectResultMethod on real HyPhy results', () => {
	for (const [file, method] of Object.entries(EXPECTED)) {
		it(`${file} is ${method}`, () => {
			expect(detectResultMethod(JSON.parse(load(file)))).toBe(method);
		});
	}

	it('covers every fixture except the Slatkin one', () => {
		const files = readdirSync(DIR).filter((f) => f !== 'slatkin.json');
		expect(files.sort()).toEqual(Object.keys(EXPECTED).sort());
	});

	it('falls back to the method DM3 stamps into its own exports', () => {
		const doc = JSON.parse(load('CD2.FEL.json'));
		doc.analysis.info = '';
		doc.exportMetadata = { method: 'FEL' };
		expect(detectResultMethod(doc)).toBe('fel');
	});

	it('rejects non-results', () => {
		expect(detectResultMethod(null)).toBeNull();
		expect(detectResultMethod([])).toBeNull();
		expect(detectResultMethod({})).toBeNull();
		expect(detectResultMethod({ analysis: { info: 'Something else entirely' } })).toBeNull();
	});
});

describe('classifyResultText', () => {
	it('returns the document and method for a result', () => {
		const c = classifyResultText(load('CD2.MEME.json'));
		expect(c.kind).toBe('result');
		expect(c.method).toBe('meme');
		expect(c.doc.MLE).toBeTruthy();
	});

	it('tells a non-JSON text from an unrecognised JSON', () => {
		expect(classifyResultText('>seq1\nACGT\n').kind).toBe('not-json');
		expect(classifyResultText('{"hello": 1}').kind).toBe('unrecognised');
		expect(classifyResultText('[1,2]').kind).toBe('unrecognised');
	});

	it('explains Slatkin results rather than calling them garbage', () => {
		const c = classifyResultText(load('slatkin.json'));
		expect(c.kind).toBe('unrecognised');
		expect(c.reason).toMatch(/Slatkin/);
	});

	it('survives the trailing garbage some backend results carry', () => {
		const c = classifyResultText(load('CD2.FEL.json') + '{"partial":');
		expect(c.kind).toBe('result');
	});
});

describe('isJsonFile', () => {
	it('goes by name or declared type', () => {
		expect(isJsonFile({ name: 'a.FEL.JSON', type: '' })).toBe(true);
		expect(isJsonFile({ name: 'a', type: 'application/json' })).toBe(true);
		expect(isJsonFile({ name: 'a.fna', type: '' })).toBe(false);
		expect(isJsonFile(null)).toBe(false);
	});
});

describe('parseResultsUrl', () => {
	it('accepts http and https only', () => {
		expect(parseResultsUrl('https://example.org/r.json').host).toBe('example.org');
		expect(parseResultsUrl('http://example.org/r.json').protocol).toBe('http:');
		for (const bad of [
			'javascript:alert(1)',
			'data:text/plain,hi',
			'file:///etc/passwd',
			'ftp://x/y',
			'nope',
			''
		]) {
			expect(() => parseResultsUrl(bad)).toThrow();
		}
	});
});

function streamOf(text, chunk = 1000) {
	const bytes = new TextEncoder().encode(text);
	let i = 0;
	return new ReadableStream({
		pull(controller) {
			if (i >= bytes.length) return controller.close();
			controller.enqueue(bytes.slice(i, i + chunk));
			i += chunk;
		}
	});
}

describe('fetchResultText', () => {
	it('streams the body of an ok response', async () => {
		const text = load('Flu.GARD.json');
		const fetchImpl = vi.fn().mockResolvedValue(new Response(streamOf(text), { status: 200 }));
		expect(await fetchResultText('https://example.org/g.json', { fetchImpl })).toBe(text);
		expect(fetchImpl.mock.calls[0][1]).toMatchObject({ credentials: 'omit' });
	});

	it('refuses non-http schemes without fetching', async () => {
		const fetchImpl = vi.fn();
		await expect(fetchResultText('file:///etc/passwd', { fetchImpl })).rejects.toThrow(/http/);
		expect(fetchImpl).not.toHaveBeenCalled();
	});

	it('reports a network or CORS failure', async () => {
		const fetchImpl = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
		await expect(fetchResultText('https://example.org/r.json', { fetchImpl })).rejects.toThrow(
			/CORS/
		);
	});

	it('reports an HTTP error status', async () => {
		const fetchImpl = vi
			.fn()
			.mockResolvedValue(new Response('no', { status: 404, statusText: 'Not Found' }));
		await expect(fetchResultText('https://example.org/r.json', { fetchImpl })).rejects.toThrow(
			/404/
		);
	});

	it('rejects on a declared length over the cap', async () => {
		const res = new Response('x', { status: 200, headers: { 'content-length': '5000' } });
		await expect(
			fetchResultText('https://example.org/r.json', { fetchImpl: async () => res, maxBytes: 1000 })
		).rejects.toThrow(/larger than/);
	});

	it('stops reading a stream that exceeds the cap with no declared length', async () => {
		const res = new Response(streamOf('x'.repeat(5000), 500), { status: 200 });
		await expect(
			fetchResultText('https://example.org/r.json', { fetchImpl: async () => res, maxBytes: 1000 })
		).rejects.toThrow(/larger than/);
	});
});

describe('share link for an imported result', () => {
	it('is disabled with an explanation', async () => {
		const { shareLinkState } = await import('../lib/utils/shareLink.js');
		const s = shareLinkState({ status: 'completed', metadata: { executionMode: 'imported' } });
		expect(s.enabled).toBe(false);
		expect(s.message).toMatch(/opened from a file/);
	});
});
