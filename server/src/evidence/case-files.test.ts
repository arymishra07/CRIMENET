import { beforeEach, expect, mock, test } from 'bun:test';

/** 60 pictures, newest first, and one FIR that is older than all of them. */
const pictures = Array.from({ length: 60 }, (_, i) => ({ id: `p${i}`, sourceType: 'PHOTO', firStanding: 'NOT_FORM', detectedMimeType: 'image/jpeg', processingStatus: 'COMPLETED', scanStatus: 'CLEAN' }));
const fir = { ...pictures[0]!, id: 'fir', sourceType: 'FIR', firStanding: 'FORM' };
const findMany = mock(async ({ where, take }: { where: object; take: number }) => ('OR' in where ? [fir] : [...pictures, fir].slice(0, take)));

mock.module('../lib/db.js', () => ({ default: { evidenceFile: { findMany, count: async () => pictures.length } } }));

const { listCaseFiles } = await import('./case-files.js');

beforeEach(() => void findMany.mockClear());

test('says how many files the case holds when it lists only the newest', async () => {
  const { items, firs, total } = await listCaseFiles('case-1');
  expect([items.length, total]).toEqual([50, 60]);
  expect(firs.map(({ id }) => id)).toEqual(['fir']);
});

test('gives more of them when asked, and the FIR only once', async () => {
  const { items, firs, total } = await listCaseFiles('case-1', 500);
  expect([items.length, total, firs.length]).toEqual([60, 60, 1]);
});
