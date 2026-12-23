/** The signature check of a stored PDF: which bytes go, what is kept, and that a failure is never "unsigned". */
import { afterAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import { createHash } from 'node:crypto';
import { fakeSession, serve } from '../../test/helpers/http.js';
import { noCopies, otherBytes, workingCopies } from '../../test/helpers/working-copies.js';
import { nobodyProtected } from '../../test/helpers/nobody-protected.js';

const realEnv = (await import('../env.js')).env;
const settings: Record<string, unknown> = { DOCUMENT_ANALYSIS_SERVICE_URL: 'http://127.0.0.1:9' };
mock.module('../env.js', () => ({ env: new Proxy(realEnv, { get: (env, key) => (key in settings ? settings[key as string] : env[key as keyof typeof env]) }) }));

const BYTES = Buffer.from('%PDF-1.7 made up');
const sha256 = createHash('sha256').update(BYTES).digest('hex');
let file: Record<string, any>;
let stored: Buffer;
let rows: Array<Record<string, any>> = [];
let sent: Array<{ url: string; bytes: Buffer }> = [];
let reply: () => Response;
let via: 'case-assignment' | 'access-grant' = 'case-assignment';

mock.module('../lib/db.js', () => ({
  default: {
    evidenceFile: { findUnique: async () => file },
    storedCopy: noCopies,
    extractedEntity: { findMany: async () => [] },
    evidencePage: { findMany: async () => [] },
    case: { findUnique: async () => ({ id: 'case-1', policeStationId: 'ps-1', classification: 'ROUTINE' }) },
    caseAssignment: { findFirst: async () => ({ role: 'INVESTIGATOR' }) },
    breakGlassGrant: { findFirst: async () => null },
    ...nobodyProtected,
    evidenceStageLog: {
      create: async ({ data }: any) => {
        const row = { id: `row-${rows.length}`, error: null, metrics: null, finishedAt: null, ...data };
        rows.push(row);
        return row;
      },
      update: async ({ where, data }: any) => Object.assign(rows.find((row) => row.id === where.id)!, data),
      findFirst: async ({ where }: any) => rows.filter((row) => row.stage === where.stage).at(-1) ?? null,
      findMany: async ({ omit }: any) => rows.map((row) => (omit?.metrics ? { ...row, metrics: undefined } : row)),
    },
  },
}));
// Bytes that are not those received never leave the working copy: test/integration/stored-copies.test.ts.
mock.module('./copies/working-copy.js', () => workingCopies(() => (stored === BYTES ? stored : otherBytes())));
mock.module('../access/access-grant.service.js', () => ({ resolveEvidenceAccess: async () => ({ allowed: true, via }) }));
mock.module('../lib/auth.js', () => ({ auth: { api: { getSession: async () => fakeSession({ id: 'insp-1', role: 'INSPECTOR', policeStationId: 'ps-1' }) } } }));
mock.module('../audit/audit.service.js', () => ({ audit: { record: async () => {}, recordRead: async () => {} }, logAuditAction: async () => {} }));

const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
  if (!String(url).endsWith('/pdf-signatures')) return realFetch(url, init);
  const body = (init!.body as FormData).get('file') as Blob;
  sent.push({ url: String(url), bytes: Buffer.from(await body.arrayBuffer()) });
  return reply();
}) as typeof fetch;

const { checkSignaturesStep, latestSignatureCheck, signaturesNow } = await import('./pdf-signatures.js');
const { evidenceRouter } = await import('../routes/evidence.routes.js');
const app = serve([['/api/evidence', evidenceRouter]]);
afterAll(() => {
  globalThis.fetch = realFetch;
  return app.close();
});

const step = { run: async (_name: string, run: () => Promise<unknown>) => run() };
const check = () => checkSignaturesStep({ step, evidenceFileId: 'ev-1' });
const latest = () => latestSignatureCheck({ id: 'ev-1', detectedMimeType: file.detectedMimeType });

