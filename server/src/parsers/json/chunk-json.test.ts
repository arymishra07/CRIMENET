import { describe, it, expect } from 'bun:test';
import { rawChunk } from '../index.js';
import { findRecords, flatten } from './chunk-json.js';

const read = (value: unknown, fileName = 'posts.json') =>
  rawChunk({ buffer: Buffer.from(JSON.stringify(value), 'utf-8'), fileName, mimeType: 'application/json' });

describe('JSON export reader', () => {
  it('writes each post of a social media export as labelled lines, one block per post', async () => {
    const chunks = await read({
      account: 'ravi.k',
      posts: [
        { createdAt: '2026-11-02T21:10:00Z', author: { name: 'Ravi Kumar', phone: '9876543210' }, text: 'Meet at Sadar Bazar' },
        { createdAt: '2026-11-03T08:00:00Z', author: { name: 'Sunil' }, text: 'ok', tags: ['bike', 'cash'] },
      ],
    });
    const text = chunks.map((c) => c.text).join('\n\n');
    expect(text).toContain('created at: 2026-11-02T21:10:00Z\nauthor name: Ravi Kumar\nauthor phone: 9876543210\ntext: Meet at Sadar Bazar');
    expect(text).toContain('tags: bike, cash');
    expect(text.split('\n\n')).toHaveLength(2);
    expect(chunks[0]!.metadata.mimeType).toBe('application/json');
  });

  it('reads a top-level list of records', async () => {
    const chunks = await read([{ from: 'A', to: 'B' }, { from: 'C', to: 'D' }]);
    expect(chunks.map((c) => c.text).join('\n\n')).toBe('from: A\nto: B\n\nfrom: C\nto: D');
  });

  it('reads a single object as one record and leaves out empty values', () => {
    expect(findRecords({ name: 'X', meta: { id: 3 } })).toEqual([{ name: 'X', meta: { id: 3 } }]);
    expect(flatten({ name: 'X', note: '', gone: null, list: [] })).toEqual(['name: X']);
  });

  it('keeps Indian scripts intact', async () => {
    const chunks = await read([{ text: 'बयान: लाल मोटरसाइकिल' }]);
    expect(chunks[0]!.text).toBe('text: बयान: लाल मोटरसाइकिल');
  });

  it('says plainly when a file is not valid JSON', async () => {
    const broken = rawChunk({ buffer: Buffer.from('{"posts": ['), fileName: 'broken.json', mimeType: 'application/json' });
    await expect(broken).rejects.toThrow('broken.json is not valid JSON');
  });

  it('finds nothing to index in an empty list', async () => {
    expect(await read([])).toEqual([]);
  });
});
