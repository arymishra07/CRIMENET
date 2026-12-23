/** A file name in an Indian script reaches the server unchanged. */
import { afterAll, describe, expect, it } from 'bun:test';
import express from 'express';
import multer from 'multer';
import { readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';

const app = express();
app.post('/', multer({ defParamCharset: 'utf8' }).single('file'), (req, res) => void res.json({ name: req.file?.originalname }));
const server = app.listen(0, '127.0.0.1');
afterAll(() => void server.close());

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === 'generated' ? [] : walk(path);
    return path.endsWith('.ts') && !path.endsWith('.test.ts') ? [path] : [];
  });
}

describe('uploaded file names', () => {
  it('keeps Hindi text as written', async () => {
    const form = new FormData();
    form.append('file', new Blob(['x']), 'बयान.pdf');
    const { port } = server.address() as { port: number };
    const reply = await fetch(`http://127.0.0.1:${port}/`, { method: 'POST', body: form });
    expect(((await reply.json()) as { name: string }).name).toBe('बयान.pdf');
  });

  it('is configured on every multipart parser in the server', () => {
    const parsers = walk(join(import.meta.dir, '../src')).flatMap((file) =>
      [...readFileSync(file, 'utf8').matchAll(/(?:busboy|multer)\(\{[\s\S]{0,200}?\)/g)].map((m) => ({ file, call: m[0] })),
    );
    expect(parsers.length).toBeGreaterThanOrEqual(5);
    expect(parsers.filter((p) => !p.call.includes('defParamCharset')).map((p) => p.file)).toEqual([]);
  });
});
