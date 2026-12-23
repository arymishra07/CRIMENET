/**
 * Loaded before the program that is measured. Writes one line for every attempt to reach another machine, before
 * the attempt is made, and one line for its own trial, because a counter that sees nothing proves nothing.
 */
import dns from 'node:dns';
import { appendFileSync } from 'node:fs';
import net from 'node:net';

const file = process.env.EGRESS_LOG!;
const isLocal = (host: string) => /^(localhost|\[?::1\]?|0\.0\.0\.0|127(\.\d{1,3}){3}|::ffff:127(\.\d{1,3}){3})$/.test(host);
let trial = false;
function note(how: string, host: string | undefined) {
  if (host && !isLocal(host)) appendFileSync(file, `${JSON.stringify({ how, host, ...(trial && { trial }) })}\n`);
}

const realFetch = globalThis.fetch;
globalThis.fetch = Object.assign((input: string | URL | Request, init?: RequestInit) => {
  note('fetch', new URL(input instanceof Request ? input.url : String(input)).hostname);
  return trial ? Promise.resolve(new Response()) : realFetch(input, init);
}, realFetch);

const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (this: net.Socket, ...args: any[]) {
  const [first, second] = Array.isArray(args[0]) ? args[0] : args;
  note('socket', typeof first === 'object' ? first?.host : typeof second === 'string' ? second : undefined);
  return trial ? this : connect.apply(this, args as never);
} as typeof connect;

for (const name of ['lookup', 'resolve', 'resolve4', 'resolve6'] as const) {
  const real = dns[name] as (...args: unknown[]) => unknown;
  (dns as Record<string, unknown>)[name] = (host: string, ...rest: unknown[]) => (note('name', host), real(host, ...rest));
}

// Noted like any other attempt, and then not made.
trial = true;
void fetch('http://192.0.2.1:9/');
net.connect({ host: '192.0.2.1', port: 9 }).destroy();
trial = false;
