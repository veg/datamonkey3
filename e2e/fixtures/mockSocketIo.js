/**
 * A minimal socket.io server for Playwright, speaking engine.io v4 long-polling over page.route.
 *
 * The app's sockets connect to DATAMONKEY_SERVER_URL (http://localhost:7015 by default). Routing
 * `**\/socket.io/**` answers the handshake and the namespace connect, so the page believes it is
 * connected, and every event the page emits is recorded. Upgrades are not offered, so the client
 * stays on polling and never opens a WebSocket.
 *
 * It does not simulate a backend: nothing is sent back except the handshake, so a spawned job
 * stays "pending" on the page. That is exactly the point at which these tests stop.
 */

const RS = '\x1e'; // engine.io packet separator within one HTTP payload

/**
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<{ emitted: Array<{event: string, args: any[]}>, waitForEvent: (name: string, timeoutMs?: number) => Promise<any[]> }>}
 */
export async function mockSocketIo(page) {
	const emitted = [];
	const outbox = new Map(); // sid -> packets waiting for the client's next poll
	let nextSid = 1;

	await page.route('**/socket.io/**', async (route) => {
		const request = route.request();
		const url = new URL(request.url());
		const sid = url.searchParams.get('sid');
		const text = (body) => route.fulfill({ status: 200, contentType: 'text/plain', body });

		try {
			if (request.method() === 'GET' && !sid) {
				const newSid = `mock-eio-${nextSid++}`;
				outbox.set(newSid, []);
				return await text(
					'0' +
						JSON.stringify({
							sid: newSid,
							upgrades: [],
							pingInterval: 25000,
							pingTimeout: 20000,
							maxPayload: 1000000
						})
				);
			}

			if (request.method() === 'POST') {
				for (const packet of (request.postData() ?? '').split(RS)) {
					if (packet.startsWith('40')) {
						outbox.get(sid)?.push(`40${JSON.stringify({ sid: `mock-sio-${sid}` })}`);
					} else if (packet.startsWith('42')) {
						// 42["event", arg, ...] (no namespace, no ack id)
						const [event, ...args] = JSON.parse(packet.slice(2));
						emitted.push({ event, args });
					} else if (packet === '2') {
						outbox.get(sid)?.push('3');
					}
				}
				return await text('ok');
			}

			// Long poll: hold the request until there is something to deliver, then hand it over.
			// A ping ('2') after a few seconds keeps the client's liveness timer satisfied.
			const queue = outbox.get(sid) ?? [];
			const deadline = Date.now() + 5000;
			while (queue.length === 0 && Date.now() < deadline) {
				await new Promise((r) => setTimeout(r, 50));
			}
			const packets = queue.length ? queue.splice(0) : ['2'];
			return await text(packets.join(RS));
		} catch {
			// The page closed while a poll was being held; nothing is left to answer.
		}
	});

	return {
		emitted,
		async waitForEvent(name, timeoutMs = 30000) {
			const deadline = Date.now() + timeoutMs;
			while (Date.now() < deadline) {
				const hit = emitted.find((e) => e.event === name);
				if (hit) return hit.args;
				await new Promise((r) => setTimeout(r, 100));
			}
			throw new Error(
				`socket event "${name}" was never emitted; saw: ${emitted.map((e) => e.event).join(', ') || 'none'}`
			);
		}
	};
}
