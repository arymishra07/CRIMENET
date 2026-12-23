import { describe, it, expect } from 'bun:test';
import { rawChunk } from '../index.js';

const read = (buffer: Buffer) => rawChunk({ buffer, fileName: 'statement.txt', mimeType: 'text/plain' });

describe('plain text reader', () => {
  it('reads a text file the upload step accepts, keeping Indian scripts intact', async () => {
    const chunks = await read(Buffer.from('﻿बयान: a red motorcycle left the market.\n', 'utf-8'));
    expect(chunks.map((c) => c.text)).toEqual(['बयान: a red motorcycle left the market.']);
  });

  it('reads a file saved in an older Windows code page', async () => {
    const chunks = await read(Buffer.from([0x52, 0x73, 0x20, 0x35, 0x30, 0x20, 0x96, 0x20, 0x70, 0x61, 0x69, 0x64]));
    expect(chunks[0]!.text).toBe('Rs 50 – paid');
  });

  it('splits a long file into numbered parts', async () => {
    const chunks = await read(Buffer.from('The witness saw the car leave. '.repeat(100)));
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.map((c) => c.metadata.chunkIndex)).toEqual(chunks.map((_, i) => i));
  });

  it('finds nothing to index in an empty file', async () => {
    expect(await read(Buffer.from('   \n\n'))).toEqual([]);
  });
});
