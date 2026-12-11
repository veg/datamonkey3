import { describe, it, expect, vi } from 'vitest';
import { fetchSharedResult, mapReply } from '../lib/services/sharedResultService.js';
import felResult from '../../e2e/fixtures/hyphy/bglobin.nex.FEL.json';

const JOB = 'fel-3b1f2c0e-9d4a-4c7b-8e21-5a6f7d8c9b0a';

// A stand-in for a socket.io client. `behaviour(ack)` decides what the "server" does.
function mockSocket(behaviour) {
	const handlers = {};
	const socket = {
		disconnect: vi.fn(),
		on: vi.fn((ev, fn) => {
			handlers[ev] = fn;
		}),
		timeout: vi.fn(() => ({
			emit: vi.fn((ev, payload, ack) => {
				socket.emitted = { ev, payload };
				behaviour({ ack, handlers });
			})
		}))
	};
	return socket;
}
const run = (behaviour, opts = {}) => {
	const socket = mockSocket(behaviour);
	const promise = fetchSharedResult(JOB, { socketFactory: () => socket, timeoutMs: 50, ...opts });
	return { socket, promise };
};

describe('fetchSharedResult', () => {
	it('asks result:get for the job id and returns a found result', async () => {
		const expires = '2027-12-07T00:00:00.000Z';
		const { socket, promise } = run(({ ack }) =>
			ack(null, { status: 'completed', method: 'fel', results: felResult, expiresAt: expires })
		);
		const r = await promise;
		expect(socket.emitted).toEqual({ ev: 'result:get', payload: { jobId: JOB } });
		expect(r.state).toBe('found');
		expect(r.method).toBe('fel');
		expect(r.result).toEqual(felResult);
		expect(r.origin).toBe('server');
		expect(r.expiresAt.toISOString()).toBe(expires);
		expect(socket.disconnect).toHaveBeenCalled();
	});

	it('passes the published origin through', async () => {
		const { promise } = run(({ ack }) =>
			ack(null, { status: 'completed', method: 'fel', results: felResult, origin: 'published' })
		);
		expect((await promise).origin).toBe('published');
	});

	it('maps not_found', async () => {
		const { promise } = run(({ ack }) => ack(null, { status: 'not_found', method: 'fel' }));
		expect((await promise).state).toBe('not_found');
	});

	it('maps invalid', async () => {
		const { promise } = run(({ ack }) => ack(null, { status: 'invalid' }));
		expect((await promise).state).toBe('invalid');
	});

	it.each(['queued', 'running'])('maps %s to in_progress', async (status) => {
		const { promise } = run(({ ack }) => ack(null, { status, method: 'fel' }));
		expect(await promise).toEqual({ state: 'in_progress', status });
	});

	it.each(['error', 'cancelled'])('maps %s to failed with its message', async (status) => {
		const { promise } = run(({ ack }) => ack(null, { status, error: 'HyPhy exited 1' }));
		expect(await promise).toEqual({ state: 'failed', status, error: 'HyPhy exited 1' });
	});

	it('reports unreachable, not not_found, when the ack times out', async () => {
		const { socket, promise } = run(({ ack }) => ack(new Error('operation has timed out')));
		const r = await promise;
		expect(r.state).toBe('unreachable');
		expect(socket.disconnect).toHaveBeenCalled();
	});

	it('reports unreachable when the connection fails', async () => {
		const { promise } = run(({ handlers }) => handlers.connect_error(new Error('xhr poll error')));
		const r = await promise;
		expect(r.state).toBe('unreachable');
		expect(r.reason).toContain('xhr poll error');
	});

	it('reports unreachable when the socket cannot be created', async () => {
		const r = await fetchSharedResult(JOB, {
			socketFactory: () => {
				throw new Error('boom');
			}
		});
		expect(r.state).toBe('unreachable');
	});

	it('settles once even if the ack arrives after a connect error', async () => {
		const { socket, promise } = run(({ ack, handlers }) => {
			handlers.connect_error(new Error('late'));
			ack(null, { status: 'not_found' });
		});
		expect((await promise).state).toBe('unreachable');
		expect(socket.disconnect).toHaveBeenCalledTimes(1);
	});

	describe('malformed replies are unreachable, never a crash or a false not_found', () => {
		it.each([
			['undefined', undefined],
			['null', null],
			['a string', 'ok'],
			['no status', {}],
			['unknown status', { status: 'weird' }],
			['completed without results', { status: 'completed', method: 'fel' }],
			['completed with array results', { status: 'completed', method: 'fel', results: [] }],
			['completed without method', { status: 'completed', results: { a: 1 } }]
		])('%s', async (_l, reply) => {
			const { promise } = run(({ ack }) => ack(null, reply));
			expect((await promise).state).toBe('unreachable');
		});
	});

	it('maps rate_limited to unreachable so the page offers a retry', () => {
		expect(mapReply({ status: 'rate_limited' }).state).toBe('unreachable');
	});

	it('ignores an unparseable expiry date', () => {
		const r = mapReply({
			status: 'completed',
			method: 'fel',
			results: { a: 1 },
			expiresAt: 'soon'
		});
		expect(r.state).toBe('found');
		expect(r.expiresAt).toBeNull();
	});
});
