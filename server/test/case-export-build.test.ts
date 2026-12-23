/** The export builds a real ZIP; the custody log includes the audit rows the evidence code writes. */
import { describe, expect, it, mock } from 'bun:test';
import { Readable } from 'node:stream';
import { createHash } from 'node:crypto';
import * as yauzl from 'yauzl';
import { noStore, workingCopies } from './helpers/working-copies.js';

const day = new Date('2026-12-22T06:00:00Z');
const run = (version: number, finishedAt = day) => ({ id: `run-${version}`, topic: 'invoice-total:ev-1:ev-2', version, method: 'exact-amounts', methodVersion: '1', policyVersion: null, startedById: 'insp-1', finishedAt });
const none = { unit: 'INR', timeFrom: null, timeTo: null, timeZone: null };
const claim = (file: string, kind: string, rawValue: string, page: number) => ({
  ...none, id: `claim-${file}`, caseId: 'case-1', kind, scope: {}, normalizedValue: '1.00', run: { ...run(1), id: `read-${file}`, topic: `read-amounts:${file}` },
  observations: [{ observation: { ...none, id: `obs-${file}`, evidenceVersionId: file, kind, rawValue, normalizedValue: '1.00', language: null, place: { kind: 'page', page, rect: null }, run: { ...run(1), id: `read-${file}`, topic: `read-amounts:${file}` } } }],
});
const finding = (id: string, version: number, outcome: string, other = 'ev-2') => ({
  id, caseId: 'case-1', ruleId: 'FIN-INVOICE-TOTAL', outcome, scope: { checked: 'invoice_total', invoiceId: 'R17', revision: '2', issuer: 'Delta Paper Works' }, run: run(version),
  detail: {
    rule: { id: 'FIN-INVOICE-TOTAL', version: '1' }, reasons: outcome === 'UNVERIFIED' ? [{ code: 'AUTHORITY_NOT_RECORDED', text: 'Nobody has recorded whether this reply really comes from the supplier.' }] : [],
    arithmetic: { operation: 'INR 85,000.00 - INR 25,000.00 = INR 60,000.00' },
    authority: outcome === 'UNVERIFIED' ? null : { state: 'AUTHENTICATED', method: 'officer-statement', recordedBy: 'Ravi Nair', recordedAt: day.toISOString() },
  },
  sources: [{ role: 'SUBJECT', claim: claim('ev-1', 'invoice_total', 'INR 85,000.00', 2), observation: null }, { role: 'CONTRADICTS', claim: claim(other, 'supplier_confirmed_total', 'INR 25,000.00', 1), observation: null }],
  reviews: outcome === 'CONTRADICTED' ? [{ sequence: 1, decision: 'ACCEPTED', reason: 'Asha Verma read both pages with me', createdAt: day, id: 'd1', needsSecond: false, secondReviews: [], reviewer: { id: 'insp-1', name: 'Ravi Nair' } }] : [],
});
let findings: unknown[] = [];
let failedRuns: unknown[] = [];
let protectedPeople: unknown[] = [];

let zip = Buffer.alloc(0);
let auditQuery: unknown;
let stored: () => Readable = () => Readable.from([Buffer.from('hello')]);
const hello = createHash('sha256').update('hello').digest('hex');
/** Text carries no time of its own; a picture may. */
let firstType = 'text/plain';
const file = (id: string) => ({ id, detectedMimeType: id === 'ev-1' ? firstType : 'text/plain', version: null, uploadedAt: day, scanStatus: 'CLEAN', scanEngine: 'clamav', storageKey: id, originalFileName: 'fir.txt', sha256Hash: hello, sha512Hash: 'b', ledgerTxId: null, sizeBytes: 5n });
let ledgerUp = true;
let anchoredHash = '';
let anchoredBeforeUpload = false;
const updates: Array<Record<string, unknown>> = [];
let record: Record<string, unknown> = {};

