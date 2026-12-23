/** What is stored when a PDF is read, what the file view is told about it, and the case that comes of it. */
import { beforeEach, describe, expect, mock, test } from 'bun:test';

const readings = await Bun.file(new URL('./fixtures/fir-readings.json', import.meta.url)).json();
let stored: any[] = [];
let fields: any = {};
let answer: any = readings;
const audited: any[] = [];
const accessAsked: any[] = [];

mock.module('../src/env.js', () => ({
  env: { DOCUMENT_ANALYSIS_SERVICE_URL: 'http://127.0.0.1:9', INTERNAL_SERVICE_KEY: 'test-key' },
}));
mock.module('../src/lib/db.js', () => ({
  default: {
    evidenceFile: { update: async () => {} },
    evidencePage: {
      deleteMany: async () => void (stored = []),
      createMany: async ({ data }: any) => void (stored = data),
      upsert: async ({ create }: any) => void (stored = [create]),
      findMany: async () => JSON.parse(JSON.stringify(stored)),
    },
    caseNarrativeEmbedding: { findFirst: async () => ({ recognizedFields: fields }) },
    policeStation: { findUnique: async () => ({ id: 'station-1' }) },
  },
}));
mock.module('../src/utils/artifact.js', () => ({ createAndAnchorArtifact: async () => ({}) }));
mock.module('../src/repositories/case.repository.js', () => ({ caseRepository: { create: async (data: any) => ({ id: 'case-9', ...data }) } }));
mock.module('../src/audit/audit.service.js', () => ({ logAuditAction: async (entry: any) => void audited.push(entry), audit: {} }));
mock.module('../src/graph/request-projection.js', () => ({ requestZoneRefresh: async () => {}, requestGraphProjection: async () => {} }));
mock.module('../src/access/access-grant.service.js', () => ({
  resolveEvidenceAccess: async (_user: any, id: string) => {
    accessAsked.push(id);
    if (id === 'hidden') throw Object.assign(new Error('no access'), { statusCode: 403 });
    return { allowed: true, via: 'case-assignment' };
  },
}));
globalThis.fetch = (async () => Response.json(answer)) as unknown as typeof fetch;

const { rawChunk } = await import('../src/parsers/index.js');
const { readTextCheck } = await import('../src/evidence/text-check.js');
const { createCase } = await import('../src/controllers/case.controller.js');

const read = async (mimeType = 'application/pdf') => {
  const chunks = await rawChunk({ buffer: Buffer.from('%PDF-1.4'), fileName: 'fir', mimeType, sourceId: 'ev-1' });
  fields = chunks[0]!.metadata.recognizedFields;
  return (await readTextCheck('ev-1'))!;
};

beforeEach(() => {
  answer = readings;
  stored = [];
  audited.length = accessAsked.length = 0;
});

