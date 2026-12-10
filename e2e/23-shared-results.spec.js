/**
 * E2E tests for server-backed result permalinks (/results/<jobId>).
 *
 * No backend runs here. The page's one-off socket.io connection is answered by a hand-written
 * engine.io long-polling endpoint (stubBackend below) that replies to `result:get` with whatever
 * the test supplies. The "found" case serves a real HyPhy 2.5 FEL document
 * (e2e/fixtures/hyphy/bglobin.nex.FEL.json), not a hand-built shape.
 */
import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from './fixtures/coverage.js';
import { freshStart, seedCompletedAnalysis } from './fixtures/helpers.js';

const FEL_JSON = fs.readFileSync(
	path.join(import.meta.dirname, 'fixtures/hyphy/bglobin.nex.FEL.json'),
	'utf8'
);
const FEL = JSON.parse(FEL_JSON);
const JOB = 'fel-3b1f2c0e-9d4a-4c7b-8e21-5a6f7d8c9b0a';
const CORS = { 'access-control-allow-origin': '*' };

/**
 * Minimal socket.io v4 server over HTTP long-polling. `reply` is called with the result:get
 * payload and returns the ack argument; `requests` records every result:get it saw.
 */
async function stubBackend(page, reply) {
	const requests = [];
	// The app opens several sockets at once (connectivity indicator plus the result fetch), so each
	// engine.io session gets its own outgoing queue.
	const sessions = new Map();
	let nextSid = 0;
	const push = (s, p) => {
		s.queue.push(p);
		s.wake?.();
	};

	await page.route('**/socket.io/**', async (route) => {
		const req = route.request();
		const url = new URL(req.url());
		if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
		const headers = { ...CORS, 'content-type': 'text/plain; charset=UTF-8' };
		const sid = url.searchParams.get('sid');

		if (!sid) {
			const id = `stub-${nextSid++}`;
			sessions.set(id, { queue: [], wake: null });
			return route.fulfill({
				status: 200,
				headers,
				body:
					'0' +
					JSON.stringify({
						sid: id,
						upgrades: [],
						pingInterval: 25000,
						pingTimeout: 20000,
						maxPayload: 1000000
					})
			});
		}

		const session = sessions.get(sid);
		if (!session) return route.fulfill({ status: 400, headers, body: '' });

		if (req.method() === 'POST') {
			for (const packet of (req.postData() || '').split('\x1e')) {
				if (packet.startsWith('40')) push(session, `40{"sid":"sock-${sid}"}`);
				const m = /^42(\d*)(\[.*)$/s.exec(packet);
				if (m) {
					const [event, payload] = JSON.parse(m[2]);
					if (event === 'result:get') {
						requests.push(payload);
						push(session, `43${m[1]}${JSON.stringify([reply(payload)])}`);
					}
				}
			}
			return route.fulfill({ status: 200, headers, body: 'ok' });
		}

		// Long poll: hold until something is queued.
		while (session.queue.length === 0) await new Promise((r) => (session.wake = r));
		return route.fulfill({ status: 200, headers, body: session.queue.splice(0).join('\x1e') });
	});
	return { requests };
}

test.describe('Shared result page', () => {
	test('shows a server result in the viewer with the sharing notice, expiry and JSON download', async ({
		page
	}) => {
		const expiresAt = '2027-12-07T12:00:00.000Z';
		const { requests } = await stubBackend(page, () => ({
			status: 'completed',
			method: 'fel',
			results: FEL,
			expiresAt
		}));

		await page.goto(`/results/${JOB}`);

		await expect(page.locator('[data-testid="analysis-viewer"] .hyphy-scope-container')).toBeVisible({
			timeout: 30000
		});
		expect(requests).toEqual([{ jobId: JOB }]);
		await expect(page.getByTestId('shared-notice')).toContainText('visible to anyone with this link');
		await expect(page.getByTestId('shared-notice')).toContainText('2027');
		await expect(page.locator('meta[name="referrer"]')).toHaveAttribute('content', 'no-referrer');

		const [download] = await Promise.all([
			page.waitForEvent('download'),
			page.getByTestId('shared-download').click()
		]);
		const saved = JSON.parse(fs.readFileSync(await download.path(), 'utf8'));
		expect(saved.input).toEqual(FEL.input);
	});

	test('says so, with the retention period, when the server has no such result', async ({ page }) => {
		await stubBackend(page, () => ({ status: 'not_found', method: 'fel' }));
		await page.goto(`/results/${JOB}`);
		const box = page.getByTestId('shared-not-found');
		await expect(box).toBeVisible({ timeout: 30000 });
		await expect(box).toContainText('not found, expired or unpublished');
		await expect(box).toContainText('365 days');
	});

	test('reports an unreachable server separately from not found, and retries', async ({ page }) => {
		let up = false;
		await page.route('**/socket.io/**', (route) => route.abort('connectionrefused'));
		await page.goto(`/results/${JOB}`);
		await expect(page.getByTestId('shared-unreachable')).toBeVisible({ timeout: 30000 });
		await expect(page.getByTestId('shared-not-found')).toHaveCount(0);

		// Bring the "server" up and retry.
		await page.unroute('**/socket.io/**');
		await stubBackend(page, () => ({ status: 'completed', method: 'fel', results: FEL }));
		up = true;
		await page.getByRole('button', { name: 'Retry' }).click();
		await expect(page.locator('[data-testid="analysis-viewer"] .hyphy-scope-container')).toBeVisible({
			timeout: 30000
		});
		expect(up).toBe(true);
	});

	test('shows a queued or running job with a reload button', async ({ page }) => {
		await stubBackend(page, () => ({ status: 'running', method: 'fel' }));
		await page.goto(`/results/${JOB}`);
		const box = page.getByTestId('shared-in-progress');
		await expect(box).toBeVisible({ timeout: 30000 });
		await expect(box).toContainText('running');
		await expect(box.getByRole('button', { name: 'Reload' })).toBeVisible();
	});

	test('shows the error of a failed job', async ({ page }) => {
		await stubBackend(page, () => ({ status: 'error', method: 'fel', error: 'HyPhy exited with 1' }));
		await page.goto(`/results/${JOB}`);
		await expect(page.getByTestId('shared-failed')).toContainText('HyPhy exited with 1', {
			timeout: 30000
		});
	});

	test('offers the JSON when this version has no viewer for the method', async ({ page }) => {
		const future = 'futuremethod-3b1f2c0e-9d4a-4c7b-8e21-5a6f7d8c9b0a';
		await stubBackend(page, () => ({ status: 'completed', method: 'futuremethod', results: { a: 1 } }));
		await page.goto(`/results/${future}`);
		await expect(page.getByTestId('shared-unknown-method')).toBeVisible({ timeout: 30000 });
		await expect(page.getByTestId('shared-download')).toBeVisible();
	});

	test('rejects a malformed link without asking the server', async ({ page }) => {
		const { requests } = await stubBackend(page, () => ({ status: 'not_found' }));
		await page.goto('/results/fel-1700000000000-abc123def');
		await expect(page.getByTestId('shared-invalid')).toBeVisible({ timeout: 30000 });
		expect(requests).toEqual([]);
	});

	test('uses this browser\'s own copy of the job and says so', async ({ page }) => {
		await freshStart(page);
		await seedCompletedAnalysis(page, {
			resultJson: FEL_JSON,
			method: 'FEL',
			metadata: { executionMode: 'backend', jobId: JOB }
		});
		// Asking the server for the result would be a failure: the local copy must win.
		const { requests } = await stubBackend(page, () => ({ status: 'not_found' }));
		await page.goto(`/results/${JOB}`);
		await expect(page.getByTestId('shared-source-local')).toBeVisible({ timeout: 30000 });
		await expect(page.locator('[data-testid="analysis-viewer"] .hyphy-scope-container')).toBeVisible();
		expect(requests).toEqual([]);
	});

	test('/analysis/<job id> that is not stored locally redirects to /results/<job id>', async ({
		page
	}) => {
		await stubBackend(page, () => ({ status: 'not_found', method: 'fel' }));
		await page.goto(`/analysis/${JOB}`);
		await expect(page).toHaveURL(new RegExp(`/results/${JOB}$`), { timeout: 30000 });
		await expect(page.getByTestId('shared-not-found')).toBeVisible({ timeout: 30000 });
	});
});

test.describe('Share link button', () => {
	async function openSeeded(page, metadata) {
		await freshStart(page);
		await seedCompletedAnalysis(page, { resultJson: FEL_JSON, method: 'FEL', metadata });
		await page.reload();
		await page.waitForSelector('.sample-card', { timeout: 60000 });
		await page.locator('button:has-text("Results")').first().click();
		await page.locator('[data-testid="analysis-card"]').first().click();
		await expect(page.locator('[data-testid="analysis-viewer"]')).toBeVisible({ timeout: 10000 });
	}

	test('copies the /results link for a completed server run and states the sharing terms', async ({
		page,
		context
	}) => {
		await context.grantPermissions(['clipboard-read', 'clipboard-write']);
		await openSeeded(page, { executionMode: 'backend', jobId: JOB });
		const button = page.getByTestId('copy-share-link');
		await expect(button).toBeEnabled();
		await button.click();
		const dialog = page.getByTestId('share-dialog');
		await expect(dialog).toContainText('Anyone with this link can view these results');
		await expect(dialog).toContainText('keep the result until about');
		const copied = await page.evaluate(() => navigator.clipboard.readText());
		expect(copied).toMatch(new RegExp(`/results/${JOB}$`));
	});

	test('is disabled for local runs, with the reason', async ({ page }) => {
		// A build with publishing enabled offers "Publish" here instead (see 24-publish-result).
		test.skip(!!process.env.E2E_PUBLISH_BACKEND, 'publishing is enabled in this build');
		await openSeeded(page, { executionMode: 'wasm' });
		await expect(page.getByTestId('copy-share-link')).toBeDisabled();
		await expect(page.getByTestId('share-disabled-reason')).toHaveText(
			'Run on the server for a shareable link, or download the JSON.'
		);
	});
});
