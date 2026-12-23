/** New bytes go to quarantine and nowhere else, and what is not recorded does not stay there. */
import { beforeEach, describe, expect, it, mock } from 'bun:test';
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';

process.env.CLAMAV_HOST = '';

const store = new Map<string, Buffer>();
const removed: string[] = [];
mock.module('../storage/object-store.js', () => ({
  uploadStream: async (key: string, body: Readable) => {
    const chunks: Buffer[] = [];
    for await (const chunk of body) chunks.push(Buffer.from(chunk as Uint8Array));
    store.set(key, Buffer.concat(chunks));
    return key;
  },
  removeStored: async (key: string) => void (removed.push(key), store.delete(key)),
}));

type Row = Record<string, unknown>;
let known: Row | null = null;
let refuses = false;
const files: Row[] = [];
const intakes: Row[] = [];
const copies: Row[] = [];
const db: any = {
  evidenceFile: { findUnique: async () => known, create: async ({ data }: { data: Row }) => (files.push(data), data) },
  firIntake: {
    count: async () => 0, findUnique: async () => null,
    create: async ({ data }: { data: Row }) => { if (refuses) throw new Error('The database is away'); intakes.push(data); return data; },
  },
  storedCopy: {
    create: async ({ data }: { data: Row }) => (copies.push(data), data),
    findUnique: async ({ where }: { where: Row }) => copies.find(({ storageKey }) => storageKey === where.storageKey) ?? null,
  },
  outboxEvent: { create: async () => ({}) },
};
db.$transaction = async (run: (tx: unknown) => unknown) => {
  const before = [files.length, copies.length, intakes.length] as const;
  try {
    return await run(db);
  } catch (error) {
    [files.length, copies.length, intakes.length] = before;
    throw error;
  }
};
mock.module('../lib/db.js', () => ({ default: db }));

const { ingest } = await import('./evidence-intake.service.js');
const { giveFir } = await import('./fir-intake.service.js');
const { audit } = await import('../audit/audit.service.js');
audit.record = async () => {};

const bytes = Buffer.from('a,b\n1,2\n');
const upload = () => ingest({ user: { id: 'u1' }, caseId: 'c1', stream: Readable.from([bytes]), fileName: 'calls.csv', declaredMime: 'text/csv', origin: 'UPLOAD' });
const pdf = Buffer.from('%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n');
const fir = () => giveFir('u1', { stream: Readable.from([pdf]), fileName: 'fir.pdf', declaredMime: 'application/pdf' });

describe('where a new file goes', () => {
  beforeEach(() => {
    store.clear();
    [removed, files, copies, intakes].forEach((list) => (list.length = 0));
    known = null;
    refuses = false;
  });

  it('writes a file of a case to quarantine only, and records that together with the file', async () => {
    const file = await upload();
    expect([...store.keys()]).toEqual([`quarantine/${file.id}/original.csv`]);
    expect(file.storageKey).toBe(`cases/c1/evidence/${file.id}/original.csv`);
    expect(copies).toEqual([expect.objectContaining({
      evidenceFileId: file.id, place: 'QUARANTINE', storageKey: `quarantine/${file.id}/original.csv`, state: 'KEPT', sizeBytes: BigInt(bytes.length),
      sha256: createHash('sha256').update(bytes).digest('hex'), sha512: createHash('sha512').update(bytes).digest('hex'),
    })]);
  });

  it('writes an FIR without a case to quarantine only', async () => {
    await fir();
    const [intake] = intakes;
    expect([...store.keys()]).toEqual([`quarantine/${intake!.id}/original.pdf`]);
    expect(intake!.storageKey).toBe(`intake/${intake!.id}/original.pdf`);
    expect(copies).toEqual([expect.objectContaining({ evidenceFileId: intake!.id, place: 'QUARANTINE' })]);
  });

  it('takes the second copy of a file that is already in the case out again', async () => {
    known = { id: 'first', caseId: 'c1', sourceType: null, storageKey: 'cases/c1/evidence/first/original.csv' };
    expect(await upload()).toMatchObject({ id: 'first', duplicate: true });
    expect(removed).toHaveLength(1);
    expect(store.size).toBe(0);
  });

  it('takes a file out again that the database did not record', async () => {
    refuses = true;
    await expect(fir()).rejects.toThrow('The database is away');
    expect(removed).toHaveLength(1);
    expect(store.size).toBe(0);
  });
});
