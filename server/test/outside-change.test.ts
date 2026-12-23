/** A file changed without the application: found, locked, looked at by two people, and unlocked only when it is right again. */
import { afterAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import { createHash } from 'node:crypto';
import { fakeSession, serve } from './helpers/http.js';
import { noCopies } from './helpers/working-copies.js';

const hash = (kind: 'sha256' | 'sha512', text: string) => createHash(kind).update(text).digest('hex');
const uploadedAt = new Date('2026-12-20T08:00:00Z');

let session = fakeSession({ id: 'adm-1', role: 'ADMIN' });
let file: Record<string, any>;
let stored: { text: string | null; changedAt: Date; down: boolean };
let check: Record<string, any> | null;
let changes: Array<Record<string, any>>;
let records: Array<Record<string, any>>;
let accounts: Array<Record<string, any>>;
/** What the application wrote down before it wrote to the store. */
let notes: Array<Record<string, any>>;
let ledgerHash: string | null;
let alerts: string[];
let audits: Array<Record<string, any>>;
let recordings: Array<Record<string, any>>;
let watch: { id: number; judgedSeq: bigint; listAfter: string | null };

const value = (want: any) => (want && typeof want === 'object' && 'in' in want ? want.in : null);
const matches = (row: Record<string, any>, where: Record<string, any> = {}): boolean => Object.entries(where).every(([key, want]) => {
  if (key === 'AND') return (want as any[]).every((part) => matches(row, part));
  if (key === 'OR') return (want as any[]).some((part) => matches(row, part));
  if (want === null || typeof want !== 'object' || want instanceof Date) return want instanceof Date ? row[key]?.getTime() === want.getTime() : (row[key] ?? null) === want;
  if (value(want)) return value(want).includes(row[key]);
  if ('not' in want) return row[key] !== want.not;
  return (!('gt' in want) || row[key] > want.gt) && (!('gte' in want) || row[key] >= want.gte) && (!('lte' in want) || row[key] <= want.lte) && (!('lt' in want) || row[key] < want.lt);
});
const update = (rows: Array<Record<string, any>>) => async ({ where, data }: any) => {
  const hit = rows.filter((row) => matches(row, where));
  for (const row of hit) Object.assign(row, data);
  return { count: hit.length };
};

mock.module('../src/lib/auth.js', () => ({ auth: { api: { getSession: async () => session } } }));
mock.module('../src/lib/db.js', () => {
  const db: Record<string, any> = {
    $queryRaw: async (sql: TemplateStringsArray) => (sql.join('').includes('session_user') ? [{ name: 'crimenet_app' }] : [{ missing: [] }]),
    $transaction: async (work: (tx: unknown) => unknown) => work(db),
    case: { findUnique: async () => ({ id: 'c1', policeStationId: 'ps-1', classification: 'ROUTINE' }), findMany: async ({ where }: any) => (JSON.stringify(where).includes('ps-1') ? [{ id: 'c1' }] : []) },
    caseAssignment: { findFirst: async () => null, findMany: async () => [] },
    breakGlassGrant: { findFirst: async () => null, findMany: async () => [] },
    user: { findMany: async () => [{ id: 'adm-1', name: 'Admin One' }, { id: 'sup-1', name: 'Supervisor One' }] },
    evidenceFile: {
      findFirst: async ({ where }: any) => (file.id === where.id ? { ...file, storedCheck: check } : null),
      findUnique: async () => file, findMany: async ({ where }: any) => (matches(file, where) ? [{ ...file, storedCheck: check }] : []),
      updateMany: async (args: any) => update([file])(args), update: async (args: any) => update([file])(args), count: async () => 1,
    },
    firIntake: { findMany: async () => [] },
    recordingUpload: { findMany: async ({ where }: any) => recordings.filter((upload) => matches(upload, where)) },
    storedCopy: noCopies,
    announcedWrite: { findFirst: async () => notes[0] ?? null, findMany: async ({ where }: any) => notes.filter((note) => matches(note, where)) },
    $executeRaw: async (_sql: TemplateStringsArray, ids: string[], seqs: bigint[]) => ids.forEach((id, i) => { notes.find((note) => note.id === id)!.recordSeq = seqs[i]; }),
    storedFileCheck: {
      upsert: async ({ create, update: change }: any) => { check = check ? { ...check, ...change } : create; }, count: async () => 1,
      findMany: async () => [], findFirst: async () => check,
    },
    outsideChange: {
      findFirst: async ({ where }: any) => changes.find((change) => matches(change, where)) ?? null,
      findUnique: async ({ where }: any) => changes.find((change) => change.id === where.id) ?? null,
      findUniqueOrThrow: async ({ where }: any) => changes.find((change) => change.id === where.id)!,
      findMany: async ({ where }: any) => changes.filter((change) => matches(change, where)),
      create: async ({ data }: any) => { changes.push({ id: `o${changes.length + 1}`, state: 'OPEN', createdAt: new Date(), adminId: null, adminAt: null, adminNote: null, officerId: null, officerAt: null, officerNote: null, closedAt: null, ...data }); },
      update: async (args: any) => update(changes)(args), updateMany: async (args: any) => update(changes)(args),
    },
    directAccount: { findMany: async () => accounts },
    directRecord: {
      findMany: async ({ where, orderBy, take }: any) => {
        const found = records.filter((record) => matches(record, where)).sort((a, b) => Number(a.seq - b.seq));
        return (orderBy?.seq === 'desc' ? found.reverse() : found).slice(0, take);
      },
      groupBy: async ({ where }: any) => Object.values(Object.groupBy(records.filter((record) => matches(record, where)), (record) => record.target))
        .map((group) => ({ target: group![0]!.target, _min: { seq: group!.map((record) => record.seq).sort((a, b) => Number(a - b))[0] } })),
      findFirst: async ({ where, orderBy }: any) => records.filter((record) => matches(record, where)).at(orderBy?.seq === 'asc' ? 0 : -1) ?? null,
    },
    directWatch: { findUniqueOrThrow: async () => watch, update: async ({ data }: any) => { Object.assign(watch, data); } },
  };
  return { default: db };
});
mock.module('../src/direct-access/store-reader.js', () => ({
  hashStoredFile: async () => (stored.down ? { state: 'ERROR' } : stored.text === null ? { state: 'MISSING' }
    : { state: 'READ', sha256: hash('sha256', stored.text), sha512: hash('sha512', stored.text), size: BigInt(stored.text.length), changedAt: stored.changedAt }),
  listStored: async () => ({ objects: stored.text === null ? [] : [{ key: file.storageKey, size: BigInt(stored.text.length), changedAt: stored.changedAt }], last: null }),
}));
mock.module('../src/ledger/ledger-read.js', () => ({ ledgerRead: async () => (ledgerHash ? { payloadHash: ledgerHash } : null) }));
mock.module('../src/insider/system-alert.js', () => ({ raiseSystemAlert: async (kind: string, severity: string, subject: string) => void alerts.push(`${kind} ${severity} ${subject}`) }));
const record = async (event: Record<string, unknown>) => void audits.push(event);
mock.module('../src/audit/audit.service.js', () => ({ audit: { record, recordRead: record }, logAuditAction: record }));

const { directAccessRouter } = await import('../src/routes/direct-access.routes.js');
const { checkStoredFile, checkStoredFiles } = await import('../src/direct-access/stored-check.js');
const { judgeNewRecords, watchRecorder } = await import('../src/direct-access/judge.js');
const { openOrExtend } = await import('../src/direct-access/incidents.js');
const server = serve([['/api/direct-access', directAccessRouter]]);
afterAll(() => server.close());

const get = async (path: string) => { const answer = await fetch(`${server.url}/api/direct-access${path}`); return { status: answer.status, data: ((await answer.json()) as any).data }; };
const look = async (id: string, note = 'Read, and the store administrator was asked.') => {
  const answer = await fetch(`${server.url}/api/direct-access/changes/${id}/look`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ note }) });
  return { status: answer.status, data: ((await answer.json()) as any).data };
};
const as = (id: string, role: string, policeStationId = 'ps-1') => { session = fakeSession({ id, role, policeStationId }); };

