import { describe, expect, it } from 'bun:test';
import { checkRows, entryHash, GENESIS, type ChainRow } from './audit-chain.js';

function chain(n: number): ChainRow[] {
  const rows: ChainRow[] = [];
  let prevHash = GENESIS;
  for (let seq = 1; seq <= n; seq++) {
    const fields = {
      actorType: 'USER', userId: 'u1', action: 'READ', outcome: 'SUCCESS', requestId: `r${seq}`,
      resourceType: 'evidence', resourceId: `e${seq}`, metadata: { via: 'case', n: seq },
      createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, seq)),
    };
    const hash = entryHash(fields, prevHash);
    rows.push({ ...fields, seq: BigInt(seq), prevHash, entryHash: hash });
    prevHash = hash;
  }
  return rows;
}

describe('audit chain', () => {
  it('accepts an untouched chain, also in batches and with reordered JSON keys', () => {
    const rows = chain(3);
    rows[1]!.metadata = { n: 2, via: 'case' };
    expect(checkRows(rows).failures).toEqual([]);
    const first = checkRows(rows.slice(0, 2));
    expect(checkRows(rows.slice(2), first.head).failures).toEqual([]);
  });

  it('reports changed content, including the metadata', () => {
    const rows = chain(3);
    rows[1]!.metadata = { via: 'break-glass', n: 2 };
    expect(checkRows(rows).failures).toEqual([{ seq: 2, type: 'content' }]);
  });

  it('reports a removed row', () => {
    const rows = chain(3);
    rows.splice(1, 1);
    expect(checkRows(rows).failures).toEqual([{ seq: 3, type: 'link' }]);
  });
});
