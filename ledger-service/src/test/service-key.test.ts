/** Which keys open the ledger: over HTTP, while nothing is being changed and at each step of a change. */
import { afterAll, describe, expect, it } from 'bun:test';
import express from 'express';
import { parseLedgerSettings } from '../config.js';
import { requireServiceKey } from '../service-key.js';

const OLD = 'invented-old-key-0123456789abcdef-old';
const NEW = 'invented-new-key-0123456789abcdef-new';
const servers: Array<{ close(): void }> = [];
afterAll(() => { for (const server of servers) server.close(); });

function ledger(present: string, previous?: string) {
  const app = express();
  app.use(requireServiceKey(present, previous));
  app.get('/', (_req, res) => void res.json({ ok: true }));
  const server = app.listen(0, '127.0.0.1');
  servers.push(server);
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
  return async (key?: string) => (await fetch(url, { headers: key === undefined ? {} : { 'X-Internal-Service-Key': key } })).status;
}

describe('the service key', () => {
  it('is the old one before a change, both during it and the new one after it', async () => {
    const [before, during, after] = [ledger(OLD), ledger(NEW, OLD), ledger(NEW)];
    expect([await before(OLD), await before(NEW)]).toEqual([200, 401]);
    expect([await during(OLD), await during(NEW)]).toEqual([200, 200]);
    expect([await after(OLD), await after(NEW)]).toEqual([401, 200]);
  });

  it('and the one before it are read from the settings, an empty one counting as none', () => {
    const read = (previous?: string) => {
      const parsed = parseLedgerSettings({ LEDGER_DATABASE_URL: 'postgresql://h/db', INTERNAL_SERVICE_KEY: NEW, INTERNAL_SERVICE_KEY_PREVIOUS: previous });
      return parsed.ok ? [parsed.settings.internalServiceKey, parsed.settings.previousServiceKey] : parsed.errors;
    };
    expect([read(OLD), read(''), read()]).toEqual([[NEW, OLD], [NEW, undefined], [NEW, undefined]]);
  });

  it('is nothing else, however close', async () => {
    const during = ledger(NEW, OLD);
    for (const wrong of [undefined, '', NEW.slice(0, -1), `${NEW}x`, NEW.toUpperCase(), `${NEW},${OLD}`, 'x'.repeat(NEW.length)]) expect(await during(wrong)).toBe(401);
  });

  it('is never an empty one, also when no earlier key is set', async () => {
    for (const nothing of [undefined, '']) expect(await ledger(NEW, nothing)('')).toBe(401);
  });
});