let seq = 0n;
const add = (more: Record<string, any>) => {
  seq += 1n;
  records.push({ seq, source: 'FILES', kind: 'WRITE', at: new Date(), account: 'asha', address: '172.18.0.1', program: 'aws-cli', target: file.storageKey, result: 'DONE', detail: { operation: 's3_PutObject', took: 20 }, ...more });
};
const beat = (at: Date) => add({ source: 'COLLECTOR', kind: 'HEARTBEAT', at, account: null, target: null, result: null, detail: { state: { FILES: 'LIVE', DATABASE_LOG: 'LIVE', DATABASE_ROWS: 'LIVE' }, forward: 'OFF' } });

beforeEach(() => {
  as('adm-1', 'ADMIN');
  file = {
    id: 'e1', caseId: 'c1', originalFileName: 'a.pdf', declaredMimeType: 'application/pdf', detectedMimeType: 'application/pdf', sizeBytes: 4n, sha256Hash: hash('sha256', 'good'),
    sha512Hash: hash('sha512', 'good'), storageKey: 'cases/c1/e1/original.pdf', origin: 'UPLOAD', uploadedById: 'u1', uploadedAt, isTripwire: false, changedOutsideAt: null,
  };
  stored = { text: 'good', changedAt: uploadedAt, down: false };
  [check, ledgerHash] = [null, file.sha256Hash];
  [changes, records, alerts, audits, recordings, notes] = [[], [], [], [], [], []];
  accounts = [{ store: 'DATABASE', name: 'crimenet_app', kind: 'APPLICATION', endedAt: null }, { store: 'FILES', name: 'asha', kind: 'PERSON', endedAt: null }, { store: 'DATABASE', name: 'asha', kind: 'PERSON', endedAt: null }, { store: 'FILES', name: 'rootkey', kind: 'ROOT', endedAt: null }];
  seq = 0n;
  watch = { id: 1, judgedSeq: 0n, listAfter: null };
  beat(uploadedAt);
  beat(new Date());
});