mock.module('../src/lib/db.js', () => ({
  default: {
    personCase: { findMany: async () => protectedPeople },
    ownership: { findMany: async () => [] },
    personNameReading: { findMany: async () => [] },
    finding: { findMany: async ({ skip, take }: any) => findings.slice(skip, skip + take), count: async () => findings.length },
    checkRun: {
      findMany: async ({ where }: any) => (where.method ? [] : where.status === 'ERROR' ? failedRuns : [run(2), { ...run(1), id: 'read-ev-1' }, { ...run(1), id: 'read-ev-2' }]),
      groupBy: async () => [],
    },
    evidenceVersion: { findMany: async () => ['ev-1', 'ev-2', 'ev-9'].map((id) => ({ id, documentId: id, version: 1, sha256: hello })) },
    sourceRelationship: { findMany: async () => [] },
    caseExport: {
      create: async ({ data }: { data: Record<string, unknown> }) => (record = { id: 'export-1', approvedById: null, ...data }),
      updateMany: async ({ data }: { data: Record<string, unknown> }) => (updates.push(data), (record = { ...record, ...data }), { count: 1 }),
      findUniqueOrThrow: async () => record,
    },
    case: { findUnique: async () => ({ classification: 'ROUTINE' }), findUniqueOrThrow: async () => ({ occurredAt: day }) },
    evidenceFile: {
      findMany: async () => [file('ev-1'), file('ev-2')],
    },
    fileTimeReading: { findMany: async () => [{ evidenceFileId: 'ev-1', outcome: 'FOUND', error: null, createdAt: day, times: [{ kind: 'CREATED', field: 'PDF CreationDate', written: 'D:20261201090000Z', local: '2026-12-01T09:00:00', offset: '+00:00' }] }] },
    mediaReading: { findMany: async () => [] },
    collectionStatement: { findMany: async () => [{ id: 'cs-1', evidenceFileId: 'ev-1', collectedAt: null, enteredAs: null, collectedBy: 'Asha Verma', source: null, statedById: 'insp-1', createdAt: day }] },
    timeExplanation: { findMany: async () => [] },
    user: { findMany: async () => [{ id: 'insp-1', name: 'Ravi Nair' }], findUniqueOrThrow: async () => ({ id: 'sup-1', name: 'Asha Rao', role: 'SUPERVISOR', policeStation: { name: 'Rohini' } }) },
    auditLog: { findMany: async (query: unknown) => ((auditQuery = query), []) },
  },
}));
// The checks of one file read many tables. They have their own tests, on a real database too.
mock.module('../src/case-export/export-checks.service.js', () => ({ checksForExport: async () => ({ about: '', files: [] }) }));
mock.module('../src/evidence/copies/working-copy.js', () => workingCopies());
mock.module('../src/storage/object-store.js', () => ({
  ...noStore,
  uploadStream: async (_key: string, body: Readable) => {
    const chunks: Buffer[] = [];
    for await (const chunk of body) chunks.push(Buffer.from(chunk as Buffer));
    zip = Buffer.concat(chunks);
  },
  downloadStream: async () => stored(),
  downloadAsBuffer: async () => Buffer.from('hello'),
}));
mock.module('../src/ledger/ledger-client.service.js', () => ({
  anchorOnLedger: async (payload: { payloadHash: string }) => {
    anchoredBeforeUpload = zip.length === 0;
    anchoredHash = payload.payloadHash;
    return ledgerUp ? { status: 'anchored', seq: '7', id: 'entry-7', entryHash: 'e'.repeat(64) } : null;
  },
}));
mock.module('../src/audit/audit.service.js', () => ({ audit: { record: async () => {} }, logAuditAction: async () => {} }));

/** The text of one entry of the last package. */
async function entry(name: string): Promise<string> {
  const opened = await yauzl.fromBufferPromise(zip);
  for await (const found of opened.eachEntry()) {
    if (found.fileName !== name) continue;
    const chunks: Buffer[] = [];
    for await (const chunk of await opened.openReadStreamPromise(found)) chunks.push(chunk as Buffer);
    return Buffer.concat(chunks).toString('utf-8');
  }
  throw new Error(`${name} is not in the package`);
}