const signature = {
  field: 'Signature1', kind: 'SIGNATURE', problem: null,
  coverage: { state: 'WHOLE_FILE', signedBytes: 900, bytesAfter: 0, laterUpdates: 0 },
  bytes: 'INTACT',
  trust: { state: 'UNKNOWN_ISSUER', anchor: null },
  revocation: { state: 'NOT_CHECKED', revokedAt: null },
  changes: { state: 'NONE', kind: null },
  time: { claimed: '2026-12-01T10:00:00+05:30', timestamp: 'NONE', timestampAt: null },
  signer: {
    name: 'TEST SIGNER - NOT REAL', organisation: 'Test Office', issuer: 'TEST ISSUER - NOT REAL', serial: '1f',
    certificateSha256: 'ab'.repeat(32), validFrom: '2025-01-01T00:00:00+00:00', validTo: '2027-01-01T00:00:00+00:00', authority: 'NOT_ESTABLISHED',
  },
};
const report = (over: object = {}) => ({
  tool: 'pyHanko', toolVersion: '0.38.2 (certvalidator 0.33.1)', sha256,
  trustData: { certificates: 0, revocationLists: 0, sha256: null }, looseSignatureData: false, signatures: [signature], ...over,
});
const answer = (body: unknown, status = 200) => () => new Response(JSON.stringify(body), { status });

beforeEach(() => {
  file = {
    id: 'ev-1', caseId: 'case-1', storageKey: 'k', sha256Hash: sha256, detectedMimeType: 'application/pdf', originalFileName: 'a.pdf', sizeBytes: 9n, uploadedAt: new Date(0), uploadedById: null,
    scanStatus: 'CLEAN', processingStatus: 'COMPLETED', sourceType: null, firStanding: 'NOT_FORM', processingError: null, ledgerTxId: null, artifacts: [],
  };
  stored = BYTES;
  rows = [];
  sent = [];
  via = 'case-assignment';
  settings.DOCUMENT_ANALYSIS_SERVICE_URL = 'http://127.0.0.1:9';
  reply = answer(report());
});

describe('the signature check of a stored PDF', () => {
  it('sends the original bytes and keeps the answers with the version of the tool', async () => {
    await check();
    expect(sent).toHaveLength(1);
    expect(sent[0]!.bytes.equals(BYTES)).toBe(true);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ evidenceFileId: 'ev-1', stage: 'PDF_SIGNATURES', status: 'COMPLETED', error: null });
    expect(rows[0]!.metrics).toEqual(report());
    expect(await latest()).toMatchObject({ state: 'CHECKED', error: null, report: report() });
  });

  it('says a file is unsigned only after a check that worked', async () => {
    expect(await latest()).toMatchObject({ state: 'NOT_CHECKED', report: null });
    reply = answer(report({ signatures: [] }));
    await check();
    expect(await latest()).toMatchObject({ state: 'CHECKED', report: { signatures: [] } });
  });

  it.each([
    ['a damaged file', 422, 'The file is damaged'],
    ['a file over the limit', 413, 'The file is larger'],
  ])('keeps %s as an error, and does not hold up the reading of the text', async (_what, status, detail) => {
    reply = answer({ detail }, status);
    await check();
    expect(rows.map((row) => [row.status, row.error])).toEqual([['ERROR', detail]]);
    expect(await latest()).toMatchObject({ state: 'ERROR', error: detail, report: null });
  });

  it.each([
    ['times out', () => new Response(JSON.stringify({ detail: 'The signature check took too long' }), { status: 504 })],
    ['breaks', () => new Response('<html>', { status: 500 })],
    ['cannot be reached', () => { throw new TypeError('connection refused at 10.0.0.1'); }],
  ])('is tried again when the service %s, and ends as an error', async (_what, fail) => {
    reply = fail;
    let tries = 0;
    // The job runner repeats a step that throws, and hands the error on after the last try.
    const retrying = {
      run: async (_name: string, run: () => Promise<unknown>) => {
        for (;;) {
          try {
            return await run();
          } catch (error) {
            if (++tries === 3) throw error;
          }
        }
      },
    };
    await checkSignaturesStep({ step: retrying, evidenceFileId: 'ev-1' });
    expect(tries).toBe(3);
    expect(rows.every((row) => row.status === 'ERROR')).toBe(true);
    expect((await latest())!.state).toBe('ERROR');
    expect(JSON.stringify(rows)).not.toContain('10.0.0.1');
  });

  it('does not check stored bytes that no longer match the fingerprint', async () => {
    stored = Buffer.from('%PDF-1.7 other bytes');
    await check();
    expect(sent).toHaveLength(0);
    expect(rows[0]).toMatchObject({ status: 'ERROR', metrics: null });
    expect(rows[0]!.error).toContain('fingerprint');
  });

  it('refuses an answer about other bytes, and one it does not understand', async () => {
    reply = answer(report({ sha256: 'cd'.repeat(32) }));
    await check();
    reply = answer({ signatures: [] });
    await check();
    reply = answer(report({ signatures: [{ ...signature, bytes: 'GENUINE' }] }));
    await check();
    expect(rows.map((row) => row.status)).toEqual(['ERROR', 'ERROR', 'ERROR']);
    expect(await latest()).toMatchObject({ state: 'ERROR', report: null });
  });

  it('keeps what is known when one of two signatures could not be checked, and still counts as an error', async () => {
    const unknown = {
      field: 'Signature2', kind: 'SIGNATURE', problem: 'UNSUPPORTED', coverage: null, bytes: 'NOT_CHECKED', trust: { state: 'NOT_CHECKED', anchor: null },
      revocation: { state: 'NOT_CHECKED', revokedAt: null }, changes: { state: 'NOT_DETERMINED', kind: null }, time: null, signer: null,
    };
    reply = answer(report({ signatures: [signature, unknown] }));
    await check();
    expect(rows[0]).toMatchObject({ status: 'ERROR', error: '1 of 2 signatures could not be checked' });
    expect((await latest())!.report!.signatures).toHaveLength(2);
  });

  it('leaves other kinds of file alone', async () => {
    file.detectedMimeType = 'text/plain';
    await check();
    expect([rows.length, sent.length]).toEqual([0, 0]);
    expect(await latest()).toBeNull();
  });

  it('says what is missing when the document service is not set up', async () => {
    settings.DOCUMENT_ANALYSIS_SERVICE_URL = undefined;
    await check();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: 'ERROR', metrics: null });
  });
});

