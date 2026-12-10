// Fetches a finished backend result by job id for /results/<jobId>, through the backend's
// read-only `result:get` socket event. A one-off connection is used so this works on a fresh
// browser with no analysis runner and no local history.
//
// Resolves (never rejects) to one of:
//   { state: 'found', result, method, expiresAt, origin }  origin: 'published' for a result a
//                                          browser uploaded, otherwise 'server'
//   { state: 'not_found' }                 no such job, or it has expired from the server
//   { state: 'invalid' }                   the server rejected the id format
//   { state: 'in_progress', status }       'queued' | 'running'
//   { state: 'failed', status, error }     'error' | 'cancelled'
//   { state: 'unreachable', reason }       no connection, timeout, rate limit or malformed reply
import io from 'socket.io-client';
import { DATAMONKEY_SERVER_URL } from '../config/env.ts';

export const DEFAULT_TIMEOUT_MS = 15000;

function defaultSocketFactory(url) {
	return io(url, { reconnection: false, timeout: DEFAULT_TIMEOUT_MS });
}

/** Map one server reply to a page state. Anything unrecognised is reported as unreachable. */
export function mapReply(reply) {
	if (!reply || typeof reply !== 'object' || typeof reply.status !== 'string') {
		return { state: 'unreachable', reason: 'The server sent a reply this page cannot read.' };
	}
	switch (reply.status) {
		case 'completed': {
			const ok =
				reply.results && typeof reply.results === 'object' && !Array.isArray(reply.results);
			if (!ok || typeof reply.method !== 'string') {
				return { state: 'unreachable', reason: 'The server sent a result this page cannot read.' };
			}
			const expiresAt = reply.expiresAt ? new Date(reply.expiresAt) : null;
			return {
				state: 'found',
				result: reply.results,
				method: reply.method,
				origin: reply.origin === 'published' ? 'published' : 'server',
				expiresAt: expiresAt && !Number.isNaN(expiresAt.getTime()) ? expiresAt : null
			};
		}
		case 'not_found':
			return { state: 'not_found' };
		case 'invalid':
			return { state: 'invalid' };
		case 'queued':
		case 'running':
			return { state: 'in_progress', status: reply.status };
		case 'error':
		case 'cancelled':
			return {
				state: 'failed',
				status: reply.status,
				error: typeof reply.error === 'string' ? reply.error : null
			};
		case 'rate_limited':
			return {
				state: 'unreachable',
				reason: 'The server is limiting requests. Try again shortly.'
			};
		default:
			return { state: 'unreachable', reason: 'The server sent a reply this page cannot read.' };
	}
}

export function fetchSharedResult(
	jobId,
	{
		socketFactory = defaultSocketFactory,
		timeoutMs = DEFAULT_TIMEOUT_MS,
		serverUrl = DATAMONKEY_SERVER_URL
	} = {}
) {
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
			socket = socketFactory(serverUrl);
		} catch (e) {
			finish({ state: 'unreachable', reason: e?.message || 'Could not open a connection.' });
			return;
		}

		socket.on('connect_error', (e) =>
			finish({ state: 'unreachable', reason: e?.message || 'Could not connect to the server.' })
		);

		// emit() buffers until the socket connects, and the ack timeout starts at the emit, so this
		// bounds connecting and waiting for the reply together.
		socket.timeout(timeoutMs).emit('result:get', { jobId }, (err, reply) => {
			if (err) {
				finish({ state: 'unreachable', reason: 'The server did not answer in time.' });
				return;
			}
			finish(mapReply(reply));
		});
	});
}
