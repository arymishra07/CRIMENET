/**
 * A picture leaves only with its mark in it; of a file that cannot hold one only the redacted text
 * goes out, never the original; a trace that could not run never reads as "no mark found".
 */
import { afterAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import { fakeSession } from './helpers/http.js';
import { noStore, workingCopies } from './helpers/working-copies.js';

const SECRET = 'a-test-value-long-enough';
const VALID: Record<string, string> = {
  DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
  BETTER_AUTH_SECRET: SECRET,
  BETTER_AUTH_URL: 'http://localhost:4000',
  GOOGLE_CLIENT_ID: 'id',
  GOOGLE_CLIENT_SECRET: SECRET,
  ALLOWED_GOOGLE_WORKSPACE_DOMAIN: 'example.org',
  PINECONE_API_KEY: SECRET,
  PINECONE_INDEX_NAME: 'idx',
  INTERNAL_SERVICE_KEY: SECRET,
  LLM_API_KEY: SECRET,
  S3_ENDPOINT: 'http://localhost:9000',
  S3_BUCKET: 'b',
  S3_ACCESS_KEY_ID: 'a',
  S3_SECRET_ACCESS_KEY: SECRET,
  GATEWAY_SECRET_TOKEN: SECRET,
};

let session = fakeSession({ id: 'sup-1', role: 'SUPERVISOR', policeStationId: 'station-1' });
let file = { originalFileName: 'scene.jpg', detectedMimeType: 'image/jpeg' };
/** What the document service does: an HTTP status, or 'down' when it cannot be reached. */
let service: number | 'down' = 200;
let asked: string[] = [];
let receipts: any[] = [];
let audits: any[] = [];
const record = async (event: any) => void audits.push(event);

const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: any, init?: any) => {
  const url = String(input);
  // The app under test has the same path, under /api.
  if (!url.includes('/watermark/') || url.includes('/api/')) return realFetch(input, init);
  asked.push(url.split('/watermark/')[1]!);
  if (service === 'down') throw new Error('connection refused');
  if (service !== 200) return new Response('{"detail":"no"}', { status: service });
  return url.endsWith('/trace')
    ? Response.json({ payload: 'abcdef0123456789', confidence: 1 })
    : new Response('marked png', { headers: { 'content-type': 'image/png' } });
}) as typeof fetch;

mock.module('../src/lib/auth.js', () => ({ auth: { api: { getSession: async () => session } } }));
mock.module('../src/audit/audit.service.js', () => ({ audit: { record, recordRead: record }, logAuditAction: record }));
mock.module('../src/lib/db.js', () => ({
  default: {
    personCase: { findMany: async () => [{ personId: 'p1', role: 'VICTIM', sensitivity: 'VICTIM_SEXUAL_OFFENCE', person: { fullName: 'original', aliases: [], isMinor: false, caseLinks: [] } }] },
    personNameReading: { findMany: async () => [] },
    ownership: { findMany: async () => [] },
    evidencePage: { findMany: async () => [] },
    evidenceFile: {
      findUnique: async () => ({
        id: 'ev-1',
        caseId: 'case-1',
        storageKey: 'cases/case-1/evidence/ev-1/original',
        sizeBytes: 100n,
        scanStatus: 'CLEAN',
        case: { classification: 'ROUTINE' },
        ...file,
      }),
    },
    downloadBudget: {
      updateMany: async () => ({ count: 0 }),
      upsert: async () => ({ filesCount: 0, bytesCount: 0n, alertRaised: false }),
    },
    downloadReceipt: {
      create: async ({ data }: any) => (receipts.push(data), { id: 'receipt-1', ...data }),
      update: async () => ({}),
    },
  },
}));
mock.module('../src/access/access-grant.service.js', () => ({
  resolveEvidenceAccess: async () => ({ allowed: true, via: 'case-assignment' }),
}));
mock.module('../src/evidence/copies/working-copy.js', () => workingCopies(() => Buffer.from('the original bytes')));
mock.module('../src/storage/object-store.js', () => ({
  ...noStore,
  uploadStream: async () => {},
  downloadStream: async () => null,
}));
mock.module('../src/dlp/network-fence.service.js', () => ({
  checkNetworkFence: async () => {},
  registerDevice: async () => 'd',
  listDevices: async () => [],
  removeDevice: async () => {},
}));
mock.module('../src/dlp/tripwire.service.js', () => ({
  checkTripwire: async () => {},
  createTripwire: async () => ({}),
  deactivateTripwire: async () => {},
  getTripwireStats: async () => ({}),
}));
mock.module('../src/ledger/ledger-client.service.js', () => ({ anchorOnLedger: async () => null }));

const { env } = await import('../src/env.js');
const { parseEnv } = await import('../src/env.js');
const { deriveWatermarkId } = await import('../src/dlp/watermark.service.js');
const { serve } = await import('./helpers/http.js');
const { evidenceRouter } = await import('../src/routes/evidence.routes.js');
const { watermarkRouter } = await import('../src/routes/dlp.routes.js');
const server = serve([['/api/evidence', evidenceRouter], ['/api/watermark', watermarkRouter]]);
afterAll(() => {
  server.close();
  globalThis.fetch = realFetch;
});

