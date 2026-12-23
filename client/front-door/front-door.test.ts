// @vitest-environment node
import { createHash, randomBytes } from 'node:crypto';
import { createServer, request, type IncomingMessage, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { frontDoor } from './front-door.mjs';

const open: Server[] = [];
const listen = async (server: Server) => {
  open.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
};
afterEach(async () => {
  await Promise.all(open.splice(0).map((server) => new Promise((resolve) => (server.closeAllConnections(), server.close(resolve)))));
});

async function house(server: RequestListener, web: RequestListener = (_, res) => res.end('page')) {
  const [api, app] = [await listen(createServer(server)), await listen(createServer(web))];
  return { api, door: await listen(frontDoor({ server: api, web: app })) };
}
const bodyOf = async (message: IncomingMessage) => {
  const parts: Buffer[] = [];
  for await (const part of message) parts.push(part as Buffer);
  return Buffer.concat(parts);
};

describe('the front door', () => {
  it('passes a file of 40 MB to the server whole', async () => {
    const file = randomBytes(40 * 1024 * 1024);
    const { door } = await house(async (req, res) => {
      const got = await bodyOf(req);
      res.setHeader('Content-Type', 'application/json').end(JSON.stringify({ size: got.length, sha: createHash('sha256').update(got).digest('hex') }));
    });
    const answer = await fetch(`${door}/api/evidence/cases/1`, { method: 'POST', body: file });
    expect(await answer.json()).toEqual({ size: file.length, sha: createHash('sha256').update(file).digest('hex') });
  });

  it('does not wait for the end of a file before it passes the beginning on', async () => {
    let first: (size: number) => void;
    const arrived = new Promise<number>((resolve) => (first = resolve));
    const { door } = await house((req, res) => {
      req.once('data', (part: Buffer) => first(part.length));
      req.on('end', () => res.end('done')).resume();
    });
    const sending = request(`${door}/api/x`, { method: 'POST', headers: { 'Content-Length': 10 } });
    const answer = new Promise<IncomingMessage>((resolve) => sending.on('response', resolve));
    sending.write('12345');
    expect(await arrived).toBe(5);
    sending.end('67890');
    expect((await bodyOf(await answer)).toString()).toBe('done');
  });

  it('gives the page part of a recording when it asks for one, and every cookie', async () => {
    const { api, door } = await house((req, res) => {
      res.writeHead(206, { 'Content-Range': `bytes 2-4/10`, 'Set-Cookie': ['a=1', 'b=2'], Connection: 'close' });
      res.end(JSON.stringify([req.headers.range, req.headers.cookie, req.headers.host, req.headers['x-forwarded-host']]));
    });
    const answer = await fetch(`${door}/api/play?token=1`, { headers: { Range: 'bytes=2-4', Cookie: 'c=3' } });
    expect(answer.status).toBe(206);
    expect(answer.headers.get('content-range')).toBe('bytes 2-4/10');
    expect(answer.headers.getSetCookie()).toEqual(['a=1', 'b=2']);
    expect(await answer.json()).toEqual(['bytes=2-4', 'c=3', new URL(api).host, new URL(door).host]);
  });

  it('leaves pages and the measurements of the web app to the web app', async () => {
    const { door } = await house((_, res) => res.end('server'), (req, res) => res.end(`page ${req.url} ${req.headers.host}`));
    const host = new URL(door).host;
    for (const path of ['/', '/cases?x=/api/', '/apis', '/api/telemetry']) {
      expect(await (await fetch(door + path)).text()).toBe(`page ${path} ${host}`);
    }
    for (const path of ['/api', '/api/cases', '/api?x']) expect(await (await fetch(door + path)).text()).toBe('server');
  });

  it('says so when the server is away, also to somebody who is still sending', async () => {
    const door = await listen(frontDoor({ server: 'http://127.0.0.1:1', web: 'http://127.0.0.1:1' }));
    const answer = await fetch(`${door}/api/evidence`, { method: 'POST', body: Buffer.alloc(5 * 1024 * 1024) });
    expect(answer.status).toBe(503);
    expect(await answer.json()).toEqual({ success: false, message: 'The server does not answer just now. Try again in a moment.' });
  });

  it('passes on a refusal that comes before the whole file has arrived', async () => {
    const { door } = await house((req, res) => {
      req.once('data', () => {
        res.writeHead(413, { 'Content-Type': 'text/plain' }).end('too large');
        req.resume();
      });
    });
    const answer = await fetch(`${door}/api/evidence`, { method: 'POST', body: Buffer.alloc(20 * 1024 * 1024) });
    expect([answer.status, await answer.text()]).toEqual([413, 'too large']);
  });

  it('stops the server when the page is closed', async () => {
    let gone: () => void;
    const stopped = new Promise<void>((resolve) => (gone = resolve));
    const { door } = await house((_, res) => {
      res.write('a');
      res.on('close', gone);
    });
    const stop = new AbortController();
    const answer = await fetch(`${door}/api/slow`, { signal: stop.signal });
    await answer.body!.getReader().read();
    stop.abort();
    await stopped;
  });

  it('has no limit on how long an upload or an answer takes', () => {
    const door = frontDoor({ server: 'http://a', web: 'http://b' });
    expect(door.requestTimeout).toBe(0);
    expect(door.timeout).toBeGreaterThan(10 * 60_000);
  });
});
