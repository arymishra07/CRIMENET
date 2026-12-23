/** A PDF with a password: the officer types it once, what is kept is a copy without the lock, and the password is nowhere. Invented file. */
import { beforeEach, describe, expect, it, mock } from 'bun:test';
import { createHash } from 'node:crypto';
import { noStore, workingCopies } from '../../../test/helpers/working-copies.js';

const PASSWORD = 'Neem-tree 1984';
const LOCKED = Buffer.from('%PDF locked');
const OPENED = Buffer.from('%PDF without its lock');
const shaOf = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

type Row = Record<string, any>;
let file: Row;
let kept: Row[] = [];
let events: Row[] = [];
let states: string[] = [];
let sent: Array<{ url: string; form: FormData }> = [];
let written: string[] = [];
let answer: () => Response;
let stored = OPENED;

const store = {
  evidenceFile: {
    findUnique: async () => ({ ...file, artifacts: kept.map(({ sha256 }) => ({ storageKey: 'artifacts/ev/opened', sha256 })) }),
    update: async ({ data }: Row) => void states.push(data.processingStatus),
  },
  outboxEvent: { create: async ({ data }: Row) => void events.push(data) },
};
mock.module('../../lib/db.js', () => ({ default: { ...store, $transaction: async (run: (tx: typeof store) => Promise<unknown>) => run(store) } }));
mock.module('../../env.js', () => ({ env: { DOCUMENT_ANALYSIS_SERVICE_URL: 'http://documents', IN_BOUNDARY_HOSTS: 'documents', INTERNAL_SERVICE_KEY: 'k', EVIDENCE_MAX_MB: 50, LOG_LEVEL: 'silent' } }));
mock.module('./working-copy.js', () => workingCopies(() => LOCKED));
mock.module('../../storage/object-store.js', () => ({ ...noStore, downloadAsBuffer: async () => stored }));
mock.module('../../utils/artifact.js', () => ({
  createAndAnchorArtifact: async (_id: string, kind: string, bytes: Buffer, ...how: unknown[]) => void kept.push({ kind, bytes, how, sha256: shaOf(bytes) }),
}));
for (const name of ['log', 'info', 'warn', 'error', 'debug'] as const) console[name] = (...words: unknown[]) => void written.push(JSON.stringify(words));
globalThis.fetch = (async (url: string, { body }: { body: FormData }) => (sent.push({ url: String(url), form: body }), answer())) as never;

const { openWithPassword, readReadable, withReadable } = await import('./opened-pdf.js');
const failure = (work: Promise<unknown>) => work.then(() => null, ({ statusCode, message }) => [statusCode, message]);

beforeEach(() => {
  file = { id: 'ev', caseId: 'case-1', originalFileName: 'statement.pdf', detectedMimeType: 'application/pdf', origin: 'UPLOAD', processingStatus: 'FAILED', scanStatus: 'CLEAN' };
  kept = []; events = []; states = []; sent = []; written = []; stored = OPENED;
  answer = () => new Response(new Uint8Array(OPENED));
});

describe('a PDF with a password', () => {
  it('is opened once and read again, and the password is kept nowhere', async () => {
    await openWithPassword('ev', PASSWORD);
    expect(sent.map(({ url, form }) => [url, form.get('password')])).toEqual([['http://documents/unlock-pdf', PASSWORD]]);
    expect(kept.map(({ kind, bytes }) => [kind, bytes.toString()])).toEqual([['OPENED_PDF', '%PDF without its lock']]);
    expect([states, events.map(({ topic, payload }) => [topic, payload.evidenceFileId])]).toEqual([['QUEUED'], [['evidence.received', 'ev']]]);
    for (const left of [kept, events, written]) expect(JSON.stringify(left)).not.toContain(PASSWORD);
  });

  it('stays as it is after a wrong password, which the answer does not repeat', async () => {
    answer = () => Response.json({ detail: 'This password does not open the file' }, { status: 422 });
    expect(await failure(openWithPassword('ev', PASSWORD))).toEqual([422, 'This password does not open the file']);
    answer = () => new Response(`broken while opening with ${PASSWORD}`, { status: 500 });
    const refused = await failure(openWithPassword('ev', PASSWORD));
    expect([refused![0], refused![1].includes(PASSWORD)]).toEqual([503, false]);
    expect([kept, events, states]).toEqual([[], [], []]);
    expect(written.join()).not.toContain(PASSWORD);
  });

  it('is not opened while it is being read, and no other kind of file is', async () => {
    file.processingStatus = 'PROCESSING';
    expect((await failure(openWithPassword('ev', PASSWORD)))![0]).toBe(409);
    file = { ...file, processingStatus: 'FAILED', detectedMimeType: 'text/csv' };
    expect((await failure(openWithPassword('ev', PASSWORD)))![0]).toBe(400);
    expect(sent).toEqual([]);
  });

  it('is locked by a finding of the virus scan like every other file', async () => {
    file.scanStatus = 'INFECTED';
    expect(await failure(openWithPassword('ev', PASSWORD))).not.toBeNull();
    kept = [{ sha256: shaOf(OPENED) }];
    expect(await failure(readReadable('ev'))).not.toBeNull();
    expect(sent).toEqual([]);
  });

  it('is read from the copy without the lock, and only as long as that copy is what was made', async () => {
    expect(await readReadable('ev')).toEqual({ bytes: LOCKED, sha256: null });
    kept = [{ sha256: shaOf(OPENED) }];
    expect(await readReadable('ev')).toEqual({ bytes: OPENED, sha256: shaOf(OPENED) });
    expect(await withReadable('ev', async (copy) => copy)).toEqual({ storageKey: 'artifacts/ev/opened', sha256: shaOf(OPENED) });
    stored = Buffer.from('something else');
    expect((await failure(readReadable('ev')))![0]).toBe(422);
  });
});
