/** A file nobody has scanned is never clean, and is kept shut until a scan has cleared it. */
import { afterAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import { createHash } from 'node:crypto';
import { PassThrough, Readable } from 'node:stream';
import { fakeSession, serve } from '../../test/helpers/http.js';

const settings: Record<string, unknown> = {};
const realEnv = (await import('../env.js')).env;
mock.module('../env.js', () => ({ env: new Proxy(realEnv, { get: (env, key) => (key in settings ? settings[key as string] : env[key as keyof typeof env]) }) }));

const BYTES = Buffer.from('a,b\n1,2\n');
const sha256 = createHash('sha256').update(BYTES).digest('hex');
import { noCopies, noStore, workingCopies } from '../../test/helpers/working-copies.js';
import { nobodyProtected } from '../../test/helpers/nobody-protected.js';

let file: Record<string, any> | null = null;
let queued: Array<Record<string, any>> = [];
let opened = 0;
let stages: Array<Record<string, any>> = [];
const audits: Array<Record<string, any>> = [];
let storedBytes = BYTES;

/** The part of Prisma's `where` that the scan code uses. */
function matches(row: Record<string, any>, where: Record<string, any>): boolean {
  return Object.entries(where).every(([key, want]) => {
    if (key === 'OR') return (want as object[]).some((w) => matches(row, w as Record<string, any>));
    const have = row[key] ?? null;
    if (want === null || typeof want !== 'object') return have === want;
    if ('in' in want) return want.in.includes(have);
    if ('not' in want) return have !== null && have !== want.not;
    return true;
  });
}
const db: Record<string, any> = {
  evidenceFile: {
    findUnique: async ({ where }: any) => (file && (!where.id || where.id === file.id) ? { case: { classification: 'ROUTINE' }, ...file } : null),
    findUniqueOrThrow: async () => ({ ...file }),
    findMany: async ({ where }: any) => (file && matches(file, where) ? [{ id: file.id }] : []),
    create: async ({ data }: any) => ({ ...(file = { isTripwire: false, ...data }) }),
    update: async ({ data }: any) => ({ ...Object.assign(file!, data) }),
    updateMany: async ({ where, data }: any) => {
      if (!file || !matches(file, where)) return { count: 0 };
      Object.assign(file, data);
      return { count: 1 };
    },
  },
  outboxEvent: {
    create: async ({ data }: any) => void queued.push(data),
    findFirst: async () => queued[0] ?? null,
  },
  evidenceStageLog: { create: async ({ data }: any) => void stages.push(data) },
  storedCopy: noCopies,
  case: { findUnique: async () => ({ id: 'case-1', policeStationId: 'ps-1', classification: 'ROUTINE' }) },
  caseAssignment: { findFirst: async () => ({ role: 'INVESTIGATOR' }) },
  breakGlassGrant: { findFirst: async () => null },
  ...nobodyProtected,
};
db.$transaction = async (run: (tx: unknown) => unknown) => run(db);
mock.module('../lib/db.js', () => ({ default: db }));
mock.module('../lib/auth.js', () => ({ auth: { api: { getSession: async () => fakeSession({ id: 'insp-1', role: 'INSPECTOR', policeStationId: 'ps-1' }) } } }));
const open = async () => (opened++, storedBytes);
mock.module('./copies/working-copy.js', () => workingCopies(open));
mock.module('../storage/object-store.js', () => ({
  ...noStore,
  uploadStream: async (key: string, body: Readable) => {
    for await (const _ of body) void _;
    return key;
  },
  downloadStream: async () => Readable.from([await open()]),
  downloadAsBuffer: open,
}));
const record = async (event: Record<string, unknown>) => void audits.push(event);
mock.module('../audit/audit.service.js', () => ({ audit: { record, recordRead: record }, logAuditAction: record }));
mock.module('../access/access-grant.service.js', () => ({ resolveEvidenceAccess: async () => ({ allowed: true, via: 'case-assignment' }) }));
mock.module('../dlp/network-fence.service.js', () => ({ checkNetworkFence: async () => {} }));
mock.module('../dlp/tripwire.service.js', () => ({ checkTripwire: async () => {} }));
mock.module('../dlp/download-budget.service.js', () => ({ checkBudget: async () => ({ stepUpRequired: false }), recordDownload: async () => {} }));
mock.module('../dlp/viewer-token.service.js', () => ({
  issueViewerToken: async () => ({ tokenId: 't' }),
  consumeViewerToken: async () => ({ evidenceFileId: 'ev-1' }),
}));
mock.module('../dlp/watermark.service.js', () => ({ buildWatermarkText: () => 'w', renderTile: async () => (opened++, Buffer.from('png')) }));
mock.module('../dlp/working-copy.service.js', () => ({
  buildWorkingCopy: async () => (opened++, { bytes: BYTES, fileName: 'a.csv', mimeType: 'text/csv', watermarkId: null }),
}));

/** What the stand-in scanner says next. The real conversation is tested in virus-scan.test.ts. */
let verdicts: Array<Record<string, unknown>> = [];
mock.module('./virus-scan.js', () => ({
  NOT_SCANNED: { state: 'SCAN_UNAVAILABLE', engine: null },
  startVirusScan: () => ({ write: async () => {}, end() {}, abort() {}, result: Promise.resolve(verdicts.shift()) }),
}));
const CLEAN = { state: 'CLEAN', engine: 'clamav' };
const FOUND = { state: 'QUARANTINED', engine: 'clamav', details: 'stream: Sample FOUND' };
const AWAY = { state: 'SCAN_UNAVAILABLE', engine: null, details: 'The virus scanner is not reachable' };

const { ingest } = await import('./evidence-intake.service.js');
const { evidenceRouter } = await import('../routes/evidence.routes.js');
const { filesToRescan } = await import('./rescan.service.js');
const { processEvidence } = await import('../inngest/functions/process-evidence.js');
const server = serve([['/api/evidence', evidenceRouter]]);
afterAll(() => server.close());

const upload = () => {
  const stream = new PassThrough();
  stream.end(BYTES);
  return ingest({ user: { id: 'u1' }, caseId: 'case-1', stream, fileName: 'calls.csv', declaredMime: 'text/csv', origin: 'UPLOAD' });
};
const call = (method: string, path: string) =>
  fetch(`${server.url}/api/evidence/ev-1${path}`, { method, headers: { 'content-type': 'application/json' }, ...(method === 'POST' ? { body: '{}' } : {}) });
const stored = (over: object) => {
  file = {
    id: 'ev-1', caseId: 'case-1', storageKey: 'k', originalFileName: 'a.csv', detectedMimeType: 'text/csv', sizeBytes: 8n, origin: 'UPLOAD',
    sourceType: 'CDR', sha256Hash: sha256, sha512Hash: 'x', processingStatus: 'UPLOADED', processingError: null, scanStatus: null, ...over,
  };
};
const job = () =>
  (processEvidence as any).fn({
    event: { data: { evidenceFileId: 'ev-1', caseId: 'case-1', mimeType: 'text/csv', fileName: 'a.csv' } },
    step: { run: async (_: string, work: () => unknown) => work() },
  });

beforeEach(() => {
  for (const key of Object.keys(settings)) delete settings[key];
  Object.assign(settings, { CLAMAV_HOST: '', ALLOW_UNSCANNED_FILES: false });
  file = null;
  queued = [];
  stages = [];
  opened = 0;
  audits.length = 0;
  storedBytes = BYTES;
  verdicts = [];
});

describe('upload without a scanner', () => {
  it('keeps the file and its fingerprint, says it was not scanned, and queues nothing', async () => {
    const evidence = await upload();
    expect(evidence).toMatchObject({ sha256Hash: sha256, scanStatus: 'SCAN_UNAVAILABLE', processingStatus: 'UPLOADED' });
    expect(queued).toHaveLength(0);
  });

  it('works on for a local demo that allows it, and still says it was not scanned', async () => {
    settings.ALLOW_UNSCANNED_FILES = true;
    expect(await upload()).toMatchObject({ scanStatus: 'SCAN_UNAVAILABLE' });
    expect(queued).toHaveLength(1);
  });
});

describe('a file that has not been cleared', () => {
  const doors: Array<[string, string]> = [
    ['GET', '/viewer-session'], ['GET', '/tile/1?token=t'], ['GET', '/download-working-copy'], ['POST', '/reprocess'], ['POST', '/import/preview'], ['POST', '/import/commit'],
  ];
  const states: Array<[string, object]> = [
    ['flagged', { scanStatus: 'QUARANTINED', processingStatus: 'QUARANTINED' }],
    ['flagged before scan states were recorded', { scanStatus: null, processingStatus: 'QUARANTINED' }],
    ['flagged earlier and queued again by the old reprocess', { scanStatus: null, processingStatus: 'QUEUED', processingError: 'stream: Sample FOUND' }],
    ['not scanned', { scanStatus: 'SCAN_UNAVAILABLE' }],
    ['answered with an error', { scanStatus: 'ERROR' }],
    ['uploaded before scan states were recorded', { scanStatus: null, processingStatus: 'COMPLETED' }],
  ];
  for (const [name, state] of states) {
    it(`stays shut at every door when ${name}`, async () => {
      for (const [method, path] of doors) {
        stored(state);
        const res = await call(method, path);
        expect([path, res.status]).toEqual([path, 409]);
      }
      expect(opened).toBe(0);
      expect(queued).toHaveLength(0);
    });
  }

  it('is not read by a job that was queued earlier', async () => {
    stored({ scanStatus: 'QUARANTINED', processingStatus: 'QUARANTINED' });
    await job();
    expect(file!.processingStatus).toBe('QUARANTINED');
    expect(opened).toBe(0);
    expect(stages.map((s) => [s.stage, s.status])).toEqual([['VIRUS_SCAN', 'SKIPPED']]);
  });

  it('can still have its fingerprint checked', async () => {
    stored({ scanStatus: 'QUARANTINED', processingStatus: 'QUARANTINED', ledgerTxId: null });
    expect((await call('POST', '/verify')).status).toBe(200);
  });
});

describe('a clean file', () => {
  it('opens', async () => {
    stored({ scanStatus: 'CLEAN' });
    expect((await call('GET', '/viewer-session')).status).toBe(200);
    expect((await call('GET', '/download-working-copy')).status).toBe(200);
    expect((await call('POST', '/reprocess')).status).toBe(202);
  });
});

describe('a later scan', () => {
  const scan = async () => {
    const res = await call('POST', '/scan');
    return [res.status, ((await res.json()) as { data?: { scanState?: string } }).data?.scanState];
  };
  beforeEach(() => void (settings.CLAMAV_HOST = 'scanner.test'));

  it('opens the file and queues it once, after the scanner had been away twice', async () => {
    verdicts = [AWAY, AWAY, CLEAN];
    await upload();
    file!.id = 'ev-1';
    expect(await filesToRescan()).toEqual(['ev-1']);
    expect(await scan()).toEqual([200, 'SCAN_UNAVAILABLE']);
    expect((await call('GET', '/viewer-session')).status).toBe(409);
    expect(await scan()).toEqual([200, 'CLEAN']);
    expect((await call('GET', '/viewer-session')).status).toBe(200);
    expect(await scan()).toEqual([200, 'CLEAN']);
    expect(queued).toHaveLength(1);
    expect(await filesToRescan()).toEqual([]);
    expect(stages.map((s) => [s.stage, s.status, s.error])).toEqual([
      ['VIRUS_SCAN', 'ERROR', AWAY.details],
      ['VIRUS_SCAN', 'COMPLETED', null],
    ]);
    expect(audits.filter((a) => a.metadata?.step === 'virus-scan').map((a) => [a.outcome, a.metadata.before, a.metadata.after])).toEqual([
      ['ERROR', 'SCAN_UNAVAILABLE', 'SCAN_UNAVAILABLE'],
      ['SUCCESS', 'SCAN_UNAVAILABLE', 'CLEAN'],
    ]);
  });

  it('locks a flagged file for good', async () => {
    stored({ scanStatus: 'ERROR' });
    verdicts = [FOUND, CLEAN];
    expect(await scan()).toEqual([200, 'QUARANTINED']);
    expect(await scan()).toEqual([200, 'QUARANTINED']);
    expect(queued).toHaveLength(0);
  });

  it('does not read a file again that was read before it was scanned', async () => {
    stored({ processingStatus: 'COMPLETED' });
    verdicts = [CLEAN];
    expect(await scan()).toEqual([200, 'CLEAN']);
    expect(queued).toHaveLength(0);
  });

  it('does not take a clean answer about other bytes', async () => {
    stored({ scanStatus: 'SCAN_UNAVAILABLE' });
    storedBytes = Buffer.from('changed');
    verdicts = [CLEAN];
    expect(await scan()).toEqual([200, 'ERROR']);
  });

  it('says so when no scanner is set up', async () => {
    settings.CLAMAV_HOST = '';
    stored({ scanStatus: 'SCAN_UNAVAILABLE' });
    expect((await scan())[0]).toBe(503);
    expect(await filesToRescan()).toEqual([]);
  });

  it('counts for the file already here when the same bytes are uploaded again', async () => {
    verdicts = [AWAY, CLEAN];
    await upload();
    expect(await upload()).toMatchObject({ duplicate: true, scanStatus: 'CLEAN' });
    expect(queued).toHaveLength(1);
    verdicts = [FOUND];
    expect(await upload()).toMatchObject({ duplicate: true, scanStatus: 'QUARANTINED' });
    // A scanner that is away takes nothing back.
    verdicts = [AWAY];
    expect(await upload()).toMatchObject({ scanStatus: 'QUARANTINED' });
  });
});

it('refuses a file over the size limit without keeping a cut-off copy', async () => {
  settings.EVIDENCE_MAX_MB = 4 / 1024 / 1024;
  await expect(upload()).rejects.toMatchObject({ statusCode: 413 });
  expect(file).toBeNull();
});