const { createCaseExport } = await import('../src/case-export/case-export.service.js');

describe('createCaseExport', () => {
  it('writes a ZIP holding the manifest, the report and the evidence', async () => {
    const record = await createCaseExport('case-1', 'sup-1');
    expect(record).toMatchObject({ status: 'COMPLETED' });
    expect(zip.subarray(0, 2).toString()).toBe('PK');
    const listing = zip.toString('latin1');
    for (const name of ['manifest.json', 'report.pdf', 'evidence/fir.txt', 'evidence/2-fir.txt']) expect(listing).toContain(name);
  });

  it('says who asked for it, when, and for which files', async () => {
    await createCaseExport('case-1', 'sup-1', { evidenceIds: ['ev-1', 'ev-2'] });
    const manifest = JSON.parse(await entry('manifest.json'));
    expect(manifest).toMatchObject({
      exportId: 'export-1',
      requestedBy: { id: 'sup-1', name: 'Asha Rao', role: 'SUPERVISOR', station: 'Rohini' },
      filters: { evidenceIds: ['ev-1', 'ev-2'] },
    });
    expect(Date.parse(manifest.generatedAt)).toBeGreaterThan(0);

    await createCaseExport('case-1', 'sup-1');
    expect(JSON.parse(await entry('manifest.json')).filters).toEqual({ evidenceIds: null });
  });

  it('carries the ledger entry that holds its fingerprint', async () => {
    zip = Buffer.alloc(0);
    const record = await createCaseExport('case-1', 'sup-1');
    const anchor = JSON.parse(await entry('anchor.json'));
    const manifestHash = createHash('sha256').update(await entry('manifest.json')).digest('hex');
    expect(anchoredBeforeUpload).toBe(true);
    expect(anchor).toEqual({ manifestHash, ledgerEntryId: 'entry-7', ledgerSeq: 7, entryHash: 'e'.repeat(64) });
    expect(anchoredHash).toBe(manifestHash);
    expect(record).toMatchObject({ ledgerAnchorId: 'entry-7' });
  });

  it('says for each file what is known of the time before its upload, and what nobody has explained', async () => {
    firstType = 'image/jpeg';
    await createCaseExport('case-1', 'sup-1');
    firstType = 'text/plain';
    const [first, second] = JSON.parse(await entry('manifest.json')).files;
    expect(first.times.lines).toEqual([
      'From the file: The file says it was made on 1 December 2026, 09:00 (UTC+00:00).',
      'From the file: From that time to the upload: 20 days.',
      'From an officer: Ravi Nair states: collected by Asha Verma.',
      'From this server: This server received the file on 22 December 2026, 11:30 Indian time.',
    ]);
    expect(first.times.notExplained).toEqual(['More than 3 days may have passed between the time in the file and its upload.']);
    expect(second.times.notExplained).toEqual(['The file carries no time of its own.']);
    expect(second.times.note).toContain('cannot say what happened to it before');
  });

  it('carries the results of the checks with the places they rest on and what officers decided', async () => {
    findings = [finding('f2', 2, 'CONTRADICTED'), finding('f1', 1, 'UNVERIFIED')];
    failedRuns = [{ ...run(0), id: 'broken', error: 'A file could not be read from the store.', inputs: [{ evidenceVersionId: 'ev-1' }] }];
    await createCaseExport('case-1', 'sup-1');
    const [manifest, results] = [JSON.parse(await entry('manifest.json')), JSON.parse(await entry('comparisons.json'))];
    expect(manifest.comparisons).toMatchObject({ path: 'comparisons.json', count: 2, leftOut: 0, failedChecks: 1 });
    expect(results.findings).toHaveLength(2);
    expect(results.findings[0]).toMatchObject({
      outcome: 'CONTRADICTED', ruleId: 'FIN-INVOICE-TOTAL', ruleVersion: '1', replaced: false, calculation: 'INR 85,000.00 - INR 25,000.00 = INR 60,000.00',
      title: 'Total of invoice R17, revision 2, Delta Paper Works',
      sources: [{ value: 'INR 85,000.00', file: 'fir.txt', sha256: hello, place: 'page 2' }, { value: 'INR 25,000.00', file: '2-fir.txt', place: 'page 1' }],
      origin: { state: 'AUTHENTICATED', recordedBy: 'Ravi Nair' },
      decisions: [{ decision: 'ACCEPTED', by: 'Ravi Nair', at: day.toISOString() }],
    });
    // The first comparison and what was missing then stay readable, marked as replaced.
    expect(results.findings[1]).toMatchObject({ outcome: 'UNVERIFIED', replaced: true, missing: [expect.stringContaining('really comes from the supplier')], decisions: [] });
    expect(results.failedChecks).toEqual([{ error: 'A file could not be read from the store.', at: day.toISOString(), files: ['fir.txt'] }]);
    expect(manifest.files[0]).toMatchObject({ virusScan: 'CLEAN', virusScanner: 'clamav' });
  });

  it('leaves out results that rest on a file which is not in the package, and says how many', async () => {
    findings = [finding('f2', 2, 'CONTRADICTED'), finding('f3', 2, 'CONTRADICTED', 'ev-9')];
    failedRuns = [{ ...run(0), id: 'broken', error: 'x', inputs: [{ evidenceVersionId: 'ev-9' }] }];
    await createCaseExport('case-1', 'sup-1', { evidenceIds: ['ev-1', 'ev-2'] });
    const results = JSON.parse(await entry('comparisons.json'));
    expect(results).toMatchObject({ findingsLeftOut: 1, leftOut: [{ id: 'f3', code: 'FILE_NOT_LISTED' }], failedChecks: [] });
    expect(results.findings).toHaveLength(1);
  });

  it('names no protected person in a reason or a result', async () => {
    findings = [finding('f2', 2, 'CONTRADICTED')];
    protectedPeople = [{
      id: 'pc-1', personId: 'p-1', role: 'VICTIM', sensitivity: 'VICTIM_SEXUAL_OFFENCE',
      person: { fullName: 'Asha Verma', aliases: [], isMinor: false, identitySource: null, caseLinks: [] },
    }];
    await createCaseExport('case-1', 'sup-1');
    const text = await entry('comparisons.json');
    expect(text).toContain('[Protected person 1] read both pages with me');
    const listed = await entry('manifest.json');
    expect(listed).toContain('collected by [Protected person 1]');
    for (const all of [text, listed]) expect(all).not.toContain('Asha Verma');
    [findings, failedRuns, protectedPeople] = [[], [], []];
  });

  it('is still made, and says so, when the ledger is down', async () => {
    ledgerUp = false;
    expect(await createCaseExport('case-1', 'sup-1')).toMatchObject({ status: 'COMPLETED', ledgerAnchorId: null });
    expect(JSON.parse(await entry('anchor.json')).ledgerEntryId).toBeNull();
    ledgerUp = true;
  });

  it('stops when a listed file cannot be read', async () => {
    stored = () => {
      throw new Error('NoSuchKey');
    };
    await expect(createCaseExport('case-1', 'sup-1')).rejects.toThrow('could not be read');
    expect(updates.at(-1)).toMatchObject({ status: 'FAILED' });
  });

  it('stops when a stored file no longer matches its recorded hash', async () => {
    stored = () => Readable.from([Buffer.from('changed')]);
    await expect(createCaseExport('case-1', 'sup-1')).rejects.toThrow('no longer matches');
    expect(updates.at(-1)).toMatchObject({ status: 'FAILED' });
  });

  it('collects custody events recorded against evidence', () => {
    expect(auditQuery).toMatchObject({ where: { caseId: 'case-1', resourceType: { in: ['evidence', 'EvidenceFile'] } } });
  });
});
