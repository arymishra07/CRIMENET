/** The FIR in a package of the case: under its own heading, in its own folder, with its fingerprint and its custody. All data is invented. */
import { describe, expect, it, mock } from 'bun:test';
import { Readable } from 'node:stream';
import { createHash } from 'node:crypto';
import { readingsOf } from './helpers/archive.js';
import { noStore, workingCopies } from './helpers/working-copies.js';

type Row = Record<string, any>;
const HEADING = 'FIR (the complaint, not evidence)';
const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const file = (id: string, over: Row = {}) => ({
  id, caseId: 'case-1', originalFileName: `${id}.txt`, detectedMimeType: 'text/plain', storageKey: id, sizeBytes: 5n, sha256Hash: sha(id), sha512Hash: `512-${id}`, scanStatus: 'CLEAN', scanEngine: 'clamav',
  processingStatus: 'COMPLETED', processingError: null, pageCount: null, ledgerTxId: null, uploadedAt: new Date('2026-12-05T10:00:00Z'), version: null, sourceType: null, firStanding: 'NOT_FORM', isTripwire: false, ...over,
});
const files = [file('bill'), file('complaint', { sourceType: 'FIR', firStanding: 'FORM' }), file('maybe', { firStanding: 'FORM' }), file('unread', { firStanding: null }),
  file('silent', { originalFileName: 'silent.docx', detectedMimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' })];
mock.module('../src/lib/db.js', () => ({
  default: {
    evidenceFile: { findMany: async () => files, updateMany: async () => ({ count: 1 }) },
    evidenceStageLog: { findFirst: async () => null },
    caseNarrativeEmbedding: { findMany: async () => [] },
    evidencePage: { findMany: async () => [] },
  },
}));
mock.module('../src/dlp/tripwire-scope.js', () => ({ dropDecoys: async (_kind: string, rows: Row[]) => rows, decoyIds: async () => [], notDecoy: () => ({}) }));
mock.module('../src/evidence/copies/working-copy.js', () => workingCopies());
mock.module('../src/storage/object-store.js', () => ({ ...noStore, downloadStream: async (key: string) => Readable.from([Buffer.from(key)]), downloadAsBuffer: async () => Buffer.alloc(0), uploadStream: async () => {} }));

const { planFiles } = await import('../src/case-export/package-plan.js');
const { buildExportManifest } = await import('../src/case-export/export-manifest.service.js');
const { generatePdfReport } = await import('../src/case-export/export-pdf.service.js');

const protection = { withoutName: 0, stillNamed: () => false, doubt: () => null, mask: (text: string) => text, rulesHash: 'x' } as never;
const results = { version: '1', about: '', findings: [], findingsLeftOut: 0, leftOut: [], failedChecks: [] } as never;
const custody = [{ action: 'EVIDENCE_UPLOAD', createdAt: new Date(0), userId: 'u1', actorType: 'USER', purpose: 'Received the complaint', resourceType: 'evidence', resourceId: 'complaint' }];
const who = { id: 'u1', name: 'Asha Rao', role: 'INSPECTOR', station: 'Invented station' };

async function made() {
  const planned = await planFiles('case-1', null, protection, (text) => text);
  const manifest = buildExportManifest('case-1', { exportId: 'e1', requestedBy: who, approval: null, filters: { evidenceIds: null } }, planned, { json: '{}', content: results }, custody as never);
  const pdf = await generatePdfReport({ manifest, anchor: { manifestHash: 'x', ledgerEntryId: null, ledgerSeq: null, entryHash: null } as never, results });
  return { manifest, report: (await readingsOf(pdf)).join('\n') };
}

describe('the FIR in an export', () => {
  it('stands under its own heading and never in the index of evidence', async () => {
    const { report } = await made();
    const pages = report.split('\n').join(' ');
    expect(pages).toContain(HEADING);
    const own = pages.lastIndexOf(HEADING);
    const evidence = pages.lastIndexOf('Evidence Files Index');
    const place = (name: string) => pages.lastIndexOf(`${name}.txt`, pages.lastIndexOf('Results of Checks'));
    expect(own).toBeGreaterThan(-1);
    for (const name of ['complaint', 'maybe']) expect(place(name)).toBeGreaterThan(own);
    for (const name of ['bill', 'unread']) expect(place(name) > evidence && (evidence > own || place(name) < own)).toBe(true);
    expect(pages).toContain(sha('complaint'));
    expect(pages).toContain('Received the complaint');
    expect(pages).toContain('Nobody has said yet whether this file is an FIR');
  });

  it('is said of each file in the signed list, and its copy is not in the folder of the evidence', async () => {
    const { manifest } = await made();
    const by = Object.fromEntries(manifest.files.map((entry) => [entry.id, entry as Row]));
    expect(Object.fromEntries(Object.entries(by).map(([id, entry]) => [id, entry['what']?.kind]))).toEqual({ bill: 'EVIDENCE', complaint: 'FIR', maybe: 'FIR_SUSPECTED', unread: 'EVIDENCE', silent: 'EVIDENCE' });
    expect(by['silent']!['what']).toEqual({ kind: 'EVIDENCE', note: expect.stringMatching(/Nobody has said/) });
    expect(by['complaint']).toMatchObject({ sha256Hash: sha('complaint'), copy: { path: 'fir/complaint.txt' } });
    expect(by['bill']!['copy'].path).toBe('evidence/bill.txt');
    expect(by['unread']!['what'].note).toMatch(/not.*checked/i);
    expect(manifest.chainOfCustody).toMatchObject([{ details: 'Received the complaint' }]);
  });
});
