/** The case link chart: authorised per case, audited, every line sourced, protected subjects unnamed. */
import { afterAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import { fakeSession } from './helpers/http.js';

let session = fakeSession({ id: 'insp-1', role: 'INSPECTOR', policeStationId: 'station-1' });
const audits: Array<Record<string, unknown>> = [];
const record = async (event: Record<string, unknown>) => void audits.push(event);

const person = (fullName: string, isMinor = false) => ({ fullName, aliases: [], isMinor, caseLinks: [] });
const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 10, minute));
const call = (from: string, to: string, minute: number, file: string | null) =>
  ({ callerPhoneId: from, calleePhoneId: to, occurredAt: at(minute), durationSeconds: 60, sourceEvidenceId: file });

const fileLink = (id: string, kind: string, decision?: string) =>
  ({ id, kind, fromVersionId: 'file-2', toVersionId: 'file-1', from: { evidenceFile: { detectedMimeType: 'application/pdf', processingStatus: 'COMPLETED', sourceType: null, firStanding: 'SAID_NOT_FIR' } }, reviews: decision ? [{ decision }] : [] });
let fileLinks: unknown[] = [];

mock.module('../src/lib/auth.js', () => ({ auth: { api: { getSession: async () => session } } }));
mock.module('../src/audit/audit.service.js', () => ({ audit: { record, recordRead: record }, logAuditAction: record }));
mock.module('../src/lib/db.js', () => ({
  default: {
    case: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        ({ id: where.id, policeStationId: 'station-1', classification: 'ROUTINE', assignments: [], occurredAt: at(8) }),
    },
    caseAssignment: {
      findFirst: async ({ where }: { where: { caseId: string } }) => (where.caseId === 'case-mine' ? { role: 'OWNER' } : null),
      findMany: async () => [{ caseId: 'case-mine' }],
    },
    breakGlassGrant: { findFirst: async () => null, findMany: async () => [] },
    personCase: {
      findMany: async () => [
        { id: 'pc-1', personId: 'p-open', role: 'SUSPECT', sensitivity: 'NONE', person: person('Open Person') },
        { id: 'pc-2', personId: 'p-hidden', role: 'VICTIM', sensitivity: 'VICTIM_SEXUAL_OFFENCE', person: person('Secret Name') },
      ],
    },
    ownership: {
      findMany: async ({ where }: { where: any }) => {
        const claims = [
          { id: 'o-1', personId: 'p-hidden', phoneId: 'ph-hidden', bankAccountId: null, vehicleId: null, confirmed: true, sourceEvidenceId: 'file-1' },
          { id: 'o-2', personId: 'p-open', phoneId: 'ph-open', bankAccountId: null, vehicleId: null, confirmed: false, sourceEvidenceId: null },
        ];
        return where.personId.in.includes('p-open') ? claims : claims.slice(0, 1);
      },
    },
    callRecord: {
      findMany: async () => [
        call('ph-open', 'ph-other', 5, 'file-1'),
        call('ph-open', 'ph-other', 9, 'file-2'),
        call('ph-hidden', 'ph-other', 7, 'file-1'),
        call('ph-other', 'ph-old', -30 * 24 * 60, 'file-1'),
      ],
    },
    transaction: {
      findMany: async () => [{ fromAccountId: 'acc-1', toAccountId: null, amount: 10, occurredAt: at(1), sourceEvidenceId: null }],
    },
    personUnmaskLog: { findMany: async () => [] },
    personNameReading: { findMany: async () => [] },
    familyOrAssociate: { findMany: async () => [] },
    coOccurrence: { findMany: async () => [] },
    physicalProximity: { findMany: async () => [] },
    personEvidenceMention: { findMany: async () => [{ personId: 'p-open', evidenceFileId: 'file-2', createdAt: at(0) }] },
    sourceRelationship: { findMany: async () => fileLinks },
    phone: {
      findMany: async () => [
        { id: 'ph-hidden', number: '+910000000001', carrier: null },
        { id: 'ph-open', number: '+910000000002', carrier: null },
        { id: 'ph-other', number: '+910000000003', carrier: null },
        { id: 'ph-old', number: '+910000000004', carrier: null },
      ],
    },
    bankAccount: { findMany: async () => [] },
    vehicle: { findMany: async () => [] },
    location: { findMany: async () => [] },
    evidenceFile: {
      findMany: async () => [
        { id: 'file-1', originalFileName: 'calls-january.csv', uploadedAt: at(0) },
        { id: 'file-2', originalFileName: 'statement.pdf', uploadedAt: at(1) },
      ],
    },
  },
}));