describe('checking a stored file again', () => {
  it('writes down the last good check and changes nothing', async () => {
    expect((await checkStoredFile('e1'))?.found).toMatchObject({ check: 'MATCH', changed: 'NOTHING' });
    expect(check).toMatchObject({ result: 'MATCH' });
    expect(check!.lastGoodAt).toBeInstanceOf(Date);
    expect([file.changedOutsideAt, changes, alerts]).toEqual([null, [], []]);
  });

  it('locks a changed file, opens one incident and tells the time between the two checks', async () => {
    await checkStoredFile('e1');
    const lastGood = check!.lastGoodAt;
    stored.text = 'evil';
    await checkStoredFile('e1');
    await checkStoredFile('e1');
    expect(file.changedOutsideAt).toBeInstanceOf(Date);
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ subject: 'file:e1', caseId: 'c1', windowFrom: lastGood, found: { changed: 'FILE', recordedSha256: file.sha256Hash, presentSha256: hash('sha256', 'evil') } });
    expect(check!.lastGoodAt).toBe(lastGood);
    expect(alerts[0]).toBe('OUTSIDE_CHANGE CRITICAL file:e1');
  });

  it('says that the row was changed when the ledger still confirms the bytes', async () => {
    file.sha256Hash = hash('sha256', 'something else');
    expect((await checkStoredFile('e1'))?.found).toMatchObject({ check: 'MISMATCH', changed: 'ROW' });
  });

  it('sees a changed name, although no trigger said so', async () => {
    await checkStoredFile('e1');
    file.originalFileName = 'b.pdf';
    expect((await checkStoredFile('e1'))?.found).toMatchObject({ check: 'MISMATCH', changed: 'ROW' });
  });

  it('calls a failed check an error, and never good', async () => {
    await checkStoredFile('e1');
    const lastGood = check!.lastGoodAt;
    stored.down = true;
    expect((await checkStoredFile('e1'))?.found).toMatchObject({ check: 'ERROR', changed: null });
    expect(check).toMatchObject({ result: 'ERROR', lastGoodAt: lastGood });
    expect(changes).toEqual([]);
  });

  it('goes over all files within its limits', async () => {
    expect(await checkStoredFiles(1000n, 1000)).toMatchObject({ checked: 1, bad: 0, notChecked: 0, bytes: '4' });
    stored = { text: 'evil', changedAt: new Date(), down: false };
    expect(await checkStoredFiles(1000n, 1000)).toMatchObject({ checked: 1, bad: 1 });
    expect(await checkStoredFiles(0n, 1000)).toMatchObject({ checked: 0 });
  });
});

