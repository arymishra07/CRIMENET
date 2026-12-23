import { describe, it, expect } from 'bun:test';
import { readFileSync } from 'fs';
import { join } from 'path';
import { ANCHOR_TYPES } from '../src/ledger/ledger-client.service.js';

describe('anchor types', () => {
  it('are the same list the ledger service accepts', () => {
    const route = readFileSync(join(import.meta.dir, '../../ledger-service/src/routes/anchor.ts'), 'utf-8');
    const block = route.match(/VALID_TYPES = new Set\(\[([\s\S]*?)\]\)/)?.[1] ?? '';
    const accepted = [...block.matchAll(/'([A-Z_]+)'/g)].map((m) => m[1]);
    expect(accepted.sort()).toEqual([...ANCHOR_TYPES].sort());
  });
});