const { serve } = await import('./helpers/http.js');
const { graphRouter } = await import('../src/routes/graph.routes.js');
const server = serve([['/api/graph', graphRouter]]);
afterAll(() => server.close());

const chart = (caseId: string) => fetch(`${server.url}/api/graph/${caseId}/chart`);

beforeEach(() => {
  session = fakeSession({ id: 'insp-1', role: 'INSPECTOR', policeStationId: 'station-1' });
  audits.length = 0;
});

describe('GET /api/graph/:caseId/chart', () => {
  it('refuses a case the caller is not assigned to, and audits the refusal', async () => {
    const res = await chart('case-other');
    expect(res.status).toBe(403);
    expect(audits.some((a) => a.outcome === 'DENIED' && a.caseId === 'case-other')).toBeTrue();
  });

  it('never sends the name, number or record ids of a protected person', async () => {
    const res = await chart('case-mine');
    expect(res.status).toBe(200);
    const text = await res.text();
    for (const secret of ['Secret Name', '+910000000001', 'p-hidden', 'ph-hidden']) expect(text).not.toContain(secret);
    expect(text).toContain('Protected person');
    expect(text).toContain('Protected number');
  });

  it('points out contacts that began just before the incident, a protected one without its record id', async () => {
    const { newContacts } = ((await (await chart('case-mine')).json()) as { data: any }).data;
    expect(newContacts).toHaveLength(2);
    expect(newContacts).toContainEqual({ kind: 'call', source: 'ph-open', target: 'ph-other', firstAt: at(5).toISOString(), before: 1 });
    expect(JSON.stringify(newContacts)).not.toContain('ph-hidden');
  });

  it('labels things by what they are and gives every line its source files', async () => {
    const body = (await (await chart('case-mine')).json()) as { data: any };
    const { nodes, links, evidence } = body.data;
    expect(nodes.find((n: any) => n.id === 'ph-open').label).toBe('+910000000002');
    const calls = links.find((l: any) => l.kind === 'call' && l.source === 'ph-open');
    expect(calls.events).toHaveLength(2);
    expect(calls.evidenceIds).toEqual(['file-1', 'file-2']);
    expect(links.find((l: any) => l.kind === 'owns' && l.source === 'p-open').confirmed).toBeFalse();
    expect(body.data.undrawable).toBe(1);
    expect(links.find((l: any) => l.kind === 'named-in').target).toBe('file-2');
    expect(evidence.map((e: any) => e.fileName)).toContain('calls-january.csv');
    const ids = new Set(nodes.map((n: any) => n.id));
    for (const link of links) expect(ids.has(link.source) && ids.has(link.target)).toBeTrue();
  });

  it('draws an accepted link between two files under its own name, and no candidate or dismissed one', async () => {
    fileLinks = [fileLink('l-1', 'CONTRADICTS', 'ACCEPTED'), fileLink('l-2', 'DUPLICATE_OF'), fileLink('l-3', 'CITES', 'DISMISSED')];
    const { nodes, links } = ((await (await chart('case-mine')).json()) as { data: any }).data;
    fileLinks = [];
    expect(links.filter((l: any) => l.kind === 'file-link')).toEqual([{
      id: 'file-link:file-2>file-1:contradicts', source: 'file-2', target: 'file-1', kind: 'file-link', note: 'contradicts', confirmed: true,
      evidenceIds: ['file-2', 'file-1'], events: [],
    }]);
    expect(nodes.find((n: any) => n.id === 'file-1')).toMatchObject({ kind: 'evidence', label: 'calls-january.csv' });
  });
});
