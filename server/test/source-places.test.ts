/**
 * Opening the source of a finding: the viewer knows how many pages the file has, a page outside it
 * is refused, and every value read from the file says where it stands, or that this is not known.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, mock, test } from 'bun:test';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import type { Server } from 'http';
import { noCopies, workingCopies } from './helpers/working-copies.js';

const world = { pageCount: 4 as number | null, mimeType: 'application/pdf' };
let rendered: number[] = [];
let tokens: Array<number | null> = [];

const word = (text: string, x0: number, top: number) => ({ text, x0, top, x1: x0 + 40, bottom: top + 12 });
// What the document service reports for page 4, which is turned by 90 degrees; page 2 is blank.
const layout = [
  { page: 1, width: 612, height: 792, rotation: 0, words: [word('Invoice', 72, 80), word('invoice', 72, 200)] },
  { page: 2, width: 612, height: 792, rotation: 0, words: [] },
  { page: 4, width: 792, height: 612, rotation: 90, words: [word('INR', 300, 90), word('85,000', 345, 90), word('only.', 390, 90)] },
];
const chunks = [{ id: 'c1', page: 1 }, { id: 'c4', page: 4 }, { id: 'c0', page: null }];
const entities = [
  { id: 'e1', label: 'amount', text: '85,000', confidence: 0.9, chunkId: 'c4' },
  { id: 'e2', label: 'person', text: 'invoice', confidence: 0.9, chunkId: 'c1' },
  { id: 'e3', label: 'person', text: 'Someone Else', confidence: 0.9, chunkId: 'c0' },
];

mock.module('../src/middleware/require-auth.middleware.js', () => ({
  requireAuth: (_req: Request, _res: Response, next: NextFunction) => next(),
}));
mock.module('../src/lib/db.js', () => ({
  default: {
    evidenceFile: {
      findUnique: async () => ({
        id: 'ev-1', caseId: 'case-1', scanStatus: 'CLEAN', storageKey: 'k', originalFileName: 'invoice.pdf', sha256Hash: 'a'.repeat(64),
        detectedMimeType: world.mimeType, pageCount: world.pageCount, ledgerTxId: null, artifacts: [], uploadedAt: new Date('2026-12-10T10:00:00Z'), sizeBytes: 10n,
        case: { classification: 'ROUTINE', policeStation: { name: 'S' } },
      }),
    },
    extractedEntity: { findMany: async () => entities },
    caseNarrativeEmbedding: { findMany: async () => chunks },
    evidencePage: { findMany: async () => layout },
    evidenceStageLog: { findFirst: async () => null, findMany: async () => [] },
    storedCopy: noCopies,
    case: { findUnique: async () => ({ id: 'case-1', policeStationId: 'station-1', classification: 'ROUTINE' }) },
    caseAssignment: { findFirst: async () => null },
    breakGlassGrant: { findFirst: async () => null },
    accessGrant: { findFirst: async () => null },
    personCase: { findMany: async () => [] },
    personUnmaskLog: { findMany: async () => [] },
  },
}));
mock.module('../src/evidence/copies/working-copy.js', () => workingCopies());
mock.module('../src/audit/audit.service.js', () => ({
  audit: { record: async () => {}, recordRead: async () => {} },
  logAuditAction: async () => {},
}));
mock.module('../src/access/access-grant.service.js', () => ({
  resolveEvidenceAccess: async () => ({ allowed: true, via: 'case-assignment' }),
}));
mock.module('../src/dlp/network-fence.service.js', () => ({ checkNetworkFence: async () => {} }));
mock.module('../src/dlp/tripwire.service.js', () => ({ checkTripwire: async () => {} }));
mock.module('../src/dlp/watermark.service.js', () => ({
  buildWatermarkText: () => 'w',
  deriveWatermarkId: () => 'id',
  embedInvisibleWatermark: async (buffer: Buffer) => buffer,
  renderTile: async ({ page }: { page: number }) => (rendered.push(page), Buffer.from('png')),
}));
mock.module('../src/dlp/viewer-token.service.js', () => ({
  consumeViewerToken: async () => ({ evidenceFileId: 'ev-1' }),
  issueViewerToken: async ({ totalPages }: { totalPages: number | null }) => (tokens.push(totalPages), { tokenId: 't', totalPages }),
}));

const { evidenceRouter } = await import('../src/routes/evidence.routes.js');
const { errorHandler } = await import('../src/middleware/error-handler.middleware.js');

let server: Server;
let base: string;

beforeAll(async () => {
  const app = express();
  app.use((req, _res, next) => {
    Object.assign(req, { session: { user: { id: 'u1', role: 'SUPERVISOR', policeStationId: 'station-1' } } });
    next();
  });
  app.use('/api/evidence', evidenceRouter);
  app.use(errorHandler);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/evidence/ev-1`;
});
afterAll(() => void server.close());

beforeEach(() => {
  Object.assign(world, { pageCount: 4, mimeType: 'application/pdf' });
  rendered = [];
  tokens = [];
});

async function get(path: string) {
  const res = await fetch(`${base}${path}`);
  const isJson = res.headers.get('content-type')?.includes('json');
  return { status: res.status, body: (isJson ? await res.json() : null) as any };
}

describe('page count', () => {
  test('the viewer session gives the count of the original', async () => {
    expect((await get('/viewer-session')).body.data.totalPages).toBe(4);
    expect(tokens).toEqual([4]);
  });

  test('an old file has an unknown count, not one page, and its pages can still be asked for', async () => {
    world.pageCount = null;
    expect((await get('/viewer-session')).body.data.totalPages).toBeNull();
    expect((await get('/tile/3?token=t')).status).toBe(200);
    expect(rendered).toEqual([3]);
  });

  test('a photograph is one page', async () => {
    Object.assign(world, { mimeType: 'image/png', pageCount: null });
    expect((await get('/viewer-session')).body.data.totalPages).toBe(1);
    expect((await get('/tile/2?token=t')).status).toBe(404);
  });
});

describe('a page outside the file', () => {
  test('is refused by name, and nothing is drawn', async () => {
    const past = await get('/tile/5?token=t');
    expect(past.status).toBe(404);
    expect(past.body.message).toBe('This file has 4 pages. There is no page 5.');
    for (const page of ['0', 'abc', '2.5', '-1']) expect((await get(`/tile/${page}?token=t`)).status).toBe(400);
    expect(rendered).toEqual([]);
    expect((await get('/tile/4?token=t')).status).toBe(200);
  });
});

describe('the place of a value read from the file', () => {
  const places = async () => {
    const { body } = await get('');
    return Object.fromEntries(body.data.entities.map((e: any) => [e.id, e.locator]));
  };
  const original = { evidenceFileId: 'ev-1', sha256: 'a'.repeat(64) };

  test('is the physical page and the rectangle, on the page as shown', async () => {
    expect((await places()).e1).toEqual({
      ...original, kind: 'page', page: 4,
      rect: [345, 90, 385, 102], pageWidth: 792, pageHeight: 612, rotation: 90, units: 'pt', origin: 'top-left',
    });
  });

  test('has no rectangle when the words stand in two places, and no locator without a page', async () => {
    const found = await places();
    expect(found.e2).toEqual({ ...original, kind: 'page', page: 1, rect: null });
    expect(found.e3).toBeNull();
  });

  test('is not given for a text file, whose pages the reader does not know', async () => {
    world.mimeType = 'text/plain';
    expect((await places()).e1).toBeNull();
  });
});