describe('a check made at this moment', () => {
  const now = () => signaturesNow(file as Parameters<typeof signaturesNow>[0]);

  it('gives the answer and keeps no step', async () => {
    expect((await now())!.signatures).toHaveLength(1);
    expect(rows).toEqual([]);
  });

  it('gives nothing when the service is away, refuses, or the stored bytes are others', async () => {
    reply = () => { throw new Error('connection refused'); };
    expect(await now()).toBeNull();
    reply = () => Response.json({ detail: 'No' }, { status: 400 });
    expect(await now()).toBeNull();
    stored = Buffer.from('other bytes');
    expect(await now()).toBeNull();
  });

  it('finds no signatures in a file that is no PDF, without asking', async () => {
    file.detectedMimeType = 'text/plain';
    expect((await now())!.signatures).toEqual([]);
    expect(sent).toEqual([]);
  });
});

describe('who sees the answers', () => {
  const detail = async () => ((await (await realFetch(`${app.url}/api/evidence/ev-1`)).json()) as any).data;

  it('an officer of the case, in the file details; the list of steps carries none of it', async () => {
    await check();
    expect((await detail()).signatureCheck).toMatchObject({ state: 'CHECKED', report: { signatures: [{ bytes: 'INTACT' }] } });
    const steps = await (await realFetch(`${app.url}/api/evidence/ev-1/timeline`)).text();
    expect(steps).toContain('PDF_SIGNATURES');
    expect(steps).not.toContain('TEST SIGNER');
  });

  it('the list of steps says how many pages are read', async () => {
    await check();
    rows.push({ id: 'row-pages', stage: 'READ_PAGES', status: 'RUNNING', metrics: { done: 120, total: 400 }, error: null, finishedAt: null });
    const { timeline } = ((await (await realFetch(`${app.url}/api/evidence/ev-1/timeline`)).json()) as any).data;
    expect(timeline.map((entry: any) => [entry.stage, entry.progress])).toEqual([['PDF_SIGNATURES', null], ['READ_PAGES', { done: 120, total: 400 }]]);
    expect(timeline[1]).not.toHaveProperty('metrics');
  });

  it('not somebody who was only granted a look at the pages', async () => {
    await check();
    via = 'access-grant';
    expect(await detail()).not.toHaveProperty('signatureCheck');
  });
});
