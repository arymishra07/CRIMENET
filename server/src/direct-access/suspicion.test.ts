import { describe, expect, it } from 'bun:test';
import { suspicionOf, type Known, type Suspicion } from './suspicion.js';

const uploadedAt = new Date('2026-12-20T09:00:00Z');
const known = (more: Partial<Known> = {}): Known => ({
  kindOf: (_store, name) => ({ crimenet_app: 'APPLICATION', app: 'APPLICATION', crimenet_migrate: 'MIGRATION', crimenet: 'ROOT', root: 'ROOT', asha: 'PERSON' })[name] ?? null,
  separate: true, applicationKey: 'app', file: null, caseId: null, announced: null, firstWrite: true, notKept: false, ...more,
});
const original = 'cases/c1/e1/original.pdf';
const file = { id: 'e1', caseId: 'c1', uploadedAt, storageKey: original, keptAt: null };
const record = (kind: string, more: Record<string, unknown> = {}) => ({
  source: 'FILES', kind, at: new Date('2026-12-20T10:00:00Z'), account: 'asha', target: 'cases/c1/e1/original.pdf', result: 'DONE', detail: {}, ...more,
});
const row = (more: Record<string, unknown>, detail: Record<string, unknown> = {}) =>
  record('ROW', { source: 'DATABASE_ROWS', target: 'evidence_file:e1', ...more, detail: { txid: '77', operation: 'UPDATE', columns: ['sha512Hash'], fixedColumn: true, ...detail } });

