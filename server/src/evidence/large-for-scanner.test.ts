/**
 * ClamAV answers "OK" for a file above its own size limit without having looked at it. Such a file is not clean: it
 * stays shut, and only a recording is read, by the reader that is locked down.
 */
import { afterAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import { Readable } from 'node:stream';
import { fakeSession, serve } from '../../test/helpers/http.js';

const settings: Record<string, unknown> = {};
const realEnv = (await import('../env.js')).env;
mock.module('../env.js', () => ({ env: new Proxy(realEnv, { get: (env, key) => (key in settings ? settings[key as string] : env[key as keyof typeof env]) }) }));

import { noCopies, noStore, workingCopies } from '../../test/helpers/working-copies.js';
import { nobodyProtected } from '../../test/helpers/nobody-protected.js';

let file: Record<string, any> | null = null;
let queued: object[] = [];
let read = 0;
let copies = 0;
let ran: string[] = [];
let asked: Record<string, any> | null = null;
const db: Record<string, any> = {
  evidenceFile: {
    findUnique: async ({ where }: any) => (file && where.id === file.id ? { case: { classification: 'ROUTINE' }, ...file } : null),
    findUniqueOrThrow: async () => ({ ...file }),
    findMany: async ({ where }: any) => ((asked = where), []),
    create: async ({ data }: any) => ({ ...(file = data) }),
    update: async ({ data }: any) => ({ ...Object.assign(file!, data) }),
    updateMany: async ({ data }: any) => (Object.assign(file!, data), { count: 1 }),
  },
  outboxEvent: { create: async ({ data }: any) => void queued.push(data), findFirst: async () => queued[0] ?? null },
  evidenceStageLog: { create: async () => ({}) },
  storedCopy: noCopies,
  case: { findUnique: async () => ({ id: 'case-1', policeStationId: 'ps-1', classification: 'ROUTINE' }) },
  caseAssignment: { findFirst: async () => ({ role: 'INVESTIGATOR' }) },
  breakGlassGrant: { findFirst: async () => null },
  ...nobodyProtected,
};
db.$transaction = async (run: (tx: unknown) => unknown) => run(db);
mock.module('../lib/db.js', () => ({ default: db }));
mock.module('../lib/auth.js', () => ({ auth: { api: { getSession: async () => fakeSession({ id: 'insp-1', role: 'INSPECTOR', policeStationId: 'ps-1' }) } } }));
mock.module('./copies/working-copy.js', () => workingCopies());
mock.module('../storage/object-store.js', () => ({
  ...noStore,
  uploadStream: async (key: string, body: Readable) => {
    for await (const _ of body) void _;
    return key;
  },
  downloadStream: async () => (read++, Readable.from([Buffer.from('x')])),
  downloadAsBuffer: async () => Buffer.from('x'),
}));
const record = async () => {};
mock.module('../audit/audit.service.js', () => ({ audit: { record, recordRead: record }, logAuditAction: record }));
mock.module('../access/access-grant.service.js', () => ({ resolveEvidenceAccess: async () => ({ allowed: true, via: 'case-assignment' }) }));
mock.module('../dlp/network-fence.service.js', () => ({ checkNetworkFence: async () => {} }));
mock.module('../dlp/tripwire.service.js', () => ({ checkTripwire: async () => {} }));
mock.module('../dlp/download-budget.service.js', () => ({ checkBudget: async () => ({ stepUpRequired: false }), recordDownload: async () => {} }));
mock.module('../dlp/viewer-token.service.js', () => ({ issueViewerToken: async () => ({ tokenId: 't' }), consumeViewerToken: async () => ({ evidenceFileId: file!.id }) }));
mock.module('../dlp/watermark.service.js', () => ({ buildWatermarkText: () => 'w', renderTile: async () => Buffer.from('png') }));
mock.module('../dlp/working-copy.service.js', () => ({ buildWorkingCopy: async () => (copies++, {}) }));
let answer: Record<string, unknown> = {};
mock.module('./virus-scan.js', () => ({
  NOT_SCANNED: { state: 'SCAN_UNAVAILABLE', engine: null },
  startVirusScan: () => ({ write: async () => {}, end() {}, abort() {}, result: Promise.resolve(answer) }),
}));
const reader = (name: string) => async () => void ran.push(name);
mock.module('../inngest/pipelines/document.pipeline.js', () => ({ documentPipeline: reader('document'), textStages: reader('text') }));
mock.module('../inngest/pipelines/media.pipeline.js', () => ({ mediaPipeline: reader('media') }));

const { ingest } = await import('./evidence-intake.service.js');
const { scanStateOf } = await import('./scan-state.js');
const { filesToRescan, rescan } = await import('./rescan.service.js');
const { evidenceRouter } = await import('../routes/evidence.routes.js');
const { processEvidence } = await import('../inngest/functions/process-evidence.js');
const server = serve([['/api/evidence', evidenceRouter]]);
afterAll(() => server.close());

const MB = 1024 * 1024;
const wav = (size: number) => Buffer.concat([Buffer.from('RIFF'), Buffer.from([90, 0, 0, 0]), Buffer.from('WAVEfmt '), Buffer.alloc(size)]);
const upload = (bytes: Buffer, fileName: string, declaredMime: string) =>
  ingest({ user: { id: 'u1' }, caseId: 'case-1', stream: Readable.from([bytes]), fileName, declaredMime, origin: 'UPLOAD' });
const recording = () => upload(wav(2 * MB), 'call.wav', 'audio/wav');
const get = async (path: string) => (await fetch(`${server.url}/api/evidence/${file!.id}${path}`)).status;
const job = (mimeType: string) =>
  (processEvidence as any).fn({
    event: { data: { evidenceFileId: file!.id, caseId: 'case-1', mimeType, fileName: 'a' } },
    step: { run: async (_: string, work: () => unknown) => work() },
  });

beforeEach(() => {
  for (const key of Object.keys(settings)) delete settings[key];
  Object.assign(settings, { CLAMAV_HOST: '127.0.0.1', CLAMAV_MAX_MB: 1, ALLOW_UNSCANNED_FILES: false });
  file = null;
  queued = [];
  ran = [];
  read = 0;
  copies = 0;
  answer = { state: 'CLEAN', engine: 'clamav' };
});

describe('a file larger than the scanner takes', () => {
  it('is never called clean, whatever the scanner answers', async () => {
    await upload(Buffer.from('a,b\n'.repeat(MB / 2)), 'a.csv', 'text/csv');
    expect(file).toMatchObject({ scanStatus: 'TOO_LARGE_FOR_SCANNER', scanEngine: null });
    expect(queued).toEqual([]);
    answer = { state: 'ERROR', engine: 'clamav' };
    await recording();
    expect(scanStateOf(file as never)).toBe('TOO_LARGE_FOR_SCANNER');
  });

  it('is still quarantined when the scanner found something in it', async () => {
    answer = { state: 'QUARANTINED', engine: 'clamav', details: 'stream: Sample FOUND' };
    await recording();
    expect(file).toMatchObject({ scanStatus: 'QUARANTINED', processingStatus: 'QUARANTINED' });
    expect(queued).toEqual([]);
  });

  it('is not opened by the setting for unscanned files', async () => {
    settings.ALLOW_UNSCANNED_FILES = true;
    await upload(Buffer.from('a,b\n'.repeat(MB / 2)), 'a.csv', 'text/csv');
    expect(await get('/viewer-session')).toBe(409);
    expect(await get('/download-working-copy')).toBe(409);
  });

  it('is read and shown only as a recording, by the closed reader, and never handed out', async () => {
    await recording();
    expect(queued).toHaveLength(1);
    await job('audio/wav');
    expect(ran).toEqual(['media']);
    expect(await get('/viewer-session')).toBe(200);
    expect(await get('/tile/1?token=t')).toBe(409);
    expect(await get('/download-working-copy')).toBe(409);
    expect(copies).toBe(0);
  });

  it('goes to no other reader, even if the job names one', async () => {
    await recording();
    expect(await job('application/pdf')).toEqual({ read: false });
    expect(ran).toEqual([]);
  });

  it('gets its state in a later round without being sent to the scanner, and is then read', async () => {
    settings.CLAMAV_HOST = '';
    await recording();
    expect(file).toMatchObject({ scanStatus: 'SCAN_UNAVAILABLE' });
    expect(queued).toEqual([]);
    settings.CLAMAV_HOST = '127.0.0.1';
    expect(await rescan(file!.id, null)).toBe('TOO_LARGE_FOR_SCANNER');
    expect(await rescan(file!.id, null)).toBe('TOO_LARGE_FOR_SCANNER');
    expect(read).toBe(0);
    expect(queued).toHaveLength(1);
  });

  it('is looked at again once the scanner takes files of its size', async () => {
    await recording();
    settings.CLAMAV_MAX_MB = 3;
    await filesToRescan();
    expect(asked!.OR).toContainEqual({ scanStatus: 'TOO_LARGE_FOR_SCANNER', sizeBytes: { lte: 3 * MB } });
    file!.sha256Hash = '2d711642b726b04401627ca9fbac32f5c8530fb1903cc4db02258717921a4881'; // of "x"
    expect(await rescan(file!.id, null)).toBe('CLEAN');
    expect(read).toBe(1);
  });
});
