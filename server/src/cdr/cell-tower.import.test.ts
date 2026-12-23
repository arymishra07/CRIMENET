import { beforeEach, describe, expect, it, mock } from 'bun:test';

let moved = 0;
let added = 0;
mock.module('../lib/db.js', () => ({
  default: {
    cellTower: {
      createMany: async ({ data }: { data: unknown[] }) => ({ count: (added += data.length - 1) }),
      upsert: async () => void moved++,
    },
    outboxEvent: { create: async () => ({}) },
  },
}));

const { importCellTowersFromCsv } = await import('./cell-tower.service.js');
const csv = 'cellId,lac,lat,lng\nT1,L1,28.6,77.2\nT2,L1,28.7,77.3\n';

describe('loading towers into the shared table', () => {
  beforeEach(() => {
    moved = 0;
    added = 0;
  });

  it('only adds new towers unless the caller may replace', async () => {
    expect(await importCellTowersFromCsv(csv)).toEqual({ upserted: 1, invalid: 0, kept: 1 });
    expect(moved).toBe(0);
  });

  it('replaces for a caller who may', async () => {
    expect(await importCellTowersFromCsv(csv, { mayReplace: true })).toEqual({ upserted: 2, invalid: 0, kept: 0 });
    expect(moved).toBe(2);
  });
});
