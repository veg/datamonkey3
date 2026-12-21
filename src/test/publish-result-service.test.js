import { describe, it, expect, vi } from 'vitest';
import {
	publishResult,
	unpublishResult,
	mapPublishReply,
	byteLength
} from '../lib/services/publishResultService.js';
import felResult from '../../e2e/fixtures/hyphy/bglobin.nex.FEL.json';

const ID = 'fel-3b1f2c0e-9d4a-4c7b-8e21-5a6f7d8c9b0a';
const TOKEN = 'a'.repeat(64);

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
const publish = (behaviour, input = { method: 'fel', result: felResult }, opts = {}) => {
	const socket = mockSocket(behaviour);
	const promise = publishResult(input, { socketFactory: () => socket, timeoutMs: 50, ...opts });
	return { socket, promise };
};

describe('publishResult', () => {
	it('sends the method and the result JSON text, and returns the id and delete token', async () => {
		const expires = '2027-12-09T00:00:00.000Z';
		const { socket, promise } = publish(({ ack }) =>
			ack(null, { status: 'published', id: ID, expiresAt: expires, deleteToken: TOKEN })
		);
		const r = await promise;
		expect(socket.emitted.ev).toBe('result:publish');
		expect(Object.keys(socket.emitted.payload).sort()).toEqual(['method', 'result']);
		expect(socket.emitted.payload.method).toBe('fel');
		expect(JSON.parse(socket.emitted.payload.result)).toEqual(felResult);
		expect(r.state).toBe('published');
		expect(r.id).toBe(ID);
		expect(r.deleteToken).toBe(TOKEN);
		expect(r.expiresAt.toISOString()).toBe(expires);
		expect(socket.disconnect).toHaveBeenCalled();
	});

	it('accepts the result as JSON text', async () => {
		const text = JSON.stringify(felResult);
		const { socket, promise } = publish(({ ack }) => ack(null, { status: 'disabled' }), {
			method: 'fel',
			result: text
		});
		await promise;
		expect(socket.emitted.payload.result).toBe(text);
	});

	it('refuses an oversize result without connecting', async () => {
		const factory = vi.fn();
		const r = await publishResult(
			{ method: 'fel', result: felResult },
			{ socketFactory: factory, maxBytes: 100 }
		);
		expect(r).toEqual({ state: 'too_large', limitBytes: 100 });
		expect(factory).not.toHaveBeenCalled();
	});

	it('measures bytes, not characters', () => {
		expect(byteLength('é')).toBe(2);
	});

	it.each([
		['disabled', {}],
		['invalid_method', {}],
		['invalid_json', {}],
		['quota_exceeded', {}],
		['error', {}]
	])('maps %s', async (status) => {
		const { promise } = publish(({ ack }) => ack(null, { status }));
		expect(await promise).toEqual({ state: status });
	});

	it('maps too_large, not_a_result and rate_limited with their details', async () => {
		expect(mapPublishReply({ status: 'too_large', limitBytes: 5 })).toEqual({
			state: 'too_large',
			limitBytes: 5
		});
		expect(mapPublishReply({ status: 'not_a_result', reason: 'missing input' })).toEqual({
			state: 'not_a_result',
			reason: 'missing input'
		});
		expect(mapPublishReply({ status: 'rate_limited', retryAfterSeconds: 90 })).toEqual({
			state: 'rate_limited',
			retryAfterSeconds: 90
		});
	});

	it('reports unreachable on connect error, timeout, and unreadable replies', async () => {
		const a = await publish(({ handlers }) => handlers.connect_error(new Error('refused'))).promise;
		expect(a).toEqual({ state: 'unreachable', reason: 'refused' });
		const b = await publish(({ ack }) => ack(new Error('timeout'))).promise;
		expect(b.state).toBe('unreachable');
		for (const bad of [null, 'x', {}, { status: 'nonsense' }, { status: 'published', id: ID }]) {
			expect(mapPublishReply(bad).state).toBe('unreachable');
		}
	});

	it('reports unreachable when the socket cannot be created', async () => {
		const r = await publishResult(
			{ method: 'fel', result: felResult },
			{
				socketFactory: () => {
					throw new Error('no socket');
				}
			}
		);
		expect(r).toEqual({ state: 'unreachable', reason: 'no socket' });
	});

	it('rejects a result that is not JSON-serialisable', async () => {
		const circular = {};
		circular.self = circular;
		const r = await publishResult({ method: 'fel', result: circular }, { socketFactory: vi.fn() });
		expect(r.state).toBe('invalid_json');
	});
});

describe('unpublishResult', () => {
	const run = (reply) => {
		const socket = mockSocket(({ ack }) => ack(null, reply));
		const promise = unpublishResult(
			{ id: ID, deleteToken: TOKEN },
			{ socketFactory: () => socket, timeoutMs: 50 }
		);
		return { socket, promise };
	};

	it('sends the id and token', async () => {
		const { socket, promise } = run({ status: 'deleted' });
		expect(await promise).toEqual({ state: 'deleted' });
		expect(socket.emitted).toEqual({
			ev: 'result:unpublish',
			payload: { id: ID, deleteToken: TOKEN }
		});
	});

	it.each(['not_found', 'forbidden', 'disabled', 'error'])('maps %s', async (status) => {
		expect(await run({ status }).promise).toEqual({ state: status });
	});

	it('does not accept a published reply', async () => {
		const r = await run({
			status: 'published',
			id: ID,
			deleteToken: TOKEN,
			expiresAt: '2027-12-09T00:00:00.000Z'
		}).promise;
		expect(r.state).toBe('unreachable');
	});
});
