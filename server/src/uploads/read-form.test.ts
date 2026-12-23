/** A form that stops half way, and a browser that goes away: both end at once, and the server goes on. */
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import busboy from 'busboy';
import express, { type NextFunction, type Request, type Response } from 'express';
import type { Server } from 'node:http';
import { connect, type AddressInfo } from 'node:net';
import { readForm } from './read-form.js';

const MARK = 'xxBOUNDARYxx';
const TYPE = { 'Content-Type': `multipart/form-data; boundary=${MARK}` };
const partOf = (name: string) => `--${MARK}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: text/plain\r\n\r\n`;

let ended: Promise<{ files: string[]; error: string | null }>;
let settle: (value: { files: string[]; error: string | null }) => void;
let read = true;

const app = express();
app.post('/', (req: Request, res: Response, next: NextFunction) => {
  const [form, files] = [busboy({ headers: req.headers }), [] as string[]];
  form.on('file', (_name, stream) => {
    // A file that is refused is read off without anybody listening for its errors.
    if (!read) return void stream.resume();
    let size = 0;
    stream.on('data', (chunk: Buffer) => (size += chunk.length)).on('end', () => files.push(`whole ${size}`)).on('error', () => files.push('given up'));
  });
  readForm(req, form).then(() => (settle({ files, error: null }), res.json({ files })), (error: Error) => (settle({ files, error: error.message }), next(error)));
});
app.use((error: { statusCode?: number; message: string }, _req: Request, res: Response, _next: NextFunction) => void res.status(error.statusCode ?? 500).json({ message: error.message }));
const server: Server = app.listen(0, '127.0.0.1');
const port = () => (server.address() as AddressInfo).port;
afterAll(() => void server.close());
beforeEach(() => {
  read = true;
  ended = new Promise((resolve) => (settle = resolve));
});

const send = (body: string) => fetch(`http://127.0.0.1:${port()}/`, { method: 'POST', body, headers: TYPE });

describe('the form of an upload', () => {
  test('is read to its end', async () => {
    const answer = await send(`${partOf('a.txt')}hello\r\n${partOf('b.txt')}you\r\n--${MARK}--\r\n`);
    expect(await answer.json()).toEqual({ files: ['whole 5', 'whole 3'] });
  });

  test.each([['a small', 50_000], ['a large', 3_000_000]])('%s file cut off before the end of the form is refused in words', async (_what, size) => {
    const answer = await send(partOf('film.txt') + 'a'.repeat(size));
    expect([answer.status, await answer.json()]).toEqual([400, { message: 'The upload broke off before the whole file had arrived. Send it again.' }]);
    expect((await ended).files).toEqual(['given up']);
  });

  test('a cut-off file that nobody reads does not end the server', async () => {
    read = false;
    expect((await send(partOf('film.txt') + 'a'.repeat(50_000))).status).toBe(400);
    expect((await send(`${partOf('a.txt')}x\r\n--${MARK}--\r\n`)).status).toBe(200);
  });

  test('a browser that goes away half way ends the reading', async () => {
    const line = connect(port(), '127.0.0.1');
    line.write(`POST / HTTP/1.1\r\nHost: x\r\nContent-Type: ${TYPE['Content-Type']}\r\nContent-Length: 5000000\r\n\r\n${partOf('film.txt')}${'a'.repeat(200_000)}`);
    setTimeout(() => line.destroy(), 100);
    expect(await ended).toMatchObject({ error: expect.stringContaining('broke off'), files: ['given up'] });
  });
});
