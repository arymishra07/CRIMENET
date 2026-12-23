/** The untouched file has a permission, a fresh code and a reason of its own, and is written down before it leaves. */
import { afterAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import { createHash } from 'node:crypto';
import { fakeSession } from './helpers/http.js';
import { noStore, workingCopies } from './helpers/working-copies.js';

type Row = Record<string, any>;
const BYTES = Buffer.from('Invented statement of Sunita Deshmukh');
const HASH = createHash('sha256').update(BYTES).digest('hex');
const REASON = { reason: 'The court asked for the original' };

let session = fakeSession({ id: 'sup-1', role: 'SUPERVISOR', policeStationId: 'ps-1' });
let classification = 'ROUTINE';
let assignment: Row | null = null;
let grant: Row | null = null;
let file: Row = {};
let audits: Row[] = [];
let receipts: Row[] = [];
let auditFails = false;
let read = 0;

mock.module('../src/lib/auth.js', () => ({ auth: { api: { getSession: async () => session } } }));
mock.module('../src/lib/db.js', () => ({
  default: {
    evidenceFile: { findUnique: async () => ({ ...file, case: { classification } }) },
    case: { findUnique: async () => ({ id: 'case-1', policeStationId: 'ps-1', classification }) },
    caseAssignment: { findFirst: async () => assignment },
    breakGlassGrant: { findFirst: async () => null },
    accessGrant: { findFirst: async () => grant, update: async () => ({}) },
    downloadBudget: { updateMany: async () => ({ count: 0 }), upsert: async () => ({ filesCount: 0, bytesCount: 0n, alertRaised: false }) },
    downloadReceipt: { create: async ({ data }: Row) => (receipts.push(data), { id: 'receipt-1', ...data }), update: async () => ({}) },
  },
}));
const record = async (event: Row) => {
  if (auditFails && event['purpose']) throw new Error('the log is away');
  audits.push(event);
};
mock.module('../src/audit/audit.service.js', () => ({ audit: { record, recordRead: record }, logAuditAction: record }));
mock.module('../src/evidence/copies/working-copy.js', () => workingCopies());
mock.module('../src/storage/object-store.js', () => ({
  ...noStore,
  downloadAsBuffer: async () => ((read += 1), BYTES), downloadStream: async () => null, uploadStream: async () => {},
}));
mock.module('../src/dlp/network-fence.service.js', () => ({ checkNetworkFence: async () => {} }));
mock.module('../src/dlp/tripwire.service.js', () => ({ checkTripwire: async () => {} }));
mock.module('../src/ledger/ledger-client.service.js', () => ({ anchorOnLedger: async () => null }));

const { serve } = await import('./helpers/http.js');
const { evidenceRouter } = await import('../src/routes/evidence.routes.js');
const server = serve([['/api/evidence', evidenceRouter]]);
afterAll(() => server.close());

let officers = 0;
/** A new officer each time, so that the limit of downloads in a minute is not reached. */
const as = (role: string, policeStationId = 'ps-1') => (session = fakeSession({ id: `officer-${++officers}`, role, policeStationId }));
const download = (body: unknown = REASON) =>
  fetch(`${server.url}/api/evidence/ev-1/original`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

beforeEach(() => {
  as('SUPERVISOR');
  classification = 'ROUTINE';
  assignment = grant = null;
  file = { id: 'ev-1', caseId: 'case-1', originalFileName: 'statement.pdf', storageKey: 'k', sizeBytes: 10n, sha256Hash: HASH, scanStatus: 'CLEAN', processingStatus: 'COMPLETED', processingError: null };
  audits = [];
  receipts = [];
  auditFails = false;
  read = 0;
});

describe('the untouched original', () => {
  it('goes out byte for byte, with the reason, the officer and the fingerprint on record', async () => {
    const res = await download();
    expect(res.status).toBe(200);
    expect(Buffer.from(await res.arrayBuffer()).equals(BYTES)).toBe(true);
    expect(res.headers.get('content-type')).toBe('application/octet-stream');
    expect(res.headers.get('x-original-sha256')).toBe(HASH);
    expect(audits).toContainEqual(expect.objectContaining({ action: 'EVIDENCE_DOWNLOAD', outcome: 'SUCCESS', caseId: 'case-1', purpose: REASON.reason, metadata: { original: true, delivered: true, sha256: HASH } }));
    expect(receipts).toMatchObject([{ deliveredSha256: HASH, watermarkId: null }]);
    expect(audits.find((event) => event['action'] === 'DOWNLOAD_RECEIPT')!['metadata'].note).toBe('The original as it was received.');
  });

  it('needs a reason and a fresh code', async () => {
    expect((await download({})).status).toBe(400);
    expect((await download({ reason: 'x' })).status).toBe(400);
    session.session.twoFactorVerifiedAt = new Date(Date.now() - 11 * 60_000) as never;
    expect((await download()).status).toBe(403);
    expect(read).toBe(0);
  });

  it('is for roles that hold the permission by name; the right to a working copy is not enough', async () => {
    assignment = { role: 'OWNER' };
    for (const role of ['INSPECTOR', 'FORENSIC_EXPERT']) {
      as(role);
      expect([role, (await download()).status]).toEqual([role, 200]);
    }
    read = 0;
    for (const role of ['ANALYST', 'ADMIN', 'AUDIT_LOGGER']) {
      as(role);
      expect([role, (await download()).status]).toEqual([role, 403]);
    }
    expect(read).toBe(0);
  });

  it('is closed to another station, a view-only assignment, and a sensitive case without an approved request', async () => {
    as('SUPERVISOR', 'ps-2');
    expect((await download()).status).toBe(403);
    as('INSPECTOR');
    assignment = { role: 'VIEWER' };
    expect((await download()).status).toBe(403);
    as('SUPERVISOR');
    assignment = null;
    classification = 'SENSITIVE';
    expect((await download()).status).toBe(403);
    expect(read).toBe(0);
    grant = { id: 'grant-1', downloadCount: 0, maxDownloads: 1 };
    expect((await download()).status).toBe(200);
  });

  it('is not handed out when its bytes are not those that were received, when it is not scanned, or when the log is away', async () => {
    file['sha256Hash'] = 'f'.repeat(64);
    const changed = await download();
    expect([changed.status, (await changed.text()).includes('Sunita')]).toEqual([409, false]);
    expect(audits).toContainEqual(expect.objectContaining({ outcome: 'ERROR', metadata: expect.objectContaining({ delivered: false }) }));

    file = { ...file, sha256Hash: HASH, scanStatus: 'QUARANTINED' };
    expect((await download()).status).toBe(409);
    file['scanStatus'] = 'CLEAN';
    auditFails = true;
    expect((await download()).status).toBe(500);
    expect(receipts).toEqual([]);
  });
});
