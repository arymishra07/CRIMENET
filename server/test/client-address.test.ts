/** Which address the sign-in library sees, over real HTTP: the one TRUST_PROXY gives, not one that the caller wrote. */
import { afterAll, describe, expect, it } from 'bun:test';
import express from 'express';
import { toNodeHandler } from 'better-auth/node';
import { getIP } from 'better-auth/api';
import { setClientAddress } from '../src/auth/client-address.js';

const { auth } = await import('../src/lib/auth.js');
const servers: Array<{ close(): void }> = [];
afterAll(() => { for (const server of servers) server.close(); });

async function seen(trustProxy: boolean, headers: Record<string, string>): Promise<string | null> {
  const addresses: Array<string | null> = [];
  const app = express();
  if (trustProxy) app.set('trust proxy', 1);
  app.use(setClientAddress);
  app.all('/{*any}', toNodeHandler(async (request: Request) => {
    addresses.push(getIP(request, auth.options as never));
    return new Response('ok');
  }));
  const server = app.listen(0, '127.0.0.1');
  servers.push(server);
  await fetch(`http://127.0.0.1:${(server.address() as { port: number }).port}/`, { headers });
  return addresses[0] ?? null;
}

describe('the address behind a request', () => {
  it('is the connection itself, whatever the caller says', async () => {
    expect(await seen(false, { 'X-Forwarded-For': '198.51.100.9', 'X-Crimenet-Client-Address': '198.51.100.8' })).toBe('127.0.0.1');
  });

  it('is what the trusted proxy added last, when there is one', async () => {
    expect(await seen(true, { 'X-Forwarded-For': '198.51.100.9', 'X-Crimenet-Client-Address': '198.51.100.8' })).toBe('198.51.100.9');
    // The first one came from the caller and the last one from the proxy. The library alone would have given up here.
    expect(await seen(true, { 'X-Forwarded-For': '203.0.113.1, 198.51.100.9' })).toBe('198.51.100.9');
  });

  it('is used by the app before anything under /api/auth', async () => {
    const app = await Bun.file(new URL('../src/app.ts', import.meta.url)).text();
    const at = (text: string) => app.indexOf(text);
    expect(at("app.use('/api/auth', authLimiter, setClientAddress)")).toBeGreaterThan(at("app.set('trust proxy', 1)"));
    expect(at("app.use('/api/auth', authLimiter, setClientAddress)")).toBeLessThan(at('toNodeHandler(auth)'));
  });
});
