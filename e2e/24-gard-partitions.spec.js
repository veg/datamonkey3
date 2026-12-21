/**
 * Multi-partition input and the GARD hand-off.
 *
 * Files: cd2-gard-screened.nex is HyPhy's CD2 alignment cut at the breakpoints of a real GARD run
 * (three partitions, three trees); cd2.fna is the alignment that run used (HyPhy's CD2 test data), cd2.GARD.json
 * its result. The FEL run is made in the browser engine, so no backend is needed.
 */

import path from 'path';
import fs from 'fs';
import { test, expect } from './fixtures/coverage.js';
import {
	freshStart,
	uploadFile,
	goToAnalyzeTab,
	selectMethod,
	clickRunAnalysis,
	waitForAnalysisCompletion
} from './fixtures/helpers.js';

test.setTimeout(240000);

const SCREENED = path.resolve('src/test-data/cd2-gard-screened.nex');
const CD2 = path.resolve('src/test/fixtures/gard/cd2.fna');
const GARD_JSON = fs.readFileSync(path.resolve('src/test/fixtures/gard/cd2.GARD.json'), 'utf8');

/** Newest finished analysis of a method ({ result, arguments }), straight from IndexedDB. */
async function storedRun(page, method) {
	return page.evaluate(
		(m) =>
			new Promise((resolve, reject) => {
				const open = indexedDB.open('datamonkey-db');
				open.onerror = () => reject(open.error);
				open.onsuccess = () => {
					const all = open.result.transaction('analyses').objectStore('analyses').getAll();
					all.onsuccess = () => {
						const rows = all.result
							.filter((a) => String(a.method).toLowerCase() === m && a.result)
							.sort((a, b) => b.createdAt - a.createdAt);
						resolve(
							rows.length ? { result: rows[0].result, arguments: rows[0].arguments ?? null } : null
						);
					};
				};
			}),
		method
	);
}

async function runFelInBrowser(page) {
	await goToAnalyzeTab(page);
	await selectMethod(page, 'FEL');
	expect(await clickRunAnalysis(page)).toBe(true);
	expect(await waitForAnalysisCompletion(page, 200000)).toBe(true);
	// The status indicator counts every completed analysis, including a seeded GARD run, so wait for
	// the FEL result itself.
	await expect.poll(() => storedRun(page, 'fel'), { timeout: 200000 }).toBeTruthy();
	const run = await storedRun(page, 'fel');
	const result = typeof run.result === 'string' ? JSON.parse(run.result) : run.result;
	const argv = run.arguments?.argv ?? [];
	// The recorded command line is what the tree assertions below read.
	expect(argv).toContain('--alignment');
	return { result, argv };
}

test.describe('multi-partition NEXUS', () => {
	test.beforeEach(async ({ page }) => {
		await freshStart(page);
	});

	test('the Data tab shows the partition count, and the tree step says the file trees are used', async ({
		page
	}) => {
		await uploadFile(page, SCREENED);
		const summary = page.getByTestId('partition-summary');
		await expect(summary).toBeVisible({ timeout: 60000 });
		await expect(summary).toContainText('3 data partitions');
		await expect(summary).toContainText('1-27, 28-66, 67-561');
		await expect(summary).toContainText('own tree');

		await goToAnalyzeTab(page);
		const option = page.getByTestId('tree-source-partitioned');
		await expect(option).toBeVisible();
		await expect(option).toBeChecked();
		await expect(page.getByTestId('partition-tree-option')).toContainText('3 partitions');
	});

	test('FEL in the browser analyses every partition with its own tree', async ({ page }) => {
		await uploadFile(page, SCREENED);
		await expect(page.getByTestId('partition-summary')).toBeVisible({ timeout: 60000 });

		const { result, argv } = await runFelInBrowser(page);

		// No tree argument: HyPhy took one tree per partition from the file's TREES block.
		expect(argv).not.toContain('--tree');
		// Native HyPhy on the same file (hyphy 2.5.104 batch files): 3 partitions with 9, 13 and 165
		// codons. Before this change the run used the concatenated FASTA and the first partition's tree,
		// which gives a single entry here.
		expect(Object.keys(result['data partitions'])).toEqual(['0', '1', '2']);
		expect(result.input['partition count']).toBe(3);
		expect(Object.keys(result.input.trees)).toEqual(['0', '1', '2']);
		const sizes = Object.values(result.MLE.content).map((rows) => rows.length);
		expect(sizes).toEqual([9, 13, 165]);
		// The three trees HyPhy used are the file's three different trees.
		expect(new Set(Object.values(result.input.trees)).size).toBe(3);
	});

	test('a single-tree choice still analyses all partitions, with that tree for each', async ({
		page
	}) => {
		await uploadFile(page, SCREENED);
		await expect(page.getByTestId('partition-summary')).toBeVisible({ timeout: 60000 });
		await goToAnalyzeTab(page);
		await page.getByText('Use neighbor-joining tree').click();
		await expect(page.getByTestId('tree-source-partitioned')).not.toBeChecked();

		const { result, argv } = await runFelInBrowser(page);
		expect(Object.keys(result['data partitions'])).toHaveLength(3);
		expect(argv).toContain('--tree');
	});

	test('a method that takes one partition says so and runs on the joined alignment', async ({
		page
	}) => {
		await uploadFile(page, SCREENED);
		await expect(page.getByTestId('partition-summary')).toBeVisible({ timeout: 60000 });
		await goToAnalyzeTab(page);
		await selectMethod(page, 'aBSREL');
		expect(await clickRunAnalysis(page)).toBe(true);
		await expect(page.getByText(/analyses one partition at a time/)).toBeVisible({
			timeout: 20000
		});
	});
});

