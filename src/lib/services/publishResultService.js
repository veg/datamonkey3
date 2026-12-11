// Publishes a result made in this browser (a local WebAssembly run or an imported JSON) to the
// backend, and withdraws it again, through the `result:publish` and `result:unpublish` socket
// events. A one-off connection is used, as in sharedResultService.
//
// Only the result JSON is sent. Both functions resolve (never reject) to { state, ... }:
//   publishResult:   published {id, expiresAt: Date, deleteToken} | disabled | invalid_method |
//                    too_large {limitBytes} | invalid_json | not_a_result {reason} |
//                    rate_limited {retryAfterSeconds} | quota_exceeded | error | unreachable {reason}
//   unpublishResult: deleted | not_found | forbidden | disabled | rate_limited | error | unreachable
import io from 'socket.io-client';
import { DATAMONKEY_SERVER_URL, PUBLISH_MAX_BYTES } from '../config/env.ts';

// Publishing uploads up to PUBLISH_MAX_BYTES, so it gets longer than a read.
export const PUBLISH_TIMEOUT_MS = 60000;
export const UNPUBLISH_TIMEOUT_MS = 15000;

function defaultSocketFactory(url, timeoutMs) {
	return io(url, { reconnection: false, timeout: timeoutMs });
}

const PASS_THROUGH = [
	'disabled',
	'invalid_method',
	'invalid_json',
	'quota_exceeded',
	'error',
	'deleted',
	'not_found',
	'forbidden'
];

const UNREADABLE = {
	state: 'unreachable',
	reason: 'The server sent a reply this page cannot read.'
};

/** Map one `result:publish` reply to a state. Anything unrecognised is reported as unreachable. */
export function mapPublishReply(reply) {
	if (!reply || typeof reply !== 'object' || typeof reply.status !== 'string') return UNREADABLE;
	switch (reply.status) {
		case 'published': {
			const expiresAt = new Date(reply.expiresAt);
			if (
				typeof reply.id !== 'string' ||
				typeof reply.deleteToken !== 'string' ||
				Number.isNaN(expiresAt.getTime())
			) {
				return UNREADABLE;
			}
			return { state: 'published', id: reply.id, expiresAt, deleteToken: reply.deleteToken };
		}
		case 'too_large':
			return { state: 'too_large', limitBytes: Number(reply.limitBytes) || null };
		case 'not_a_result':
			return {
				state: 'not_a_result',
				reason: typeof reply.reason === 'string' ? reply.reason : null
			};
		case 'rate_limited':
			return {
				state: 'rate_limited',
				retryAfterSeconds: Number(reply.retryAfterSeconds) || null
			};
		default:
			return PASS_THROUGH.includes(reply.status) ? { state: reply.status } : UNREADABLE;
	}
}

function emitOnce(event, payload, { socketFactory, timeoutMs, serverUrl }, mapReply) {
	return new Promise((resolve) => {
		let socket;
		let settled = false;
		const finish = (value) => {
			if (settled) return;
			settled = true;
			try {
				socket?.disconnect();
			} catch {
				// already closed
			}
			resolve(value);
		};
		try {
			socket = socketFactory(serverUrl, timeoutMs);
		} catch (e) {
			finish({ state: 'unreachable', reason: e?.message || 'Could not open a connection.' });
			return;
		}
		socket.on('connect_error', (e) =>
			finish({ state: 'unreachable', reason: e?.message || 'Could not connect to the server.' })
		);
		socket.timeout(timeoutMs).emit(event, payload, (err, reply) => {
			if (err) {
				finish({ state: 'unreachable', reason: 'The server did not answer in time.' });
				return;
			}
			finish(mapReply(reply));
		});
	});
}

/** Byte length of the text as it will go over the wire (UTF-8). */
export function byteLength(text) {
	return new TextEncoder().encode(text).length;
}

/**
 * @param {{ method: string, result: string|object }} input  `result` is the result document, or
 *   its JSON text
 */
export function publishResult(
	{ method, result },
	{
		socketFactory = defaultSocketFactory,
		timeoutMs = PUBLISH_TIMEOUT_MS,
		serverUrl = DATAMONKEY_SERVER_URL,
		maxBytes = PUBLISH_MAX_BYTES
	} = {}
) {
	let text;
	try {
		text = typeof result === 'string' ? result : JSON.stringify(result);
	} catch {
		return Promise.resolve({ state: 'invalid_json' });
	}
	if (typeof text !== 'string') return Promise.resolve({ state: 'invalid_json' });
	// Checked before connecting, so nothing is sent for a result the server would refuse.
	if (byteLength(text) > maxBytes) {
		return Promise.resolve({ state: 'too_large', limitBytes: maxBytes });
	}
	return emitOnce(
		'result:publish',
		{ method, result: text },
		{ socketFactory, timeoutMs, serverUrl },
		mapPublishReply
	);
}

export function unpublishResult(
	{ id, deleteToken },
	{
		socketFactory = defaultSocketFactory,
		timeoutMs = UNPUBLISH_TIMEOUT_MS,
		serverUrl = DATAMONKEY_SERVER_URL
	} = {}
) {
	return emitOnce(
		'result:unpublish',
		{ id, deleteToken },
		{ socketFactory, timeoutMs, serverUrl },
		(reply) => {
			const mapped = mapPublishReply(reply);
			// `published` is not a valid answer to an unpublish request.
			return mapped.state === 'published' ? UNREADABLE : mapped;
		}
	);
}
