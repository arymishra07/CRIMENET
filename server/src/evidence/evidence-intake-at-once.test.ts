/** Two people send the same file at the same moment. The database is a stand-in that keeps the unique index of the real one. */
import { beforeEach, describe, expect, it, mock } from 'bun:test';
import { Readable } from 'node:stream';
import { Prisma } from '../generated/prisma/client.js';
import { noCopies, noStore } from '../../test/helpers/working-copies.js';

type Row = Record<string, unknown>;
const files = new Map<string, Row>();
const queued: unknown[] = [];
let otherError: Error | null = null;
/** Holds everybody back until all of them have looked for the file and found nothing. */
let waiting = 0;
let everybodyLooked: Promise<void>;
let looked: () => void;

const tx = {
  evidenceFile: {
    findUnique: async ({ where }: { where: { caseId_sha256Hash: { sha256Hash: string } } }) => {
      const found = files.get(where.caseId_sha256Hash.sha256Hash) ?? null;
      if (waiting > 0 && --waiting === 0) looked();
      await everybodyLooked;
      return found;
    },
    create: async ({ data }: { data: Row }) => {
      if (otherError) throw otherError;
      const key = data['sha256Hash'] as string;
      if (files.has(key)) throw new Prisma.PrismaClientKnownRequestError('Unique constraint failed on the fields: (`caseId`,`sha256Hash`)', { code: 'P2002', clientVersion: 'test' });
      files.set(key, data);
      return data;
    },
  },
  storedCopy: noCopies,
  outboxEvent: { create: async ({ data }: { data: unknown }) => void queued.push(data) },
};
mock.module('../lib/db.js', () => ({ default: { $transaction: async (run: (client: unknown) => unknown) => run(tx), storedCopy: noCopies } }));
mock.module('../storage/object-store.js', () => ({ ...noStore, uploadStream: async (key: string, body: Readable) => { for await (const _ of body) void _; return key; }, removeStored: async () => {} }));
const { ingest } = await import('./evidence-intake.service.js');

const send = (name: string) => ingest({ user: { id: name }, caseId: 'c1', stream: Readable.from([Buffer.from('a,b\n1,2\n')]), fileName: `${name}.csv`, declaredMime: 'text/csv', origin: 'UPLOAD' });

describe('the same file sent at the same moment', () => {
  beforeEach(() => {
    files.clear();
    queued.length = 0;
    otherError = null;
    everybodyLooked = new Promise((resolve) => (looked = resolve));
  });

  it.each([2, 5])('is kept once, and each of %d senders gets an answer', async (senders) => {
    waiting = senders;
    const answers = await Promise.all(Array.from({ length: senders }, (_, index) => send(`officer-${index}`)));
    expect(answers.filter(({ duplicate }) => !duplicate)).toHaveLength(1);
    expect(new Set(answers.map(({ id }) => id)).size).toBe(1);
    expect(files.size).toBe(1);
  });

  it('does not hide any other failure', async () => {
    waiting = 1;
    otherError = new Error('The database is away');
    expect(send('officer')).rejects.toThrow('The database is away');
  });
});
