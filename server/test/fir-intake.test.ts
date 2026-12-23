/** An FIR given before its case: who can see it, what it can become, and what happens when no case comes. */
import { afterAll, beforeEach, describe, expect, mock, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { inMemory } from './helpers/file-store.js';
import { fakeSession, serve } from './helpers/http.js';

type Row = Record<string, any>;
const HOUR = 3_600_000;
const real = await import('../src/env.js');
const env: Row = { ...real.env, DOCUMENT_ANALYSIS_SERVICE_URL: 'http://127.0.0.1:9', INTERNAL_SERVICE_KEY: 'test-key', EVIDENCE_MAX_MB: 1, FIR_INTAKE_HOURS: 72, ALLOW_UNSCANNED_FILES: false };
mock.module('../src/env.js', () => ({ ...real, env }));

let session = fakeSession({ id: 'asha', role: 'INSPECTOR', policeStationId: 'ps-1' });
const as = (id: string, role = 'INSPECTOR') => { session = fakeSession({ id, role, policeStationId: 'ps-1' }); };
mock.module('../src/lib/auth.js', () => ({ auth: { api: { getSession: async () => session } } }));

const db: Record<string, Row[]> = {};
const matches = (row: Row, where: Row = {}): boolean => Object.entries(where).every(([key, want]) => {
  if (key === 'OR') return want.some((part: Row) => matches(row, part));
  if (key === 'evidenceFileId_place') return matches(row, want);
  if (want && typeof want === 'object' && !(want instanceof Date)) {
    if ('gt' in want) return row[key] > want.gt;
    if ('lte' in want) return row[key] <= want.lte;
    if ('in' in want) return want.in.includes(row[key]);
    if ('not' in want) return row[key] != null && row[key] !== want.not;
  }
  return row[key] === want || (want === null && row[key] === undefined);
});
const table = (name: string) => {
  const rows = () => (db[name] ??= []);
  const find = async ({ where }: Row = {}) => rows().find((row) => matches(row, where)) ?? null;
  return {
    findFirst: find, findUnique: find, findUniqueOrThrow: find,
    findMany: async ({ where }: Row = {}) => rows().filter((row) => matches(row, where)),
    count: async ({ where }: Row = {}) => rows().filter((row) => matches(row, where)).length,
    create: async ({ data }: Row) => {
      const row = { id: `${name}-${rows().length + 1}`, state: 'OPEN', ledgerState: 'PENDING', ledgerTxId: null, reading: null, readAt: null, readError: null, bytesRemovedAt: null, isTripwire: false, createdAt: new Date(), ...data };
      rows().push(row);
      return row;
    },
    createMany: async ({ data }: Row) => void rows().push(...data.map((row: Row) => ({ createdAt: new Date(), reason: null, chosenById: null, ...row }))),
    update: async ({ where, data }: Row) => Object.assign((await find({ where }))!, data),
    upsert: async ({ where, create, update: data }: Row) => { const row = await find({ where }); if (row) return Object.assign(row, data); rows().push({ id: `${name}-${rows().length + 1}`, ...create }); return rows().at(-1); },
    updateMany: async ({ where, data }: Row) => { const found = rows().filter((row) => matches(row, where)); found.forEach((row) => Object.assign(row, data)); return { count: found.length }; },
  };
};
/** The database fails before anything is written, or its answer is lost after it was. */
let broken: 'before' | 'after' | null = null;
const client: Row = new Proxy({}, {
  get: (_target, name: string) => name === 'then' ? undefined
    : name === '$transaction' ? async (work: (tx: Row) => Promise<unknown>) => {
      if (broken === 'before') throw new Error('the database is away');
      const before = Object.fromEntries(Object.entries(db).map(([key, rows]) => [key, rows.map((row) => ({ ...row }))]));
      return work(client).catch((error: unknown) => { for (const key of Object.keys(db)) db[key] = before[key] ?? []; throw error; })
        .then((result) => { if (broken === 'after') throw new Error('the answer was lost'); return result; });
    } : table(name),
});
mock.module('../src/lib/db.js', () => ({ default: client }));

const { files: store, objects, reader } = inMemory();
mock.module('../src/storage/object-store.js', () => objects);
mock.module('../src/direct-access/store-reader.js', () => reader);
let scan: Row = { state: 'CLEAN', engine: 'clamav' };
mock.module('../src/evidence/virus-scan.js', () => ({ NOT_SCANNED: { state: 'SCAN_UNAVAILABLE', engine: null }, startVirusScan: () => ({ write: async () => {}, end: () => {}, abort: () => {}, result: Promise.resolve(scan) }) }));
const audited: Row[] = [];
const record = async (event: Row) => void audited.push(event);
mock.module('../src/audit/audit.service.js', () => ({ audit: { record, recordRead: record }, logAuditAction: record }));
mock.module('../src/graph/request-projection.js', () => ({ requestZoneRefresh: async () => {}, requestGraphProjection: async () => {} }));
const anchored: Row[] = [];
mock.module('../src/ledger/ledger-client.service.js', () => ({ anchorOnLedger: async (entry: Row) => (anchored.push(entry), { status: 'anchored', seq: '7', id: 'entry-7' }) }));
const realFetch = globalThis.fetch;
const readings = await Bun.file(new URL('./fixtures/fir-readings.json', import.meta.url)).json();
let service: () => Response = () => Response.json(readings);
globalThis.fetch = (async (input: any, init: any) => (String(input).startsWith('http://127.0.0.1:9/') ? service() : realFetch(input, init))) as typeof fetch;

const { firIntakeRouter } = await import('../src/routes/fir.routes.js');
const { caseRouter } = await import('../src/routes/case.routes.js');
const { anchorIntake, noteNotRead, readIntake } = await import('../src/evidence/fir-intake-reading.js');
const { endUnusedIntakes } = await import('../src/evidence/fir-intake.service.js');
const server = serve([['/api/fir-intakes', firIntakeRouter], ['/api/cases', caseRouter]]);
afterAll(() => { server.close(); globalThis.fetch = realFetch; });

const PDF = Buffer.from('%PDF-1.4 an invented report');
const ask = async (method: string, path: string, body?: unknown) => {
  const response = await fetch(`${server.url}${path}`, {
    method, body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined,
    headers: body && !(body instanceof FormData) ? { 'content-type': 'application/json' } : {},
  });
  return { status: response.status, ...((await response.json()) as Row) } as Row;
};
const give = (bytes = PDF, name = 'fir.pdf', type = 'application/pdf') => {
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(bytes)], { type }), name);
  return ask('POST', '/api/fir-intakes', form);
};
const confirmed = ['firNumber', 'firYear', 'policeStationId', 'occurredAt', 'registeredAt', 'offenceSectionIds', 'narrative'];
const register = (extra: Row) => ask('POST', '/api/cases', {
  firNumber: '0042', firYear: 2026, policeStationId: 'ps-1', offenseType: 'Theft', narrative: 'n', occurredAt: '2026-12-04T15:30:00Z', registeredAt: '2026-12-05T13:00:00Z', ...extra,
});

