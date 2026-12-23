/** BigInt columns (audit sequence, file sizes, byte counters) serialise instead of throwing. */
import { afterAll, describe, expect, it } from 'bun:test';
import { Router } from 'express';
import { AppResponse } from '../src/types/app-response.js';
import { serve } from './helpers/http.js';

const router = Router();
router.get('/rows', (_req, res) =>
  AppResponse.ok(res, 'OK', { seq: 42n, bytes: 9_007_199_254_740_993n, nested: [{ size: 0n }] }),
);
const server = serve([['/api', router]]);
afterAll(() => server.close());

describe('BigInt in a response', () => {
  it('becomes a number, or a string when a number cannot hold it exactly', async () => {
    const res = await fetch(`${server.url}/api/rows`);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { data: unknown }).data).toEqual({
      seq: 42,
      bytes: '9007199254740993',
      nested: [{ size: 0 }],
    });
  });
});
