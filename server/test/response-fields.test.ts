/** Fields the web app reads on people, the case overview, the chart, uploads and file details. */
import { afterAll, describe, expect, it, mock } from 'bun:test';
import { Readable } from 'stream';
import { fakeSession } from './helpers/http.js';
import { noCopies, noStore, workingCopies } from './helpers/working-copies.js';

const session = fakeSession({ id: 'insp-1', role: 'INSPECTOR', policeStationId: 'station-1' });
const record = async () => {};
const person = (fullName: string, identitySource: string) => ({ fullName, aliases: [], isMinor: false, identitySource, caseLinks: [] });
const links = [
  { id: 'pc-1', personId: 'p-open', role: 'SUSPECT', sensitivity: 'NONE', person: person('Open Person', 'FIR_INFERRED') },
  { id: 'pc-2', personId: 'p-hidden', role: 'VICTIM', sensitivity: 'VICTIM_SEXUAL_OFFENCE', person: person('Secret', 'MANUAL') },
];
const evidenceRow = { id: 'ev-1', caseId: 'case-1', uploadedAt: new Date('2026-12-10T10:00:00Z'), sizeBytes: 10n, sourceType: null, suggestedSourceType: 'CDR', processingStatus: 'UPLOADED', detectedMimeType: 'text/csv', firStanding: null };
let held = false;

mock.module('../src/lib/auth.js', () => ({ auth: { api: { getSession: async () => session } } }));
mock.module('../src/audit/audit.service.js', () => ({ audit: { record, recordRead: record }, logAuditAction: record }));
const tx = {
  evidenceFile: {
    findUnique: async () => (held ? evidenceRow : null),
    create: async () => evidenceRow,
  },
  outboxEvent: { create: async () => ({}) },
  storedCopy: noCopies,
};
mock.module('../src/lib/db.js', () => ({
  default: {
    $transaction: async (run: (client: typeof tx) => unknown) => run(tx),
    case: { findUnique: async () => ({ id: 'case-1', occurredAt: new Date('2026-12-10T10:00:00Z') }) },
    personCase: { findMany: async () => links },
    ownership: { findMany: async () => [] },
    callRecord: { findMany: async () => [] },
    transaction: { findMany: async () => [] },
    personUnmaskLog: { findMany: async () => [] },
    personNameReading: { findMany: async () => [] },
    familyOrAssociate: { findMany: async () => [] },
    coOccurrence: { findMany: async () => [] },
    physicalProximity: { findMany: async () => [] },
    personEvidenceMention: { findMany: async () => [] },
    sourceRelationship: { findMany: async () => [] },
    phone: { findMany: async () => [] },
    bankAccount: { findMany: async () => [] },
    vehicle: { findMany: async () => [] },
    location: { findMany: async () => [] },
    evidenceFile: {
      findMany: async () => [],
      findUnique: async () => ({ ...evidenceRow, ledgerTxId: 'anchor-1', artifacts: [] }),
    },
    extractedEntity: { findMany: async () => [] },
    evidencePage: { findMany: async () => [] },
    evidenceStageLog: { findMany: async () => [], findFirst: async () => null },
    storedCopy: noCopies,
    ledgerAnchor: { findUnique: async () => ({ ledgerEntryId: 'ledger-entry-uuid' }) },
  },
}));
mock.module('../src/evidence/copies/working-copy.js', () => workingCopies());
mock.module('../src/storage/object-store.js', () => ({
  ...noStore,
  uploadStream: async (_key: string, body: Readable) => void (await body.toArray()),
  downloadAsBuffer: async () => Buffer.from(''),
  downloadStream: async () => null,
}));
mock.module('../src/access/access-grant.service.js', () => ({
  resolveEvidenceAccess: async () => ({ allowed: true, via: 'case-assignment' }),
}));

const { loadCasePeople, peopleList } = await import('../src/cases/case-entities.service.js');
const { loadCaseChart } = await import('../src/cases/case-chart.service.js');
const { uploadEvidenceCases, getEvidenceDetails } = await import('../src/controllers/evidence.controller.js');
const { asyncHandler } = await import('../src/utils/async-handler.js');
const { errorHandler } = await import('../src/middleware/error-handler.middleware.js');
const express = (await import('express')).default;

const { env } = await import('../src/env.js');
env.CLAMAV_HOST = undefined;

const app = express();
app.use((req, _res, next) => (Object.assign(req, { session }), next()));
app.post('/cases/:caseId', asyncHandler(uploadEvidenceCases));
app.get('/:id', asyncHandler(getEvidenceDetails));
app.use(errorHandler);
const server = app.listen(0, '127.0.0.1');
await new Promise((resolve) => server.once('listening', resolve));
const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
afterAll(() => void server.close());

async function upload() {
  const form = new FormData();
  form.append('file', new Blob(['caller,imei\\n1,2\\n'], { type: 'text/csv' }), 'calls.csv');
  const res = await fetch(`${url}/cases/case-1`, { method: 'POST', body: form });
  return ((await res.json()) as any).data.results[0];
}

describe('identitySource', () => {
  it('is given for case people, and withheld for a protected one', async () => {
    const list = peopleList(await loadCasePeople('case-1'));
    expect(list.items.map((p) => p.identitySource)).toEqual(['FIR_INFERRED', null]);
  });

  it('is given on chart person nodes', async () => {
    const chart = await loadCaseChart('case-1');
    expect(chart.nodes.map((n) => n.identitySource)).toEqual(['FIR_INFERRED', null]);
  });
});

describe('evidence answers', () => {
  it('say whether an upload was already on the case and what it looks like', async () => {
    held = false;
    expect(await upload()).toMatchObject({ duplicate: false, suggestedSourceType: 'CDR' });
    held = true;
    expect(await upload()).toMatchObject({ duplicate: true, suggestedSourceType: 'CDR' });
  });

  it("carry the ledger's own entry id", async () => {
    const res = await fetch(`${url}/ev-1`);
    expect(((await res.json()) as any).data.evidence.ledgerEntryId).toBe('ledger-entry-uuid');
  });
});