const download = () => fetch(`${server.url}/api/evidence/ev-1/download-working-copy`);
const settled = () => new Promise((resolve) => setTimeout(resolve, 20));

beforeEach(() => {
  session = fakeSession({ id: 'sup-1', role: 'SUPERVISOR', policeStationId: 'station-1' });
  file = { originalFileName: 'scene.jpg', detectedMimeType: 'image/jpeg' };
  service = 200;
  asked = [];
  receipts = [];
  audits = [];
});

describe('downloading a picture', () => {
  it('sends the marked copy as a PNG', async () => {
    const res = await download();
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(res.headers.get('content-disposition')).toContain('scene.png');
    expect(res.headers.get('x-watermark-id')).toHaveLength(8);
    expect(await res.text()).toBe('marked png');
    expect(receipts[0].watermarkId).toHaveLength(64);
  });

  it.each([
    ['the service cannot mark it just now', 503, 503],
    ['the service is unreachable', 'down' as const, 503],
    ['the picture cannot hold a mark', 422, 422],
  ])('delivers nothing when %s', async (_why, answer, status) => {
    service = answer as number | 'down';
    const res = await download();
    expect(res.status).toBe(status);
    expect(await res.text()).not.toContain('original bytes');
    expect(receipts).toEqual([]);
    await settled();
    expect(audits.map((a) => [a.action, a.outcome, a.resourceId, a.metadata.delivered])).toEqual([
      ['EVIDENCE_DOWNLOAD', 'ERROR', 'ev-1', false],
    ]);
  });
});

describe('downloading a file that cannot carry a mark', () => {
  it('sends the redacted text, not the original, and claims no watermark', async () => {
    file = { originalFileName: 'statement.txt', detectedMimeType: 'text/plain' };
    const res = await download();
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('the [Protected person 1] bytes');
    expect(res.headers.get('content-type')).toContain('text/plain');
    expect(res.headers.get('x-watermark')).toBe('none');
    expect(res.headers.get('x-watermark-id')).toBeNull();
    expect(asked).toEqual([]);
    expect(receipts[0].watermarkId).toBeNull();
    const receipt = audits.find((a) => a.action === 'DOWNLOAD_RECEIPT');
    expect(receipt.caseId).toBe('case-1');
    expect(receipt.metadata.watermarked).toBe(false);
    expect(receipt.metadata.watermarkId).toBeUndefined();
  });
});

describe('downloading a file that cannot be redacted without doubt', () => {
  it.each(['application/pdf', 'audio/mpeg', 'application/msword'])('sends nothing of %s and names the way to the original', async (detectedMimeType) => {
    file = { originalFileName: 'statement', detectedMimeType };
    const res = await download();
    expect(res.status).toBe(409);
    expect(((await res.json()) as any).message).toContain('The original has its own download');
    expect(receipts).toEqual([]);
  });
});

describe('tracing a copy', () => {
  const trace = () => {
    session = fakeSession({ id: 'aud-1', role: 'AUDIT_LOGGER' });
    return fetch(`${server.url}/api/watermark/trace`, {
      method: 'POST',
      headers: { 'content-type': 'image/png' },
      body: 'picture',
    });
  };

  it('returns what was read from the picture', async () => {
    const res = await trace();
    expect(res.status).toBe(200);
    expect(((await res.json()) as any).data).toEqual({ payload: 'abcdef0123456789', confidence: 1 });
  });

  it('says it is not available rather than that there is no mark', async () => {
    service = 503;
    const res = await trace();
    expect(res.status).toBe(503);
    const body = (await res.json()) as any;
    expect(body.message).toContain('not available');
    expect(body.data).toBeUndefined();
  });
});

describe('the watermark secret', () => {
  it('has no built-in fallback', () => {
    const configured = env.WATERMARK_HMAC_SECRET;
    env.WATERMARK_HMAC_SECRET = undefined;
    try {
      expect(() => deriveWatermarkId({ userId: 'u', sessionId: 's', evidenceFileId: 'e' })).toThrow('WATERMARK_HMAC_SECRET');
    } finally {
      env.WATERMARK_HMAC_SECRET = configured;
    }
  });

  it('may not be a local placeholder in production', () => {
    const result = parseEnv({
      ...VALID,
      NODE_ENV: 'production',
      INNGEST_EVENT_KEY: 'k',
      INNGEST_SIGNING_KEY: 'k',
      WATERMARK_HMAC_SECRET: 'dev-only-watermark-placeholder',
    });
    expect(result.success).toBeFalse();
    if (!result.success) expect(result.error.issues.some((i) => i.path[0] === 'WATERMARK_HMAC_SECRET')).toBeTrue();
  });
});
