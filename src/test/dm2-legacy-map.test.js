import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
	parseRoutes,
	samplePath,
	firstSegment,
	routeSegments,
	mapEntries,
	mapSendsToLegacy,
	renderMap,
	renderRouteList
} from '../../scripts/dm2-legacy-routes.mjs';
import {
	DM2_SEGMENTS,
	DM2_DROPPED_SEGMENTS,
	DM3_LANDING_METHODS
} from '../lib/config/legacyRoutes.js';

const committedList = readFileSync(join(process.cwd(), 'deploy/nginx/dm2-routes.txt'), 'utf8');
const committedMap = readFileSync(join(process.cwd(), 'deploy/nginx/dm2-legacy-paths.map'), 'utf8');
const committedRoutes = committedList
	.trim()
	.split('\n')
	.map((l) => {
		const [verb, path] = l.split(' ');
		return { verb, path };
	});

const DM2_ROUTES_JS =
	process.env.DM2_ROUTES_JS ||
	join(homedir(), 'projects/programming/datamonkey-js/config/routes.js');

describe('parseRoutes', () => {
	it('reads active routes, including wrapped calls, and skips commented-out ones', () => {
		const src = [
			'  app.get("/fel", fel.form);',
			"  app.post('/fel/:id/select-foreground', fel.invoke);",
			'  //app.get("/prime", prime.form);',
			'  app.get(',
			'    "/contrast_fel/:id/results",',
			'    handler',
			'  );'
		].join('\n');
		expect(parseRoutes(src)).toEqual([
			{ verb: 'GET', path: '/fel' },
			{ verb: 'POST', path: '/fel/:id/select-foreground' },
			{ verb: 'GET', path: '/contrast_fel/:id/results' }
		]);
	});
});

describe('generated nginx map', () => {
	const entries = mapEntries();

	it('covers every committed DM2 route, or the route is listed as dropped', () => {
		const uncovered = committedRoutes.filter((r) => {
			const seg = firstSegment(r.path);
			if (!seg) return false; // "/" belongs to the default app
			if (DM2_DROPPED_SEGMENTS.includes(seg)) return false;
			// A bare landing path of a method DM3 serves is deliberately left to DM3.
			if (r.path === `/${seg}` && seg in DM3_LANDING_METHODS) return false;
			return !mapSendsToLegacy(samplePath(r.path), entries);
		});
		expect(uncovered).toEqual([]);
	});

	it('routes job permalinks and their sub-routes to DM2 for every method', () => {
		const id = '5f3c1a9e8b7d6c5a4b3e2d1f';
		for (const seg of [
			...Object.keys(DM3_LANDING_METHODS).filter((s) => s !== 'prime'),
			'difFubar'
		]) {
			for (const tail of ['', '/results', '/info', '/log.txt', '/original_file/a.fasta']) {
				expect(mapSendsToLegacy(`/${seg}/${id}${tail}`, entries), `/${seg}/${id}${tail}`).toBe(
					true
				);
			}
		}
		expect(mapSendsToLegacy('/hivtrace', entries)).toBe(true);
		expect(mapSendsToLegacy('/FEL/' + id, entries)).toBe(true);
	});

	it('leaves DM3 paths and the bare landing paths of shared methods to DM3', () => {
		for (const p of [
			'/',
			'/fel',
			'/meme',
			'/results/abc',
			'/analysis/abc',
			'/demo/fel',
			'/_app/x.js'
		]) {
			expect(mapSendsToLegacy(p, entries), p).toBe(false);
		}
	});

	it('does not match a longer segment that merely starts with a legacy name', () => {
		expect(mapSendsToLegacy('/helpful', entries)).toBe(false);
		expect(mapSendsToLegacy('/analysis', entries)).toBe(false);
	});

	it('is the committed deploy/nginx/dm2-legacy-paths.map, marked as a draft', () => {
		expect(renderMap()).toBe(committedMap);
		expect(committedMap).toMatch(/DRAFT FOR REVIEW/);
	});

	it('lists in DM2_SEGMENTS exactly the first segments of the committed routes', () => {
		expect(routeSegments(committedRoutes)).toEqual([...DM2_SEGMENTS].sort());
	});

	it.runIf(existsSync(DM2_ROUTES_JS))(
		'is up to date with the live datamonkey-js config/routes.js',
		() => {
			const routes = parseRoutes(readFileSync(DM2_ROUTES_JS, 'utf8'));
			expect(renderRouteList(routes)).toBe(committedList);
			expect(routeSegments(routes)).toEqual([...DM2_SEGMENTS].sort());
		}
	);
});