test.describe('GARD to partitioned selection', () => {
	test.beforeEach(async ({ page }) => {
		await freshStart(page);
		// The alignment GARD ran on, stored and read like any upload.
		await uploadFile(page, CD2);
		await expect(page.getByTestId('sequence-info')).toBeVisible({ timeout: 60000 });
		// A finished GARD run on it (the real result of running GARD.bf on this alignment, HyPhy 2.5.101).
		await page.evaluate(
			async ({ result }) => {
				const db = await new Promise((resolve, reject) => {
					const req = indexedDB.open('datamonkey-db');
					req.onsuccess = () => resolve(req.result);
					req.onerror = () => reject(req.error);
				});
				const files = await new Promise((resolve) => {
					const r = db.transaction('files').objectStore('files').getAll();
					r.onsuccess = () => resolve(r.result);
				});
				const fileId = files.find((f) => f.filename === 'cd2.fna').id;
				const now = Date.now();
				const tx = db.transaction('analyses', 'readwrite');
				tx.objectStore('analyses').put({
					id: `gard-${now}`,
					fileId,
					method: 'GARD',
					status: 'completed',
					result,
					createdAt: now - 60000,
					completedAt: now,
					options: {}
				});
				await new Promise((resolve) => (tx.oncomplete = resolve));
				db.close();
			},
			{ result: GARD_JSON }
		);
		await page.reload();
		await page.waitForSelector('.sample-card', { timeout: 60000 });
	});

	test('"Run selection on GARD partitions" registers the screened file and opens method choice', async ({
		page
	}) => {
		await page.locator('button:has-text("Results")').first().click();
		const card = page.locator('[data-testid="analysis-card"]').filter({ hasText: /GARD/i }).first();
		await expect(card).toBeVisible({ timeout: 10000 });
		await card.click();

		const handoff = page.getByTestId('gard-handoff');
		await expect(handoff).toBeVisible({ timeout: 15000 });
		await expect(handoff).toContainText('2 breakpoints give 3 partitions');
		await page.getByTestId('gard-handoff-button').click();

		// Method choice, with the new file current and its partitions read.
		await expect(page.getByTestId('method-dropdown')).toBeVisible({ timeout: 60000 });
		await expect(page.getByText('cd2.gard.screened.nex').first()).toBeVisible();
		const option = page.getByTestId('tree-source-partitioned');
		await expect(option).toBeChecked();

		const { result, argv } = await runFelInBrowser(page);
		expect(argv).not.toContain('--tree');
		expect(Object.keys(result['data partitions'])).toHaveLength(3);
		expect(result.input['partition count']).toBe(3);
	});

	test('offers nothing for a GARD run that found no breakpoint', async ({ page }) => {
		const none = JSON.parse(GARD_JSON);
		none.breakpointData = { 0: none.breakpointData['0'] };
		none.improvements = {};
		await page.evaluate(async (json) => {
			const db = await new Promise((resolve) => {
				const req = indexedDB.open('datamonkey-db');
				req.onsuccess = () => resolve(req.result);
			});
			const all = await new Promise((resolve) => {
				const r = db.transaction('analyses').objectStore('analyses').getAll();
				r.onsuccess = () => resolve(r.result);
			});
			const gard = all.find((a) => a.method === 'GARD');
			const tx = db.transaction('analyses', 'readwrite');
			tx.objectStore('analyses').put({ ...gard, result: json });
			await new Promise((resolve) => (tx.oncomplete = resolve));
			db.close();
		}, JSON.stringify(none));
		await page.reload();
		await page.waitForSelector('.sample-card', { timeout: 60000 });
		await page.locator('button:has-text("Results")').first().click();
		await page
			.locator('[data-testid="analysis-card"]')
			.filter({ hasText: /GARD/i })
			.first()
			.click();
		await expect(page.getByTestId('analysis-viewer')).toBeVisible({ timeout: 15000 });
		await expect(page.getByTestId('gard-handoff')).toHaveCount(0);
	});
});