describe('the comparison of a file', () => {
  test('is stored with each page and shows both readings of a value in dispute', async () => {
    const check = await read();
    expect(check.pages).toEqual([{ page: 1, notCompared: null }, { page: 2, notCompared: null }]);
    expect(check.different).toMatchObject([{ field: 'firNumber', file: '0043', picture: '0042', page: 1 }]);
    expect(check.oneOnly.map((v) => [v.page, v.picture])).toEqual([[2, '40,000'], [2, '00912345678012']]);
    expect(check.notListed).toBe(0);
    expect(stored[0].words.length).toBeGreaterThan(100);
  });

  test('offers a new case only what is not in dispute, and names what is missing', async () => {
    const { fir } = await read();
    const offered = Object.fromEntries(fir!.fields.map((f) => [f.name, f.value]));
    expect(offered).toMatchObject({ firNumber: null, year: '2025', policeStation: 'नमूनापुर', actsAndSections: 'भारतीय न्याय संहिता (बी एन एस), 2023 303(2)' });
    expect(fir!.fields.find((f) => f.name === 'registeredAt')!.localTime).toBe('2025-02-05T18:30');
    expect(fir!.fields.find((f) => f.name === 'receivedAt')!.localTime).toBe('2025-02-05T18:10');
    expect(fir!.missing).toEqual(['accusedParticulars']);
    expect(fir!.narrative).toContain('सेवा में, थाना प्रभारी');
  });

  test('says which pages ran out of time', async () => {
    answer = structuredClone(readings);
    Object.assign(answer.pages[0], { pictureReading: null, notCompared: 'time' });
    const check = await read();
    expect(check.pages[0]).toEqual({ page: 1, notCompared: 'time' });
    expect(check.different).toEqual([]);
    expect(check.fir!.fields.every((f) => f.page !== 1 || f.status === 'not_compared')).toBe(true);
  });

  test('is not known for a file read before, and a letter that is no police report has no draft', async () => {
    answer = structuredClone(readings);
    answer.pages.forEach((page: any) => delete page.fileReading);
    await rawChunk({ buffer: Buffer.from('%PDF-1.4'), fileName: 'old', mimeType: 'application/pdf', sourceId: 'ev-1' });
    expect(await readTextCheck('ev-1')).toBeNull();
    answer = structuredClone(readings);
    answer.pages.shift();
    Object.assign(answer, { totalPages: 1 }).pages[0].pageNumber = 1;
    expect((await read()).fir).toBeNull();
  });

  test('of a photographed page has one reading, with a place for each word', async () => {
    const { pictureReading, width, height } = readings.pages[0];
    answer = { totalPages: 1, pages: [{ pageNumber: 1, text: pictureReading.text, confidence: 0.9, width, height, words: pictureReading.words,
      fileReading: { text: '', tables: [], words: [] }, pictureReading, notCompared: 'no_text' }] };
    const check = await read('image/png');
    expect(check.pages).toEqual([{ page: 1, notCompared: 'no_text' }]);
    expect(check.fir!.fields.find((f) => f.name === 'firNumber')).toMatchObject({ status: 'picture_only', value: '0042' });
    expect([check.different, check.oneOnly]).toEqual([[], []]);
    expect(stored[0]).toMatchObject({ evidenceFileId: 'ev-1', page: 1, width: 595 });
  });

  test('says how far a page was turned to be read, in a PDF and in a photograph', async () => {
    const { pictureReading, width, height } = readings.pages[0];
    const turned = { pageNumber: 1, text: pictureReading.text, confidence: 0.9, width: height, height: width, words: pictureReading.words, turned: 90, rotation: 90,
      fileReading: { text: '', tables: [], words: [] }, pictureReading, notCompared: 'no_text' };
    for (const mimeType of ['image/png', 'application/pdf']) {
      answer = { totalPages: 1, pages: [structuredClone(turned)] };
      expect((await read(mimeType)).pages).toEqual([{ page: 1, notCompared: 'no_text', turned: 90 }]);
      expect(stored[0]).toMatchObject({ width: height, height: width, rotation: 90, textCheck: { turned: 90 } });
    }
  });

  test('says of a scan nobody can make out that it is unreadable, and offers no text of it', async () => {
    const nothing = { text: '', tables: [], words: [] };
    answer = structuredClone(readings);
    answer.pages[1] = { pageNumber: 2, text: '', tables: [], confidence: null, width: 595, height: 842, words: [], fileReading: nothing, pictureReading: null, notCompared: 'unreadable' };
    const check = await read();
    expect(check.pages).toEqual([{ page: 1, notCompared: null }, { page: 2, notCompared: 'unreadable' }]);
    expect(check.fir!.unread).toEqual([2]);
  });
});

describe('a case registered with values from a file', () => {
  const body = {
    firNumber: '0042', firYear: 2025, policeStationId: 'station-1', offenseType: 'Theft', narrative: 'n',
    occurredAt: '2025-02-04T15:30:00.000Z', registeredAt: '2025-02-05T13:00:00.000Z',
  };
  const confirmed = ['firNumber', 'firYear', 'policeStationId', 'occurredAt', 'registeredAt', 'offenceSectionIds', 'narrative'];
  const send = (extra: object) => {
    const res: any = { status: () => res, json: (sent: any) => sent };
    return createCase({ body: { ...body, ...extra }, session: { user: { id: 'u1', role: 'SUPERVISOR' } } } as any, res);
  };

  test('is refused until every value has been read back', async () => {
    await expect(send({ readBack: { evidenceFileId: 'ev-1', confirmed: confirmed.slice(1) } })).rejects.toThrow('read back');
    expect(audited).toEqual([]);
  });

  test('records which file they came from, and asks for access to it', async () => {
    await send({ readBack: { evidenceFileId: 'ev-1', confirmed } });
    expect(accessAsked).toEqual(['ev-1']);
    expect(audited).toMatchObject([{ action: 'CASE_CREATE', metadata: { readFromEvidenceId: 'ev-1', confirmed } }]);
    await expect(send({ readBack: { evidenceFileId: 'hidden', confirmed } })).rejects.toThrow('no access');
    expect(audited).toHaveLength(1);
  });

  test('typed by hand needs none of this', async () => {
    await send({});
    expect(accessAsked).toEqual([]);
    expect(audited[0].metadata).toBeUndefined();
  });
});
