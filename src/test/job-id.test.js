import { describe, it, expect, vi } from 'vitest';
import {
	newJobId,
	isPermalinkJobId,
	methodFromJobId,
	methodFromJobIdShape,
	KNOWN_METHODS
} from '../lib/utils/jobId.js';

const UUID = '3b1f2c0e-9d4a-4c7b-8e21-5a6f7d8c9b0a';

describe('backend job ids', () => {
	it('newJobId is <method>-<uuid v4> and never repeats', () => {
		const a = newJobId('fel');
		const b = newJobId('fel');
		expect(a).toMatch(/^fel-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
		expect(a).not.toBe(b);
		expect(isPermalinkJobId(a)).toBe(true);
	});

	it('does not use Math.random', () => {
		const spy = vi.spyOn(Math, 'random');
		newJobId('meme');
		expect(spy).not.toHaveBeenCalled();
		spy.mockRestore();
	});

	it('lowercases the method so the id always matches the backend pattern', () => {
		expect(newJobId('FEL').startsWith('fel-')).toBe(true);
	});

	it('every known method round-trips', () => {
		for (const m of KNOWN_METHODS) {
			expect(methodFromJobId(`${m}-${UUID}`)).toBe(m);
		}
	});

	it('handles hyphenated methods', () => {
		expect(methodFromJobId(`contrast-fel-${UUID}`)).toBe('contrast-fel');
		expect(methodFromJobId(`multi-hit-${UUID}`)).toBe('multi-hit');
		expect(methodFromJobId(`b-still-${UUID}`)).toBe('b-still');
	});

	it.each([
		['legacy timestamp id', 'fel-1700000000000-abc123def'],
		['uppercase uuid', `fel-${UUID.toUpperCase()}`],
		['uppercase method', `FEL-${UUID}`],
		['not a v4 uuid', 'fel-3b1f2c0e-9d4a-1c7b-8e21-5a6f7d8c9b0a'],
		['no method', UUID],
		['path traversal', `../../fel-${UUID}`],
		['trailing path', `fel-${UUID}/x`],
		['unknown method', `nosuch-${UUID}`],
		['empty', ''],
		['null', null],
		['object', { a: 1 }]
	])('rejects %s', (_label, id) => {
		expect(isPermalinkJobId(id)).toBe(false);
	});

	it('shape check accepts a method this version does not know, the strict check does not', () => {
		const id = `futuremethod-${UUID}`;
		expect(methodFromJobIdShape(id)).toBe('futuremethod');
		expect(methodFromJobId(id)).toBeNull();
	});
});