describe('what counts as a change outside the application', () => {
  it('is any write to a stored original after it was received', () => {
    expect(suspicionOf(record('WRITE'), known({ file }))).toEqual({ subject: 'file:e1', kind: 'FILE', evidenceFileId: 'e1', caseId: 'c1' });
    expect(suspicionOf(record('DELETE', { account: 'app' }), known({ file }))?.subject).toBe('file:e1');
    expect(suspicionOf(record('WRITE', { account: 'app' }), known({ file }))?.subject).toBe('file:e1');
  });

  it('is not the one write by which the application received it', () => {
    expect(suspicionOf(record('WRITE', { account: 'app', at: new Date('2026-12-20T08:59:58Z') }), known({ file }))).toBeNull();
    expect(suspicionOf(record('WRITE', { at: new Date('2026-12-20T08:59:58Z') }), known({ file }))?.subject).toBe('file:e1');
  });

  it('is a second write with the same key, however soon it comes', () => {
    expect(suspicionOf(record('WRITE', { account: 'app', at: new Date('2026-12-20T09:00:01Z') }), known({ file, firstWrite: false }))?.subject).toBe('file:e1');
  });

  it('is every write and removal that the application did not write down beforehand', () => {
    const own = (kind: string, target: string) => record(kind, { account: 'app', target });
    for (const [kind, target] of [['WRITE', 'quarantine/e1/original.pdf'], ['WRITE', 'working/e1/copy.pdf'], ['WRITE', 'exports/c1/x.zip'], ['DELETE', 'working/e1/copy.pdf'], ['DELETE', 'quarantine/e1/original.pdf']] as const) {
      expect(suspicionOf(own(kind, target), known({ announced: true }))).toBeNull();
      expect(suspicionOf(own(kind, target), known({ announced: false, notKept: true }))?.kind).toBe('OBJECT');
      // The key of somebody else is never the application, whatever was written down.
      expect(suspicionOf({ ...own(kind, target), account: 'asha' }, known({ announced: true }))?.kind).toBe('OBJECT');
    }
  });

  it('is not the original being made some time after the upload, when that was written down', () => {
    const made = record('WRITE', { account: 'app' });
    expect(suspicionOf(made, known({ file, announced: true, firstWrite: false }))).toBeNull();
    expect(suspicionOf(made, known({ file, announced: false }))?.subject).toBe('file:e1');
  });

  it('is any later write to an original that was made, and every removal of one, written down or not', () => {
    const kept = { ...file, keptAt: new Date('2026-12-20T09:30:00Z') };
    expect(suspicionOf(record('WRITE', { account: 'app' }), known({ file: kept, announced: true }))?.subject).toBe('file:e1');
    expect(suspicionOf(record('DELETE', { account: 'app' }), known({ file: kept, announced: true }))?.subject).toBe('file:e1');
  });

  it('is a change to a file in quarantine, put with the file', () => {
    const inQuarantine = record('WRITE', { target: 'quarantine/e1/original.pdf' });
    expect(suspicionOf(inQuarantine, known({ file, announced: false }))).toMatchObject({ subject: 'file:e1', caseId: 'c1' });
    expect(suspicionOf({ ...inQuarantine, kind: 'DELETE', account: 'app' }, known({ file, announced: true }))).toBeNull();
  });

  it('shows a changed working copy to those who answer for the case', () => {
    expect(suspicionOf(record('WRITE', { target: 'working/e1/copy.pdf' }), known({ announced: false, caseId: 'c1' }))).toMatchObject({ subject: 'object:working/e1/copy.pdf', kind: 'OBJECT', caseId: 'c1' });
  });

  it('is not a refused request', () => {
    expect(suspicionOf(record('WRITE', { result: 'REFUSED 403' }), known({ file }))).toBeNull();
  });

  it('leaves the application its other files, and nobody else', () => {
    expect(suspicionOf(record('WRITE', { account: 'app', target: 'exports/x.zip' }), known())).toBeNull();
    expect(suspicionOf(record('WRITE', { target: 'exports/x.zip' }), known())).toMatchObject({ subject: 'object:exports/x.zip', kind: 'OBJECT' });
    expect(suspicionOf(record('BULK_DELETE', { account: 'app', target: null }), known())).toMatchObject({ subject: 'object:*' });
  });

  it('lets the application remove an FIR that never got a case, and only that', () => {
    const removal = record('DELETE', { account: 'app', target: 'intake/i1/original.pdf' });
    expect(suspicionOf(removal, known({ notKept: true }))).toBeNull();
    expect(suspicionOf(removal, known())?.kind).toBe('OBJECT');
    expect(suspicionOf({ ...removal, account: 'asha' }, known({ notKept: true }))?.kind).toBe('OBJECT');
  });

  it('is a changed row, put with its file or with its transaction', () => {
    expect(suspicionOf(row({}), known({ file }))).toMatchObject({ subject: 'file:e1', kind: 'FILE', caseId: 'c1' });
    expect(suspicionOf(row({ target: 'finding:f1' }, { caseId: 'c9' }), known())).toEqual({ subject: 'rows:77', kind: 'ROWS', evidenceFileId: null, caseId: 'c9' });
  });

  it('is not what a migration has to do, unless it changes what never changes', () => {
    const migrates = { account: 'crimenet_migrate' };
    expect(suspicionOf(row(migrates, { operation: 'INSERT' }), known())).toBeNull();
    expect(suspicionOf(row(migrates, { fixedColumn: false, columns: ['pageCount'] }), known({ file }))).toBeNull();
    expect(suspicionOf(row(migrates), known({ file }))?.kind).toBe('FILE');
    expect(suspicionOf(row(migrates, { operation: 'DELETE' }), known({ file }))?.kind).toBe('FILE');
  });

  it('is a change to the watch itself', () => {
    const watch: Suspicion = { subject: 'protection', kind: 'PROTECTION', evidenceFileId: null, caseId: null };
    const schema = (account: string, columns: string[]) => record('SCHEMA', { source: 'DATABASE_ROWS', account, target: 'public.evidence_file', detail: { columns } });
    expect(suspicionOf(schema('crimenet', ['evidence_file.direct_change']), known())).toEqual(watch);
    expect(suspicionOf(schema('crimenet', []), known())).toBeNull();
    expect(suspicionOf(schema('asha', []), known())).toEqual(watch);
    expect(suspicionOf(row({ target: 'direct_account:DATABASE:asha' }), known())).toEqual(watch);
    expect(suspicionOf(record('STATEMENT', { source: 'DATABASE_LOG', target: null, detail: { switches: true } }), known())).toEqual(watch);
    expect(suspicionOf(record('STATEMENT', { source: 'DATABASE_LOG', target: null }), known())).toBeNull();
    expect(suspicionOf(record('SETTING', { source: 'DATABASE_LOG', target: 'log_connections' }), known())).toEqual(watch);
    expect(suspicionOf(record('STORE_RULES', { target: 's3_PutBucketPolicy' }), known())).toEqual(watch);
    expect(suspicionOf(record('GAP', { source: 'DATABASE_ROWS', result: 'PROTECTION_OFF' }), known())).toEqual(watch);
  });

  it('is a time without records', () => {
    expect(suspicionOf(record('GAP', { result: 'LOST' }), known())).toMatchObject({ subject: 'records:FILES', kind: 'RECORDS' });
    expect(suspicionOf(record('GAP', { source: 'COLLECTOR', result: 'LATE' }), known())).toMatchObject({ subject: 'records:COLLECTOR' });
    expect(suspicionOf(record('UNREADABLE'), known())).toMatchObject({ subject: 'records:FILES' });
    expect(suspicionOf(record('WRITE', { result: 'REFUSED 403', detail: { oddName: true } }), known())).toMatchObject({ subject: 'records:FILES' });
  });

  it('is not a sign-in, which is only shown beside a change', () => {
    for (const kind of ['CONNECTED', 'DISCONNECTED', 'SIGN_IN_FAILED', 'REFUSED', 'STARTED', 'HEARTBEAT']) expect(suspicionOf(record(kind), known({ file }))).toBeNull();
  });
});
