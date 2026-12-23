import { describe, it, expect } from 'bun:test';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { healthCheck } from '../routes/health.js';

async function ask(query: () => Promise<unknown>) {
  const app = express();
  app.get('/health', healthCheck({ query } as never));
  const server = app.listen(0);
  try {
    const answer = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/health`);
    return { status: answer.status, body: await answer.text() };
  } finally {
    server.close();
  }
}

describe('health of the ledger', () => {
  it('is well when its database answers', async () => {
    expect(await ask(async () => ({ rows: [] }))).toEqual({ status: 200, body: '{"ok":true}' });
  });

  it('is not well without its database, and does not tell a stranger why', async () => {
    expect(await ask(async () => { throw new Error('connect ECONNREFUSED ledger-db:5432'); })).toEqual({ status: 503, body: '{"ok":false}' });
  });

  it('says so before those who ask give up, when the database does not answer at all', async () => {
    const start = Date.now();
    expect((await ask(() => new Promise(() => {}))).status).toBe(503);
    expect(Date.now() - start).toBeLessThan(3000);
  });
});
