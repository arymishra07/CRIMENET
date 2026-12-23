/** Every handset a subscriber used in one file is kept, not only the first row's. */
import { beforeEach, describe, expect, it, mock } from 'bun:test';

type Row = Record<string, any>;
const history = new Map<string, Row>();

mock.module('../src/lib/db.js', () => ({
  default: {
    phone: {
      createMany: async ({ data }: Row) => ({ count: data.length }),
      findMany: async ({ where }: Row) => where.number.in.map((number: string) => ({ id: `phone:${number}`, number })),
    },
    phoneDeviceHistory: {
      upsert: async ({ where, create, update }: Row) => {
        const key = `${where.phoneId_imei.phoneId}|${where.phoneId_imei.imei}`;
        const found = history.get(key);
        if (found) Object.assign(found, Object.fromEntries(Object.entries(update).filter(([, v]) => v !== undefined)));
        else history.set(key, { ...create });
        return history.get(key);
      },
      updateMany: async ({ where, data }: Row) => {
        const row = history.get(`${where.phoneId}|${where.imei}`)!;
        const widens = where.firstSeen ? row.firstSeen > where.firstSeen.gt : row.lastSeen < where.lastSeen.lt;
        if (widens) Object.assign(row, data);
        return { count: widens ? 1 : 0 };
      },
    },
    callRecord: { createMany: async ({ data }: Row) => ({ count: data.length }) },
  },
}));

const { writeCdrBatch } = await import('../src/importers/writer.js');

const day = (n: number) => new Date(Date.UTC(2026, 0, n));
const call = (aParty: string, bParty: string, imei: string, n: number) =>
  ({ aParty, bParty, targetMsisdn: '+919800000001', imei, imsi: null, occurredAtUtc: day(n), rawRowHash: `h${n}`, callType: 'VOICE', direction: 'OUT' }) as never;
const TARGET = '+919800000001';
const held = (imei: string) => history.get(`phone:${TARGET}|${imei}`);

beforeEach(() => history.clear());

describe('handset history from a call record file', () => {
  it('keeps a later handset of a number already seen in the file', async () => {
    await writeCdrBatch([call(TARGET, '+919800000002', 'imei-a', 1), call(TARGET, '+919800000003', 'imei-b', 2)], 'case-1', { evidenceFileId: 'ev-1' });
    expect(held('imei-a')).toBeDefined();
    expect(held('imei-b')).toMatchObject({ firstSeen: day(2), lastSeen: day(2) });
  });

  it('records the target when it was first seen as the other party, and spans the whole period', async () => {
    const incoming = call('+919800000002', TARGET, 'imei-a', 5);
    await writeCdrBatch([incoming, call(TARGET, '+919800000003', 'imei-a', 9), call(TARGET, '+919800000004', 'imei-a', 3)], 'case-1', { evidenceFileId: 'ev-1' });
    expect(held('imei-a')).toMatchObject({ firstSeen: day(3), lastSeen: day(9) });
  });

  it('only widens the period when an older file is imported later', async () => {
    await writeCdrBatch([call(TARGET, '+919800000002', 'imei-a', 20)], 'case-1', { evidenceFileId: 'ev-1' });
    await writeCdrBatch([call(TARGET, '+919800000002', 'imei-a', 10)], 'case-1', { evidenceFileId: 'ev-2' });
    expect(held('imei-a')).toMatchObject({ firstSeen: day(10), lastSeen: day(20) });
  });
});
