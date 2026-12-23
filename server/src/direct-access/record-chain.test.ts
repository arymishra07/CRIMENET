import { describe, expect, it } from 'bun:test';
import { chain, checkRecords, type NewRecord } from './record-chain.js';

const now = new Date('2026-12-20T10:00:00.000Z');
const record = (target: string): NewRecord => ({ source: 'FILES', kind: 'WRITE', at: now, account: 'asha', target, detail: { took: 5, operation: 's3_PutObject' } });

describe('the chain of collected records', () => {
  it('goes on from the last record and is sound, also in parts and with keys in another order', () => {
    const first = chain([record('a'), record('b')], null, now);
    const second = chain([record('c')], first[1]!, now);
    expect(second[0]!.seq).toBe(3n);
    const stored = [...first, ...second].map((row) => ({ ...row, detail: { operation: 's3_PutObject', took: 5 } }));
    expect(checkRecords(stored, null).broken).toEqual([]);
    expect(checkRecords(second, first[1]!).broken).toEqual([]);
  });

  it('finds a changed account, a removed record and one put in between', () => {
    const rows = chain([record('a'), record('b'), record('c')], null, now);
    expect(checkRecords([rows[0]!, { ...rows[1]!, account: 'ravi' }, rows[2]!], null).broken).toEqual(['2']);
    expect(checkRecords([rows[0]!, rows[2]!], null).broken).toEqual(['3']);
    expect(checkRecords([rows[0]!, rows[1]!, { ...rows[1]!, seq: 3n }, rows[2]!], null).broken).toEqual(['3', '3']);
  });

  it('keeps a name with a NUL in it storable', () => {
    expect(chain([record('a\0b')], null, now)[0]!.target).toBe('a\\0b');
  });
});
