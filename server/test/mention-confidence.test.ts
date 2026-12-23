import { describe, expect, it, mock } from 'bun:test';

let stored: number | null = null;
const order: string[] = [];
const tx = {
  $executeRaw: async (sql: TemplateStringsArray, key: string) => void order.push(`${sql.join('?')} ${key}`),
  person: { findFirst: async () => (order.push('look'), { id: 'p1' }) },
  personCase: { upsert: async () => ({}) },
  personNameReading: { findFirst: async () => null, create: async () => ({}) },
  personEvidenceMention: {
    upsert: async ({ create }: { create: { confidence: number } }) => void (stored ??= create.confidence),
    updateMany: async ({ where, data }: { where: { confidence: { lt: number } }; data: { confidence: number } }) => {
      if (stored !== null && stored < where.confidence.lt) stored = data.confidence;
    },
  },
};
mock.module('../src/lib/db.js', () => ({ default: { $transaction: async (run: (client: typeof tx) => unknown) => run(tx) } }));
mock.module('../src/nlp/transliterate.service.js', () => ({ transliterateIndicToLatin: async (text: string) => text }));

const { resolveExtractedPersons } = await import('../src/services/entity-resolution.service.js');
const read = (names: Array<[string, number]>) =>
  resolveExtractedPersons(names.map(([name]) => name), 'case-1', 'file-1', new Map(), new Map(names));

describe('how sure a file makes us of a person', () => {
  it('keeps the better reading, whichever came first', async () => {
    stored = null;
    await read([['Ravi Kumar', 0.5], ['Mr. Ravi Kumar', 0.8]]);
    expect(stored as number | null).toBe(0.8);

    stored = null;
    await read([['Mr. Ravi Kumar', 0.8], ['Ravi Kumar', 0.5]]);
    expect(stored as number | null).toBe(0.8);
  });

  it('looks for the person only once it holds the lock of the case', async () => {
    order.length = 0;
    await read([['Ravi Kumar', 0.5]]);
    expect(order[0]).toContain('pg_advisory_xact_lock');
    expect(order[0]).toContain('case-1');
    expect(order[1]).toBe('look');
  });

  it('is never certain of a name when nobody said where it was read', async () => {
    stored = null;
    await resolveExtractedPersons(['Ravi Kumar'], 'case-1', 'file-1');
    expect(stored as number | null).toBe(0.5);
  });
});
