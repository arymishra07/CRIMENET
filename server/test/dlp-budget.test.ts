/** GET /api/dlp/budget answers, and counters start again on a new day. */
import { afterAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import { fakeSession } from './helpers/http.js';

interface Row {
  windowStart: Date;
  filesCount: number;
  bytesCount: bigint;
  alertRaised: boolean;
}
let row: Row | null = null;
const today = () => new Date(new Date().toISOString().slice(0, 10));
const yesterday = () => new Date(today().getTime() - 86_400_000);

mock.module('../src/lib/auth.js', () => ({
  auth: { api: { getSession: async () => fakeSession({ id: 'insp-1', role: 'INSPECTOR', policeStationId: 'ps-1' }) } },
}));
mock.module('../src/lib/db.js', () => ({
  default: {
    downloadBudget: {
      findUnique: async () => row,
      updateMany: async ({ where, data }: { where: { windowStart: { lt: Date } }; data: Partial<Row> }) => {
        if (row && row.windowStart < where.windowStart.lt) Object.assign(row, data);
        return { count: 1 };
      },
      upsert: async ({ create, update }: { create: Row; update: { filesCount?: { increment: number }; bytesCount?: { increment: bigint } } }) => {
        if (!row) row = { ...create, alertRaised: false };
        else {
          row.filesCount += update.filesCount?.increment ?? 0;
          row.bytesCount += update.bytesCount?.increment ?? 0n;
        }
        return row;
      },
      update: async ({ data }: { data: Partial<Row> }) => Object.assign(row ?? {}, data),
    },
    downloadReceipt: { create: async () => ({ id: 'receipt-1' }), update: async () => ({}) },
    securityAlert: { create: async () => ({}) },
  },
}));
const record = async () => undefined;
mock.module('../src/audit/audit.service.js', () => ({ audit: { record, recordRead: record }, logAuditAction: record }));
mock.module('../src/ledger/ledger-client.service.js', () => ({ anchorOnLedger: async () => null }));

const { serve } = await import('./helpers/http.js');
const { dlpRouter } = await import('../src/routes/dlp.routes.js');
const { recordDownload } = await import('../src/dlp/download-budget.service.js');
// The same response filter the app applies to every /api answer.
const { sensitiveMaskMiddleware } = await import('../src/sensitive/mask.middleware.js');
const server = serve([['/api', sensitiveMaskMiddleware as never], ['/api/dlp', dlpRouter]]);
afterAll(() => server.close());

beforeEach(() => {
  row = null;
});

const budget = async () => {
  const res = await fetch(`${server.url}/api/dlp/budget`);
  return { status: res.status, data: ((await res.json()) as { data: Record<string, unknown> }).data };
};

describe('download budget', () => {
  it('answers with plain numbers and an ISO date', async () => {
    row = { windowStart: today(), filesCount: 3, bytesCount: 5_000_000n, alertRaised: false };
    const { status, data } = await budget();
    expect(status).toBe(200);
    expect(data).toMatchObject({ filesUsed: 3, bytesUsed: 5_000_000, windowStart: today().toISOString(), exhausted: false });
  });

  it('shows nothing used when the stored window is from an earlier day', async () => {
    row = { windowStart: yesterday(), filesCount: 500, bytesCount: 5_000_000n, alertRaised: true };
    expect((await budget()).data).toMatchObject({ filesUsed: 0, bytesUsed: 0 });
  });

  it('starts the counters again on the first download of a new day', async () => {
    row = { windowStart: yesterday(), filesCount: 500, bytesCount: 5_000_000n, alertRaised: true };
    await recordDownload({
      userId: 'insp-1', evidenceFileId: 'ev-1', grantId: null, deliveredSha256: 'ab', watermarkId: 'wm-1',
      sizeBytes: 100n, role: 'INSPECTOR',
    });
    expect(row).toEqual({ windowStart: today(), filesCount: 1, bytesCount: 100n, alertRaised: false });
  });
});
