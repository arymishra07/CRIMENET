/** A body the JSON reader refuses gets the usual error shape and a 4xx, never an unhandled 500. */
import { afterAll, describe, expect, it, mock } from 'bun:test';
import express, { Router } from 'express';

mock.module('../src/audit/audit.service.js', () => ({ audit: { record: async () => {}, recordRead: async () => {} } }));

const { errorHandler } = await import('../src/middleware/error-handler.middleware.js');

const app = express();
app.use(express.json({ limit: '1kb' }));
const router = Router();
router.post('/echo', (req, res) => void res.json({ got: req.body }));
app.use('/api', router);
app.use(errorHandler);
const server = app.listen(0, '127.0.0.1');
const address = server.address();
const url = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}/api/echo`;
afterAll(() => void server.close());

const send = (body: string) =>
  fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-1' }, body });

describe('request bodies the JSON reader refuses', () => {
  it('answers a malformed body with 400 and the standard shape', async () => {
    const res = await send('{"caseId": ');
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ success: false, message: 'The request body is not valid JSON', requestId: 'req-1' });
  });

  it('answers an oversized body with 413', async () => {
    const res = await send(JSON.stringify({ note: 'x'.repeat(2_000) }));
    expect(res.status).toBe(413);
    expect(await res.json()).toMatchObject({ message: 'The request body is too large' });
  });

  it('still passes a good body through', async () => {
    const res = await send('{"a":1}');
    expect(await res.json()).toEqual({ got: { a: 1 } });
  });
});