beforeEach(() => {
  broken = null;
  for (const key of Object.keys(db)) delete db[key];
  db['policeStation'] = [{ id: 'ps-1', name: 'Invented station' }];
  store.clear();
  audited.length = anchored.length = 0;
  scan = { state: 'CLEAN', engine: 'clamav' };
  env['CLAMAV_HOST'] = 'scanner';
  service = () => Response.json(readings);
  as('asha');
});

describe('giving the FIR first', () => {
  test('hashes, scans and records it at once', async () => {
    const { status, data } = await give();
    expect(status).toBe(201);
    expect(data).toMatchObject({ fileName: 'fir.pdf', sha256: createHash('sha256').update(PDF).digest('hex'), scanState: 'CLEAN', locked: false, readState: 'WAITING', textCheck: null });
    expect(Date.parse(data.expiresAt) - Date.parse(data.uploadedAt)).toBe(72 * HOUR);
    expect([...store.keys()]).toEqual([`quarantine/${data.id}/original.pdf`]);
    expect(db['outboxEvent']).toMatchObject([{ topic: 'fir-intake.received', payload: { intakeId: data.id } }]);
    expect(audited[0]).toMatchObject({ action: 'EVIDENCE_UPLOAD', resourceType: 'fir_intake', resourceId: data.id, userId: 'asha' });
    expect(JSON.stringify(data)).not.toMatch(/intake\/|quarantine\//);
  });

  test('takes no weaker checks than evidence, and fewer kinds of file', async () => {
    expect(await give(Buffer.from('no pdf at all'))).toMatchObject({ status: 400 });
    expect(await give(Buffer.from('a,b\n1,2'), 'list.csv', 'text/csv')).toMatchObject({ status: 400 });
    expect(await give(Buffer.concat([PDF, Buffer.alloc(1024 * 1024 + 1)]))).toMatchObject({ status: 413 });
    expect(await ask('POST', '/api/fir-intakes', new FormData())).toMatchObject({ status: 400 });
    expect([db['firIntake'] ?? [], [...store.keys()].filter((key) => key.endsWith('.csv'))]).toEqual([[], []]);
  });

  test('at most five wait for a case', async () => {
    for (let i = 0; i < 5; i++) expect((await give()).status).toBe(201);
    expect((await give()).status).toBe(409);
    expect(store.size).toBe(5);
  });

  test('is not for a role that registers no cases', async () => {
    as('ira', 'ANALYST');
    expect((await give()).status).toBe(403);
    expect(store.size).toBe(0);
  });
});

test('another officer, also a supervisor or an admin, cannot see, use or remove it', async () => {
  const { data: { id } } = await give();
  for (const [who, role] of [['ravi', 'INSPECTOR'], ['sup', 'SUPERVISOR'], ['adm', 'ADMIN']] as const) {
    as(who, role);
    for (const [method, path] of [['GET', ''], ['GET', '/pages/1'], ['DELETE', '']] as const) {
      expect([who, method, path, [403, 404].includes((await ask(method, `/api/fir-intakes/${id}${path}`)).status)]).toEqual([who, method, path, true]);
    }
    expect([403, 404]).toContain((await register({ fir: { intakeId: id, filledInByHand: true } })).status);
    expect((await ask('GET', '/api/fir-intakes')).data?.items ?? []).toEqual([]);
  }
  expect([db['firIntake']![0]!.state, db['case'] ?? []]).toEqual(['OPEN', []]);
  as('asha');
  expect((await ask('GET', '/api/fir-intakes')).data.items).toMatchObject([{ id }]);
});

describe('what is read from it', () => {
  test('fills the form as it does for a stored file', async () => {
    const { data: { id } } = await give();
    await anchorIntake(id);
    await readIntake(id);
    const { data } = await ask('GET', `/api/fir-intakes/${id}`);
    expect(data.readState).toBe('READ');
    expect(data.textCheck.fir.fields.find((f: Row) => f.name === 'policeStation').value).toBe('नमूनापुर');
    expect(data.textCheck.different).toMatchObject([{ field: 'firNumber', file: '0043', picture: '0042' }]);
    expect(anchored).toMatchObject([{ resourceType: 'EvidenceFile', resourceId: id, payloadHash: data.sha256 }]);
  });

  test('a failed reading is said and does not count as "no form"', async () => {
    const { data: { id } } = await give();
    service = () => new Response('no', { status: 500 });
    expect(await readIntake(id).then(() => 'read', () => 'failed')).toBe('failed');
    await noteNotRead(id);
    expect((await ask('GET', `/api/fir-intakes/${id}`)).data).toMatchObject({ readState: 'ERROR', readError: expect.stringContaining('could not be read') });
  });

  test('a file no scan has cleared is not read, not shown, and still becomes the FIR in the same state', async () => {
    scan = { state: 'QUARANTINED', engine: 'clamav', details: 'Invented FOUND' };
    const { data: { id } } = await give();
    await readIntake(id);
    expect((await ask('GET', `/api/fir-intakes/${id}`)).data).toMatchObject({ readState: 'LOCKED', locked: true });
    expect((await ask('GET', `/api/fir-intakes/${id}/pages/1`)).status).toBe(409);
    expect((await register({ fir: { intakeId: id } })).status).toBe(201);
    expect(db['evidenceFile']).toMatchObject([{ id, scanStatus: 'QUARANTINED', processingStatus: 'QUARANTINED', processingError: 'Invented FOUND' }]);
    expect(db['outboxEvent']!.map((event) => event.topic)).toEqual(['fir-intake.received']);
  });
});

describe('registering the case', () => {
  test('makes that file the FIR of the case, with its first upload and its fingerprint', async () => {
    const { data: given } = await give();
    await anchorIntake(given.id);
    await readIntake(given.id);
    const answer = await register({ fir: { intakeId: given.id }, readBack: { evidenceFileId: given.id, confirmed } });
    expect(answer.status).toBe(201);
    const caseId = answer.data.id;
    expect(db['evidenceFile']).toMatchObject([{
      id: given.id, caseId, sourceType: 'FIR', sha256Hash: given.sha256, storageKey: `intake/${given.id}/original.pdf`, uploadedAt: new Date(given.uploadedAt), uploadedById: 'asha', ledgerState: 'RECORDED',
    }]);
    expect(db['caseFirChoice']).toMatchObject([{ caseId, number: 1, evidenceFileId: given.id }]);
    expect(db['firIntake']).toMatchObject([{ state: 'ATTACHED', caseId }]);
    expect(db['firIntake']![0]!.reading).not.toHaveProperty('fir');
    expect(db['outboxEvent']!.map((event) => event.topic)).toEqual(['fir-intake.received', 'evidence.received']);
    expect(audited).toContainEqual(expect.objectContaining({ action: 'EVIDENCE_UPLOAD', caseId, resourceType: 'evidence', resourceId: given.id, purpose: expect.stringContaining(given.uploadedAt) }));
    expect(audited.find((event) => event.action === 'CASE_CREATE')!.metadata).toEqual({ readFromEvidenceId: given.id, confirmed, firEvidenceId: given.id, filledInByHand: false });

    // It has had its case.
    expect((await register({ firNumber: '0043', fir: { intakeId: given.id, filledInByHand: true } })).status).toBe(404);
    expect(db['case']).toHaveLength(1);
  });

  test('needs what was read to be read back, for this file and not another', async () => {
    const { data: { id } } = await give();
    await readIntake(id);
    expect((await register({ fir: { intakeId: id } })).message).toContain('Read back and confirm');
    expect((await register({ fir: { intakeId: id }, readBack: { evidenceFileId: 'ev-other', confirmed } })).status).toBe(400);
    expect((await register({ fir: { intakeId: id }, readBack: { evidenceFileId: id, confirmed: confirmed.slice(1) } })).status).toBe(400);
    expect(db['case'] ?? []).toEqual([]);
    expect((await register({ fir: { intakeId: id, filledInByHand: true } })).status).toBe(201);
  });

  test('with an FIR whose time ran out makes no case', async () => {
    const { data: { id } } = await give();
    db['firIntake']![0]!.expiresAt = new Date(Date.now() - 1);
    expect((await register({ fir: { intakeId: id } })).status).toBe(404);
    expect([db['case'] ?? [], db['evidenceFile'] ?? []]).toEqual([[], []]);
  });
});

describe('without a case', () => {
  test('the officer can take it back: the file goes, the receipt stays', async () => {
    const { data: { id, sha256 } } = await give();
    expect((await ask('DELETE', `/api/fir-intakes/${id}`)).status).toBe(200);
    expect(store.size).toBe(0);
    expect(db['firIntake']).toMatchObject([{ id, state: 'DISCARDED', sha256Hash: sha256, originalFileName: '(removed)' }]);
    expect((await ask('GET', `/api/fir-intakes/${id}`)).status).toBe(404);
  });

  test('it does not stay for ever, and one that has a case is never touched', async () => {
    const { data: used } = await give();
    const { data: left } = await give();
    const { data: young } = await give();
    await register({ fir: { intakeId: used.id } });
    for (const row of db['firIntake']!) if (row.id !== young.id) row.expiresAt = new Date(Date.now() - 1);
    expect(await endUnusedIntakes()).toEqual({ expired: 1, removed: 1 });
    expect(db['firIntake']!.map((row) => [row.id, row.state])).toEqual([[used.id, 'ATTACHED'], [left.id, 'EXPIRED'], [young.id, 'OPEN']]);
    expect([...store.keys()]).toEqual([`quarantine/${used.id}/original.pdf`, `quarantine/${young.id}/original.pdf`]);
    expect(audited.filter((event) => event.action === 'SYSTEM_TASK').map((event) => event.resourceId)).toEqual([left.id, left.id]);
    expect(await endUnusedIntakes()).toEqual({ expired: 0, removed: 0 });
  });
});

describe('when the database fails while an FIR is recorded', () => {
  test('a file without a record does not stay in the store', async () => {
    broken = 'before';
    expect((await give()).status).toBe(500);
    expect(store.size).toBe(0);
  });

  test('a file whose record was written stays, although its answer was lost', async () => {
    broken = 'after';
    expect((await give()).status).toBe(500);
    expect(db['firIntake']).toHaveLength(1);
    expect([...store.keys()]).toEqual([`quarantine/${db['firIntake']![0]!['id']}/original.pdf`]);
  });
});
