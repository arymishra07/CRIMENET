/** Reading the times in a stored file: a failure is an error with the file, never "no time". */
import { afterAll, beforeEach, describe, expect, mock, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { workingCopies } from '../../../test/helpers/working-copies.js';

const bytes = Buffer.from('invented picture');
const sha256 = createHash('sha256').update(bytes).digest('hex');
let rows: any[] = [];
let queries = 0;
let stored: Buffer | null = bytes;
const real = await import('../../env.js');
mock.module('../../env.js', () => ({ ...real, env: { ...real.env, DOCUMENT_ANALYSIS_SERVICE_URL: 'http://127.0.0.1:9', INTERNAL_SERVICE_KEY: 'test-key' } }));
mock.module('../../lib/db.js', () => ({
  default: {
    evidenceFile: { findUnique: async () => (queries++, { id: 'ev-1', caseId: 'case-1', storageKey: 'k', sha256Hash: sha256, detectedMimeType: 'image/jpeg' }) },
    fileTimeReading: {
      findFirst: async ({ where }: any) => rows.find((row) => row.readerVersion === where.readerVersion && where.outcome.in.includes(row.outcome)) ?? null,
      create: async ({ data }: any) => void rows.push(data),
    },
  },
}));
mock.module('../copies/working-copy.js', () => workingCopies(async () => stored ?? Promise.reject(new Error('gone'))));
let answer: () => Response = () => Response.json({});
const realFetch = globalThis.fetch;
globalThis.fetch = (async () => answer()) as unknown as typeof fetch;
afterAll(() => { globalThis.fetch = realFetch; });

const { readFileTimesStep } = await import('./read-file-times.js');
const { readingOf } = await import('./stored-times.js');

const step = { run: async (_name: string, work: () => Promise<unknown>) => work() };
const read = (mimeType = 'image/jpeg') => readFileTimesStep({ step, evidenceFileId: 'ev-1', mimeType });
const time = { kind: 'TAKEN', field: 'EXIF DateTimeOriginal', written: '2026:12:01 21:15:30', local: '2026-12-01T21:15:30', offset: null };
beforeEach(() => { rows = []; queries = 0; stored = bytes; });

describe('the reading of a file', () => {
  test('is kept with the file, once for each version of the reader', async () => {
    answer = () => Response.json({ sha256, times: [time] });
    await read();
    await read();
    expect(rows).toEqual([{ evidenceFileId: 'ev-1', caseId: 'case-1', readerVersion: 'file-times 1', outcome: 'FOUND', error: null, times: [time] }]);
  });

  test('without a time is NONE', async () => {
    answer = () => Response.json({ sha256, times: [] });
    await read();
    expect(rows).toMatchObject([{ outcome: 'NONE', error: null }]);
  });

  test.each([
    ['a refusal of the service', () => Response.json({ detail: 'The file is damaged' }, { status: 422 }), 'The file is damaged'],
    ['a service that breaks down', () => new Response('oops', { status: 500 }), 'no usable answer'],
    ['an answer in another form', () => Response.json({ sha256, times: [{ kind: 'GUESSED' }] }), 'does not know'],
    ['an answer about other bytes', () => Response.json({ sha256: 'a'.repeat(64), times: [] }), 'fingerprint'],
    ['something that is no date', () => Response.json({ sha256, times: [{ ...time, local: null }] }), 'no date'],
  ])('%s is an ERROR and stops nothing', async (_name, given, says) => {
    answer = given;
    await read();
    expect(rows).toMatchObject([{ outcome: 'ERROR', error: expect.stringContaining(says) }]);
    // It is asked again the next time the file is read.
    answer = () => Response.json({ sha256, times: [] });
    await read();
    expect(rows.map((row) => row.outcome)).toEqual(['ERROR', 'NONE']);
  });

  test('of a file that is not in the store is an ERROR', async () => {
    stored = null;
    await read();
    expect(rows).toMatchObject([{ outcome: 'ERROR', error: 'The stored file could not be opened' }]);
  });

  test('is not tried on kinds that have no such time or no reader, nor a second time on a recording', async () => {
    for (const kind of ['text/plain', 'application/msword', 'image/svg+xml', 'video/mp4']) await read(kind);
    expect([queries, rows]).toEqual([0, []]);
  });
});

describe('what is on record', () => {
  const clocks = (...given: object[]) => ({ createdAt: new Date(0), report: {
    tool: 'FFmpeg', toolVersion: '8', container: 'mp4', duration: '2.0', audio: 'ABSENT', problems: [], clocks: given,
    tracks: [{ index: 0, kind: 'video', codec: 'h264', timeBase: '1/1000', startPts: 0, durationPts: 2000 }],
  } });

  test('of a recording are the clocks read with its tracks, with their zone or without', () => {
    const reading = readingOf('video/mp4', undefined, clocks(
      { place: 'file', field: 'creation_time', value: '2026-11-02T14:33:21', zone: null }, { place: 'track 0', field: 'creation_time', value: '2026-11-02T14:33:21', zone: null },
      { place: 'file', field: 'com.apple.quicktime.creationdate', value: '2026-11-02T20:03:21+0530', zone: '+0530' }, { place: 'file', field: 'time_reference', value: '4800', zone: null },
    ));
    expect(reading.times.map(({ local, offset }) => [local, offset])).toEqual([['2026-11-02T14:33:21', null], ['2026-11-02T20:03:21', '+05:30']]);
    expect(readingOf('audio/wav', undefined, clocks()).state).toBe('NONE');
    expect(readingOf('video/mp4', undefined, undefined).state).toBe('NOT_READ');
  });

  test('says which kinds carry none, which have no reader and which were not read', () => {
    expect(['text/csv', 'application/msword', 'application/pdf'].map((kind) => readingOf(kind, undefined, undefined).state)).toEqual(['NONE', 'ERROR', 'NOT_READ']);
  });
});