describe('a write that the application did not announce', () => {
  const change = async () => {
    await checkStoredFile('e1');
    stored = { text: 'evil', changedAt: new Date(), down: false };
    add({});
    await judgeNewRecords();
  };

  it('is found at once, with the account that is recorded for it', async () => {
    await change();
    const { data } = await get('/changes/o1');
    expect(data).toMatchObject({ attribution: 'ACCOUNT_RECORDED', named: [{ account: 'asha', holder: 'PERSONAL', address: '172.18.0.1', exact: true }], found: { changed: 'FILE' }, gaps: [] });
    expect(file.changedOutsideAt).not.toBeNull();
    expect(watch.judgedSeq).toBe(seq);
  });

  it('is an incident even with the same bytes, but locks nothing', async () => {
    add({});
    await judgeNewRecords();
    expect(changes[0]).toMatchObject({ subject: 'file:e1', found: { check: 'MATCH' } });
    expect(file.changedOutsideAt).toBeNull();
  });

  it('locks the file when it cannot be checked', async () => {
    stored.down = true;
    add({});
    await judgeNewRecords();
    expect(file.changedOutsideAt).not.toBeNull();
  });

  it('names a shared key as shared, and says when nothing was recorded', async () => {
    await checkStoredFile('e1');
    stored = { text: 'evil', changedAt: new Date(), down: false };
    await checkStoredFile('e1');
    expect((await get('/changes/o1')).data.attribution).toBe('NOT_RECORDED');
    add({ account: 'rootkey' });
    expect((await get('/changes/o1')).data.attribution).toBe('SHARED_ACCOUNT');
  });

  it('finds the one record that matters among thousands of ordinary uploads after it', async () => {
    await change();
    for (let i = 0; i < 6000; i++) add({ account: 'crimenet', target: `cases/c1/x${i}/original.pdf` });
    expect((await get('/changes/o1')).data).toMatchObject({ attribution: 'ACCOUNT_RECORDED', named: [{ account: 'asha' }] });
  });

  it('does not name the application for its own upload when somebody removes the file before the first check', async () => {
    add({ at: new Date(uploadedAt.getTime() - 500), account: process.env.S3_ACCESS_KEY_ID });
    stored.text = null;
    add({ kind: 'DELETE', detail: { operation: 's3_DeleteObject', took: 5 } });
    await judgeNewRecords();
    const { data } = await get('/changes/o1');
    expect([data.attribution, data.named.map((act: any) => [act.account, act.operation])]).toEqual(['ACCOUNT_RECORDED', [['asha', 's3_DeleteObject']]]);
  });

  it('is not the removal of a recording by the application once its upload has ended, but is one while the upload runs', async () => {
    const [ended, running] = ['cases/c1/r1/original.mp4', 'cases/c1/r2/original.mp4'];
    recordings = [{ storageKey: ended, endedAt: new Date() }, { storageKey: running, endedAt: null }];
    const removal = { kind: 'DELETE', account: process.env.S3_ACCESS_KEY_ID, detail: { operation: 's3_DeleteObject', took: 5 } };
    add({ ...removal, target: ended });
    await judgeNewRecords();
    expect(changes).toEqual([]);
    add({ ...removal, target: running });
    await judgeNewRecords();
    expect(changes.map(({ subject }) => subject)).toEqual([`object:${running}`]);
  });

  it('is found when somebody uses the key of the application, seconds after the upload', async () => {
    const own = { account: process.env.S3_ACCESS_KEY_ID };
    add({ at: new Date(uploadedAt.getTime() - 500), ...own });
    stored = { text: 'evil', changedAt: new Date(uploadedAt.getTime() + 1000), down: false };
    add({ at: stored.changedAt, ...own });
    await judgeNewRecords();
    const { data } = await get('/changes/o1');
    expect([data.attribution, data.named.length, data.found.changed]).toEqual(['SHARED_ACCOUNT', 1, 'FILE']);
  });

  it('takes one write of the application for each note of it, and no second one', async () => {
    const [at, own] = [new Date(), { account: process.env.S3_ACCESS_KEY_ID, target: 'quarantine/new/original.pdf' }];
    notes.push({ id: 'n1', storageKey: own.target, kind: 'WRITE', announcedAt: at, endedAt: at, recordSeq: null });
    add({ at, ...own });
    await judgeNewRecords();
    expect([changes, notes[0]!.recordSeq]).toEqual([[], seq]);
    // The same key, in the same second.
    add({ at, ...own });
    await judgeNewRecords();
    expect(changes).toMatchObject([{ subject: `object:${own.target}`, kind: 'OBJECT' }]);
  });

  it('does not take a note for one file as leave to write another, or to remove it', async () => {
    const at = new Date();
    notes.push({ id: 'n1', storageKey: 'quarantine/new/original.pdf', kind: 'WRITE', announcedAt: at, endedAt: null, recordSeq: null });
    add({ at, account: process.env.S3_ACCESS_KEY_ID, target: 'cases/c1/evidence/other/original.pdf' });
    add({ at, account: process.env.S3_ACCESS_KEY_ID, target: 'quarantine/new/original.pdf', kind: 'DELETE', detail: { operation: 's3_DeleteObject', took: 5 } });
    await judgeNewRecords();
    expect(changes.map(({ subject }) => subject)).toEqual(['object:cases/c1/evidence/other/original.pdf', 'object:quarantine/new/original.pdf']);
  });

  it('names whoever removes a working copy after a reader had found it changed', async () => {
    const target = 'working/e1/copy.pdf';
    const [changedAt, foundAt] = [new Date(Date.now() - 60_000), new Date(Date.now() - 30_000)];
    const report = async () => { const { data } = await get('/changes/o1'); return [data.attribution, data.named.map((act: any) => `${act.account} ${act.operation}`).sort()]; };
    await openOrExtend({ subject: `object:${target}`, kind: 'OBJECT', evidenceFileId: null, caseId: 'c1' }, { from: uploadedAt, to: foundAt }, {
      check: 'MISMATCH', changed: 'FILE', recordedSha256: file.sha256Hash, presentSha256: hash('sha256', 'evil'), recordedSizeBytes: '4', presentSizeBytes: '4',
      storeChangedAt: changedAt.toISOString(), checkedAt: foundAt.toISOString(),
    }, true);
    add({ target, kind: 'DELETE', account: 'rootkey', detail: { operation: 's3_DeleteObject', took: 5 } });
    await judgeNewRecords();
    // Who changed the bytes is still not known, and the one who removed them is not the answer to that.
    expect(await report()).toEqual(['NOT_RECORDED', ['rootkey s3_DeleteObject']]);
    add({ at: changedAt, target });
    await judgeNewRecords();
    expect(await report()).toEqual(['SEVERAL_ACCOUNTS', ['asha s3_PutObject', 'rootkey s3_DeleteObject']]);
  });

  it('does not report the installation of the recorder itself', async () => {
    records.length = 0;
    add({ source: 'DATABASE_ROWS', kind: 'SCHEMA', target: 'evidence_file', detail: { columns: ['evidence_file.direct_change'] } });
    add({ source: 'DATABASE_LOG', kind: 'GAP', result: 'RESTARTED', target: null, detail: { from: uploadedAt.toISOString() } });
    beat(new Date());
    await judgeNewRecords();
    expect(changes).toEqual([]);
    add({ source: 'DATABASE_ROWS', kind: 'SCHEMA', target: 'evidence_file', detail: { columns: ['evidence_file.direct_change'] } });
    await judgeNewRecords();
    expect(changes).toMatchObject([{ subject: 'protection' }]);
  });

  it('says that records are missing when the recorder was away', async () => {
    await checkStoredFile('e1');
    records.length = 0;
    beat(new Date(Date.now() - 600_000));
    stored = { text: 'evil', changedAt: new Date(), down: false };
    expect(await watchRecorder()).toBe(true);
    expect(changes[0]).toMatchObject({ subject: 'records:COLLECTOR', kind: 'RECORDS' });
    await checkStoredFile('e1');
    expect((await get('/changes/o2')).data).toMatchObject({ attribution: 'RECORDS_MISSING', gaps: [{ source: 'COLLECTOR', how: 'AWAY' }] });
  });
});

describe('two people look', () => {
  beforeEach(async () => {
    await checkStoredFile('e1');
    stored.text = 'evil';
    await checkStoredFile('e1');
  });

  it('stays locked after both have looked, until the good file is back', async () => {
    expect((await get('/changes/o1')).data.mayLookAs).toBe('ADMINISTRATOR');
    expect((await look('o1')).status).toBe(200);
    expect((await look('o1')).status).toBe(403);
    as('sup-1', 'SUPERVISOR');
    expect((await look('o1')).data).toMatchObject({ state: 'OPEN', administrator: { name: 'Admin One' }, officer: { name: 'Supervisor One' } });
    expect(file.changedOutsideAt).not.toBeNull();
    stored.text = 'good';
    await checkStoredFile('e1');
    expect(changes[0]!.state).toBe('CLOSED');
    expect(file.changedOutsideAt).toBeNull();
    expect(audits.filter((entry) => entry.resourceType === 'outside_change' && entry.metadata?.lookedAs)).toHaveLength(2);
  });

  it('is not unlocked by a good file alone', async () => {
    stored.text = 'good';
    await checkStoredFile('e1');
    expect(file.changedOutsideAt).not.toBeNull();
    await look('o1');
    expect(file.changedOutsideAt).not.toBeNull();
    as('sup-1', 'SUPERVISOR');
    expect((await look('o1')).data.state).toBe('CLOSED');
    expect(file.changedOutsideAt).toBeNull();
  });

  it('has to be looked at again when something new happens', async () => {
    await look('o1');
    add({ at: new Date() });
    stored.text = 'worse';
    await judgeNewRecords();
    expect(changes[0]!.adminId).toBeNull();
  });

  it('is only for the officer in charge, not for another station or an investigator', async () => {
    as('sup-9', 'SUPERVISOR', 'ps-9');
    expect((await get('/changes/o1')).status).toBe(404);
    expect((await get('/changes?state=OPEN')).data).toEqual([]);
    expect((await look('o1')).status).toBe(404);
    as('ins-1', 'INSPECTOR');
    expect((await get('/changes?state=OPEN')).status).toBe(403);
    as('log-1', 'AUDIT_LOGGER');
    expect((await get('/changes/o1')).data.mayLookAs).toBeNull();
    expect((await look('o1')).status).toBe(403);
  });

  it('is looked at by the head of the station as by its supervisor', async () => {
    as('head-1', 'STATION_HEAD');
    expect((await get('/changes/o1')).data.mayLookAs).toBe('OFFICER');
    expect((await look('o1')).status).toBe(200);
    expect(changes[0]!.officerId).toBe('head-1');
  });

  it('is shown to the cyber security head of the station without the case, the file or what was written about it', async () => {
    add({ at: new Date() });
    add({ at: new Date(), result: 'REFUSED 403' });
    await look('o1', 'The bill of Sunita was opened');
    audits.length = 0;
    as('cyb-1', 'CYBER_SECURITY_HEAD');
    const { status, data } = await get('/changes/o1');
    expect(status).toBe(200);
    expect(data).toMatchObject({
      about: '', caseId: null, evidenceFileId: null, administrator: { name: 'Admin One', note: '' }, officer: null, mayLookAs: null,
      found: { changed: 'FILE', recordedSha256: hash('sha256', 'good'), presentSha256: hash('sha256', 'evil') },
    });
    expect([...data.named, ...data.others].map((act: any) => [act.account, act.target])).toContainEqual(['asha', null]);
    expect(data.refused).toMatchObject([{ account: 'asha', address: '172.18.0.1', target: null }]);
    const list = await get('/changes?state=OPEN');
    expect(list.data).toMatchObject([{ id: 'o1', about: '', caseId: null, evidenceFileId: null, administrator: { note: '' } }]);
    // Asked for by a case or a file the answer is the same, so it does not tell which one it is about.
    for (const query of ['caseId=c1', 'caseId=c2', 'evidenceFileId=e1', 'evidenceFileId=e2']) expect((await get(`/changes?state=OPEN&${query}`)).data).toEqual(list.data);
    expect(JSON.stringify([data, list.data])).not.toMatch(/"c1"|"e1"|cases\/|a\.pdf|Sunita/);
    expect((await get('/state')).status).toBe(200);
    expect((await look('o1')).status).toBe(403);
    // Who read about which case stays in the audit log.
    expect(audits).toContainEqual(expect.objectContaining({ action: 'READ', caseId: 'c1', resourceType: 'outside_change' }));
  });

  it('is not shown to the cyber security head of another station, of none, or when it is about no case', async () => {
    for (const station of ['ps-9', null]) {
      as('cyb-1', 'CYBER_SECURITY_HEAD', station as string);
      expect((await get('/changes?state=OPEN')).data).toEqual([]);
      expect((await get('/changes/o1')).status).toBe(404);
    }
    changes[0]!.caseId = null;
    as('cyb-1', 'CYBER_SECURITY_HEAD');
    expect((await get('/changes?state=OPEN')).data).toEqual([]);
    expect((await get('/changes/o1')).status).toBe(404);
    for (const role of ['UPLOADER', 'PROSECUTOR', 'FORENSIC_EXPERT', 'ANALYST']) {
      as('x', role);
      for (const path of ['/state', '/changes?state=OPEN', '/changes/o1']) expect([role, path, (await get(path)).status]).toEqual([role, path, 403]);
    }
  });

  it('needs a sentence about what was found', async () => {
    expect((await look('o1', 'ok')).status).toBe(400);
  });
});

describe('a changed name', () => {
  it('counts as it is once both have looked, because the bytes are right', async () => {
    await checkStoredFile('e1');
    file.originalFileName = 'b.pdf';
    await checkStoredFile('e1');
    await look('o1');
    as('sup-1', 'SUPERVISOR');
    expect((await look('o1')).data).toMatchObject({ state: 'CLOSED', found: { changed: 'ROW' } });
    expect((await checkStoredFile('e1'))?.found.check).toBe('MATCH');
  });
});

describe('a changed row that no trigger wrote down', () => {
  const minutes = (count: number) => new Date(Date.now() - count * 60_000);
  const statement = (account: string, at: Date, commands = ['UPDATE']) => add({ source: 'DATABASE_LOG', kind: 'STATEMENT', account, at, target: 'evidence_file', result: null, detail: { commands, tables: ['evidence_file'] } });
  const off = (from: Date, at: Date) => add({ source: 'DATABASE_ROWS', kind: 'GAP', result: 'PROTECTION_OFF', at, account: null, target: null, detail: { from: from.toISOString() } });
  const report = async () => {
    check!.lastGoodAt = minutes(30);
    file.originalFileName = 'other.pdf';
    await checkStoredFile('e1');
    return (await get('/changes/o1')).data;
  };
  beforeEach(async () => { accounts.push({ store: 'DATABASE', name: 'crimenet', kind: 'ROOT', endedAt: null }); await checkStoredFile('e1'); });

  it('is put down to a statement only if it came while the triggers were off', async () => {
    statement('asha', minutes(20));
    statement('crimenet', minutes(10));
    off(new Date(minutes(10).getTime() - 20), new Date(minutes(10).getTime() + 20));
    const data = await report();
    expect([data.attribution, data.named.map((act: any) => act.account), data.others.map((act: any) => act.account)]).toEqual(['SHARED_ACCOUNT', ['crimenet'], ['asha']]);
  });

  it('is put down to nobody when the triggers were off a second time and no statement is known from then', async () => {
    statement('crimenet', minutes(10));
    off(new Date(minutes(10).getTime() - 20), new Date(minutes(10).getTime() + 20));
    off(minutes(5), minutes(4));
    expect(await report()).toMatchObject({ attribution: 'RECORDS_MISSING', named: [], others: [{ account: 'crimenet' }] });
  });

  it('knows a text of several statements by its beginning', async () => {
    statement('crimenet', minutes(10), ['ALTER', 'UPDATE']);
    off(new Date(minutes(10).getTime() + 900), new Date(minutes(10).getTime() + 1000));
    expect(await report()).toMatchObject({ attribution: 'SHARED_ACCOUNT', named: [{ account: 'crimenet' }] });
  });

  it('keeps the time in which it happened, however often the file is checked afterwards', async () => {
    const { windowTo } = await report();
    await Bun.sleep(5);
    await checkStoredFile('e1');
    expect((await get('/changes/o1')).data.windowTo).toBe(windowTo);
  });
});

describe('the state of recording', () => {
  it('says plainly when one account is shared', async () => {
    accounts = [];
    expect((await get('/state')).data).toMatchObject({ recorder: 'RUNNING', accounts: { database: 'SHARED', files: 'SHARED' } });
    const { directAccessNote } = await import('../src/direct-access/accounts.js');
    expect(await directAccessNote()).toBe('one shared account: a direct change could not be traced to a person');
  });
});
