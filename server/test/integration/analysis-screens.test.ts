/**
 * The lists and the analyses behind the timeline, phone records and money trail.
 * Needs a Postgres with the migrations applied: set PGVECTOR_TEST_URL. Its own rows are removed at the end.
 * Every number, account and person is invented.
 */
import { afterAll, beforeAll, describe, expect, it, mock } from 'bun:test';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../src/generated/prisma/client.js';
import type { CallType, Prisma } from '../../src/generated/prisma/client.js';
import { fakeSession, serve } from '../helpers/http.js';

const url = Bun.env.PGVECTOR_TEST_URL;

if (!url) {
  describe.skip('Lists and analyses (set PGVECTOR_TEST_URL)', () => {
    it('runs against a real Postgres', () => {});
  });
} else {
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  const audited: Array<Record<string, any>> = [];
  const record = async (event: Record<string, unknown>) => void audited.push(event);
  const tag = `m43-${Date.now()}`;
  const session = fakeSession({ id: `${tag}-head`, role: 'STATION_HEAD', policeStationId: `${tag}-st` });
  mock.module('../../src/lib/db.js', () => ({ default: db }));
  mock.module('../../src/lib/auth.js', () => ({ auth: { api: { getSession: async () => session } } }));
  mock.module('../../src/audit/audit.service.js', () => ({ audit: { record, recordRead: record }, logAuditAction: record }));

  const { callsCsv, caseCells, dailyCalls, listCalls } = await import('../../src/cdr/call-list.service.js');
  const { CallFilterSchema, CallListQuerySchema } = await import('../../src/cdr/call-list.schemas.js');
  const { TransferListQuerySchema } = await import('../../src/money/transfer-list.schemas.js');
  const { caseAccounts, listTransfers, transfersCsv } = await import('../../src/money/transfer-list.service.js');
  const { findMoneyTrails, TRAIL_LIMIT } = await import('../../src/money/trail-search.service.js');
  const { topContacts, firstLastContact } = await import('../../src/cdr/top-contacts.service.js');
  const { conferenceCalls } = await import('../../src/cdr/conference-calls.service.js');
  const { locationTrail } = await import('../../src/cdr/location-trail.service.js');
  const { followUpCalls } = await import('../../src/cdr/follow-up-calls.service.js');
  const { getCaseTimeline, PER_SOURCE_LIMIT } = await import('../../src/timeline/case-timeline.service.js');
  const { getCaseDays } = await import('../../src/timeline/case-days.service.js');
  const { cdrRouter } = await import('../../src/routes/cdr.routes.js');
  const { moneyRouter } = await import('../../src/routes/money.routes.js');
  const server = serve([['/api/cases/:caseId/cdr', cdrRouter], ['/api/cases/:id/money', moneyRouter]]);

  const [small, large, station] = [`${tag}-small`, `${tag}-large`, `${tag}-st`];
  const file = (caseId: string) => `${caseId}-file`;
  const run = String(Date.now() % 100_000).padStart(5, '0');
  /** An invented number of this run, so that a second run does not meet the first. */
  const number = (n: number) => `+9170${run}${String(n).padStart(3, '0')}`;
  const [A, B, C, HIDDEN] = [number(1), number(2), number(3), number(4)];
  const phone = (n: string) => `${tag}-${n}`;
  const account = (n: number) => `${tag}-acc${n}`;
  const at = (iso: string) => new Date(iso);
  const calls = (query: Record<string, unknown> = {}) => CallListQuerySchema.parse(query);
  const transfers = (query: Record<string, unknown> = {}) => TransferListQuerySchema.parse(query);

  let row = 1;
  const call = (from: string, to: string, when: string, type: CallType = 'VOICE_MO', more: Partial<Prisma.CallRecordCreateManyInput> = {}): Prisma.CallRecordCreateManyInput => ({
    caseId: small, callerPhoneId: phone(from), calleePhoneId: phone(to), occurredAt: at(when), callType: type, durationSeconds: 60,
    direction: 'MO', targetMsisdn: from, rawRowHash: `${tag}-${row}`, sourceRow: ++row, sourceEvidenceId: file(small), ...more,
  });

  beforeAll(async () => {
    await db.policeStation.create({ data: { id: station, name: tag, code: tag, district: 'Fictional', state: 'Fictional' } });
    await db.user.create({ data: { id: `${tag}-head`, name: 'Head Officer', email: `${tag}@example.test`, role: 'STATION_HEAD', policeStationId: station } });
    for (const id of [small, large]) {
      await db.case.create({ data: { id, firNumber: id, firYear: 2012, policeStationId: station, offenseType: 'THEFT', narrative: 'Invented', occurredAt: at('2012-07-10T00:00:00Z'), registeredAt: at('2012-07-11T00:00:00Z') } });
      await db.evidenceFile.create({ data: {
        id: file(id), caseId: id, originalFileName: `${id === small ? 'small' : 'large'}-calls.csv`, declaredMimeType: 'text/csv', detectedMimeType: 'text/csv',
        sizeBytes: 1n, sha256Hash: `${id}-sha`, sha512Hash: 'x', storageKey: `${id}/f`, uploadedAt: at('2026-12-20T06:00:00Z'),
      } });
    }
    const many = Array.from({ length: 40 }, (_, i) => number(100 + i));
    await db.phone.createMany({ data: [A, B, C, HIDDEN, ...many].map((n) => ({ id: phone(n), number: n })) });
    await db.bankAccount.createMany({ data: Array.from({ length: 31 }, (_, i) => ({ id: account(i), accountNumber: `${tag}-${i}`, ifsc: 'FICT0000001', bankName: 'Fictional Bank' })) });
    await db.cellTower.create({ data: { cellId: `${tag}-T1`, lac: '7', lat: 28.6, lng: 77.2, address: 'Fictional Chowk' } });
    const cell = { firstCellId: `${tag}-T1`, lac: '7' };
    await db.callRecord.createMany({ data: [
      // 10 July 2012 in India begins at 18:30 UTC of the 9th.
      call(A, B, '2012-07-09T18:45:00Z', 'VOICE_MO', { ...cell, durationSeconds: 20 }), // row 2, 00:15 IST, 10 July
      call(A, B, '2012-07-10T05:00:00Z', 'VOICE_MO', { durationSeconds: 300 }), // row 3, 10:30 IST
      call(A, C, '2012-07-10T05:00:40Z', 'VOICE_MO'), // row 4, 40 seconds later, while the first still runs
      call(B, A, '2012-07-10T06:00:00Z', 'VOICE_MO'), // row 5
      call(B, A, '2012-07-10T07:00:00Z', 'VOICE_MO'), // row 6
      call(B, A, '2012-07-12T08:00:00Z', 'VOICE_MO', { durationSeconds: null }), // row 7
      call(B, C, '2012-07-10T05:10:00Z', 'VOICE_MO'), // row 8, B passes it on
      call(B, A, '2012-07-10T18:00:00Z', 'SMS_MO', { durationSeconds: null }), // row 9, a message at 23:30 IST
      call(HIDDEN, A, '2012-07-12T09:00:00Z', 'VOICE_MO', { imei: '356938035643809', sourceRow: null }),
    ] });
    await db.person.create({ data: { id: `${tag}-p`, fullName: 'Secret Name', isMinor: true } });
    await db.personCase.create({ data: { personId: `${tag}-p`, caseId: small, role: 'VICTIM', sensitivity: 'CHILD_VICTIM_WITNESS' } });
    await db.ownership.createMany({ data: [{ personId: `${tag}-p`, assetType: 'PHONE', phoneId: phone(HIDDEN) }, { personId: `${tag}-p`, assetType: 'BANK_ACCOUNT', bankAccountId: account(30) }] });
    const pay = (caseId: string, i: number, from: number | null, to: number | null, amount: number, when: string, more: Partial<Prisma.TransactionCreateManyInput> = {}): Prisma.TransactionCreateManyInput => ({
      caseId, fromAccountId: from === null ? null : account(from), toAccountId: to === null ? null : account(to), amount, occurredAt: at(when), rawRowHash: `${tag}-t${i}`,
      sourceRow: i, sourceEvidenceId: file(caseId), mode: 'UPI', ...more,
    });
    await db.transaction.createMany({ data: [
      pay(small, 2, 0, 1, 5000, '2012-07-10T05:00:00Z'),
      pay(small, 3, 1, 2, 4800.5, '2012-07-10T06:00:00Z', { mode: 'IMPS' }),
      // Only the date is on the statement: the start of 11 July in India.
      pay(small, 4, 1, null, 100, '2012-07-10T18:30:00Z', { counterpartyRaw: '=cash@upi', narration: 'ATM Nehru Fictional Road' }),
      pay(small, 5, 1, 30, 50, '2012-07-11T06:00:00Z', { counterpartyRaw: 'Secret Name', narration: 'to Secret Name' }),
    ] });
    // The large case: 5,000 calls of 40 numbers and 1,000 transfers among 30 accounts, the same in every run.
    const start = at('2012-03-01T00:00:00Z').getTime();
    await db.callRecord.createMany({ data: Array.from({ length: 5000 }, (_, i) => {
      const [from, to] = [many[i % 40]!, many[(i * 7 + 1 + (i % 3)) % 40]!];
      return call(from, to === from ? many[(i + 1) % 40]! : to, new Date(start + i * 37 * 60_000).toISOString(), i % 10 === 0 ? 'SMS_MO' : 'VOICE_MO',
        { caseId: large, sourceEvidenceId: file(large), firstCellId: `${tag}-T${i % 12}`, lac: '7', durationSeconds: i % 400 });
    }) });
    await db.transaction.createMany({ data: Array.from({ length: 1000 }, (_, i) =>
      pay(large, 100 + i, i % 30, (i * 11 + 1) % 30 === i % 30 ? (i + 2) % 30 : (i * 11 + 1) % 30, 100 + i, new Date(start + i * 3_600_000).toISOString())) });
  }, 60_000);

  afterAll(async () => {
    server.close();
    const both = { caseId: { in: [small, large] } };
    await db.callRecord.deleteMany({ where: both });
    await db.transaction.deleteMany({ where: both });
    await db.ownership.deleteMany({ where: { personId: `${tag}-p` } });
    await db.personCase.deleteMany({ where: both });
    await db.evidenceFile.deleteMany({ where: both });
    await db.case.deleteMany({ where: { id: { in: [small, large] } } });
    await db.person.deleteMany({ where: { id: `${tag}-p` } });
    await db.phone.deleteMany({ where: { id: { startsWith: tag } } });
    await db.bankAccount.deleteMany({ where: { id: { startsWith: tag } } });
    await db.cellTower.deleteMany({ where: { cellId: { startsWith: tag } } });
    await db.user.deleteMany({ where: { id: `${tag}-head` } });
    await db.policeStation.deleteMany({ where: { id: station } });
    await db.$disconnect();
  });

  describe('the list of calls', () => {
    it('gives each line with its file and row, newest first, and never names a protected number', async () => {
      const list = await listCalls(small, calls());
      expect(list.total).toBe(9);
      expect(list.rows[0]).toMatchObject({ caller: null, callee: A, imei: null, source: { fileName: 'small-calls.csv', row: null } });
      expect(list.rows[1]).toMatchObject({ caller: B, callee: A, seconds: null, kind: 'call', source: { evidenceId: file(small), row: 7 } });
      expect(JSON.stringify(list)).not.toContain(HIDDEN);
    });

    it('filters by number, other side, way, kind, time, cell and night in India', async () => {
      const total = async (query: Record<string, unknown>) => (await listCalls(small, calls(query))).total;
      expect(await total({ number: A })).toBe(8);
      // Typed with ten digits it is the same number.
      expect(await total({ number: A.slice(3), other: B })).toBe(6);
      expect(await total({ number: A, other: B, way: 'made' })).toBe(2);
      expect(await total({ number: A, other: B, way: 'received', kind: 'call' })).toBe(3);
      expect(await total({ kind: 'message' })).toBe(1);
      expect(await total({ number: A, cell: `${tag}-T1` })).toBe(1);
      expect(await total({ night: 'true' })).toBe(2);
      expect(await total({ from: '2012-07-11T18:30:00Z', to: '2012-07-12T18:30:00Z' })).toBe(2);
    });

    it('shows a tower only for a number that was asked for, since who was at a tower needs a warrant', async () => {
      await expect(listCalls(small, calls({ cell: `${tag}-T1` }))).rejects.toMatchObject({ statusCode: 400 });
      const towers = async (query: Record<string, unknown>) => (await listCalls(small, calls(query))).rows.map((r) => r.cellId).filter(Boolean);
      expect(await towers({})).toEqual([]);
      expect(await towers({ number: A })).toEqual([`${tag}-T1`]);
      expect((await callsCsv(small, CallFilterSchema.parse({}))).csv).not.toContain(`${tag}-T1`);
    });

    it('sorts by length, with the unknown ones last', async () => {
      const { rows } = await listCalls(small, calls({ sort: 'duration', order: 'desc' }));
      expect(rows[0]!.seconds).toBe(300);
      expect(rows.at(-1)!.seconds).toBeNull();
    });

    it('answers a page of 5,000 calls with the number of all of them', async () => {
      const began = performance.now();
      const list = await listCalls(large, calls({ page: 100, pageSize: 50 }));
      expect([list.rows.length, list.total]).toEqual([50, 5000]);
      expect(performance.now() - began).toBeLessThan(3000);
    });

    it('gives the same lines as a file that a spreadsheet cannot run', async () => {
      const { csv, rows } = await callsCsv(small, CallFilterSchema.parse({ number: A, other: B, way: 'made', order: 'asc' }));
      expect(rows).toBe(2);
      expect(csv.split('\r\n')[1]).toBe(`"2012-07-10 00:15:00","${A}","${B}","Call","20","${tag}-T1","7","","","small-calls.csv","2"`);
      const all = (await callsCsv(small, CallFilterSchema.parse({}))).csv;
      expect(all).toContain('Protected number');
      expect(all).not.toContain(HIDDEN);
      expect(all).not.toContain('356938035643809');
    });
  });

  describe('the analyses of calls', () => {
    it('tells who called from who was called', async () => {
      const contact = (await topContacts(small, A)).rows.find((r) => r.counterparty === B)!;
      expect([contact.callsMade, contact.callsReceived, contact.smsCount, contact.callCount]).toEqual([2, 3, 1, 6]);
    });

    it('gives the first and the last call of each day in India, without messages', async () => {
      const { rows } = await dailyCalls(small, A);
      expect(rows.map((d) => [d.day, d.calls, d.first.at.toISOString(), d.last.at.toISOString()])).toEqual([
        ['2012-07-12', 2, '2012-07-12T08:00:00.000Z', '2012-07-12T09:00:00.000Z'],
        ['2012-07-10', 5, '2012-07-09T18:45:00.000Z', '2012-07-10T07:00:00.000Z'],
      ]);
      expect(rows[0]!.last).toMatchObject({ other: null, made: false });
      expect(rows[1]!.first).toMatchObject({ other: B, made: true, source: { fileName: 'small-calls.csv', row: 2 } });
    });

    it('finds two calls begun close together, says whether they overlapped and where they stand', async () => {
      const { rows } = await conferenceCalls(small, 60, undefined, A);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ actor: A, overlaps: true, numbers: [B, C] });
      expect(rows[0]!.calls.map((c) => [c.at, c.seconds, c.source.row])).toEqual([['2012-07-10T05:00:00.000Z', 300, 3], ['2012-07-10T05:00:40.000Z', 60, 4]]);
      expect((await conferenceCalls(small, 60, undefined, B)).rows).toHaveLength(0);
    });

    it('names the file and row of a step, of a first contact and of a call passed on', async () => {
      expect((await locationTrail(small, A)).rows[0]).toMatchObject({ address: 'Fictional Chowk', source: { fileName: 'small-calls.csv', row: 2 } });
      expect((await firstLastContact(small, A, B)).rows[0]).toMatchObject({ callCount: 6, firstSource: { row: 2 }, lastSource: { row: 7 } });
      expect((await followUpCalls(small, A, B, 60)).rows.map((r) => [r.c, r.abSource.row, r.bcSource.row])).toEqual([[C, 3, 8]]);
    });

    it('lists the cells of a case with the address of the tower', async () => {
      expect((await caseCells(small)).rows).toMatchObject([{ cellId: `${tag}-T1`, lac: '7', records: 1, address: 'Fictional Chowk' }]);
      expect((await caseCells(large)).rows).toHaveLength(12);
    });

    it('answers for the busiest number of 5,000 calls without hanging', async () => {
      const began = performance.now();
      const busy = number(100);
      await Promise.all([topContacts(large, busy), dailyCalls(large, busy), locationTrail(large, busy)]);
      await conferenceCalls(large, 3600);
      expect(performance.now() - began).toBeLessThan(8000);
    }, 20_000);
  });

  describe('the list of transfers', () => {
    it('gives each line with its file and row, and says when only the date is known', async () => {
      const { rows, total } = await listTransfers(small, transfers({ order: 'asc' }));
      expect(total).toBe(4);
      expect(rows.map((r) => [r.amount, r.hasTime, r.source.row])).toEqual([[5000, true, 2], [4800.5, true, 3], [100, false, 4], [50, true, 5]]);
      expect(rows[2]).toMatchObject({ to: null, otherParty: '=cash@upi' });
      // The protected account, and the words of the bank that name its owner.
      expect(rows[3]).toMatchObject({ to: { id: null, label: 'Protected account' }, otherParty: null, narration: null });
    });

    it('filters by account, way, amount, mode and words', async () => {
      const total = async (query: Record<string, unknown>) => (await listTransfers(small, transfers(query))).total;
      expect(await total({ accountId: account(1) })).toBe(4);
      expect(await total({ accountId: account(1), way: 'in' })).toBe(1);
      expect(await total({ accountId: account(1), way: 'out', min: 100, max: 4800.5 })).toBe(2);
      expect(await total({ mode: 'IMPS' })).toBe(1);
      expect(await total({ text: 'nehru' })).toBe(1);
    });

    it('gives the same lines as a file', async () => {
      const { csv } = await transfersCsv(small, transfers({ order: 'asc' }));
      const lines = csv.split('\r\n');
      expect(lines[3]).toContain(`"2012-07-11","${tag}-1","","'=cash@upi","100.00"`);
      expect(csv).not.toContain('Secret Name');
    });

    it('adds up what came in and what went out of each account', async () => {
      const { rows } = await caseAccounts(small);
      expect(rows.map((a) => [a.label, a.transfers, a.moneyIn, a.moneyOut, a.protected])).toEqual([
        [`${tag}-1`, 4, 5000, 4950.5, false],
        [`${tag}-0`, 1, 0, 5000, false],
        [`${tag}-2`, 1, 4800.5, 0, false],
        ['Protected account', 1, 50, 0, true],
      ]);
    });

    it('follows the money with a limit, and says when there are more ways', async () => {
      const short = await findMoneyTrails(small, { fromAccountId: account(0), maxDepth: 4 });
      expect(short.truncated).toBe(false);
      expect(short.trails[0]!.hops.map((h) => h.source)).toEqual([
        { evidenceId: file(small), fileName: 'small-calls.csv', row: 2 }, { evidenceId: file(small), fileName: 'small-calls.csv', row: 3 },
      ]);
      const began = performance.now();
      const long = await findMoneyTrails(large, { fromAccountId: account(0), maxDepth: 8 });
      expect(performance.now() - began).toBeLessThan(10_000);
      expect([long.truncated, long.trails.length]).toEqual([true, TRAIL_LIMIT]);
    }, 30_000);
  });

  describe('the timeline', () => {
    it('counts every record of a day, also the ones that were not sent', async () => {
      const [timeline, { days, files }] = await Promise.all([getCaseTimeline(large), getCaseDays(large)]);
      expect(timeline.cut.map((c) => [c.kind, c.shown, c.total])).toEqual([['call', PER_SOURCE_LIMIT, 5000], ['transfer', PER_SOURCE_LIMIT, 1000]]);
      const sum = (kind: 'call' | 'message' | 'transaction') => days.reduce((n, day) => n + day[kind], 0);
      expect([sum('call'), sum('message'), sum('transaction')]).toEqual([4500, 500, 1000]);
      expect(files).toMatchObject({ count: 1, first: '2026-12-20T06:00:00.000Z' });
    });

    it('puts a call of 00:15 on its own day in India, and gives the whole of a window', async () => {
      expect((await getCaseDays(small)).days.map((d) => [d.day, d.call, d.message, d.transaction])).toEqual([['2012-07-10', 6, 1, 2], ['2012-07-11', 0, 0, 2], ['2012-07-12', 2, 0, 0]]);
      const day = await getCaseTimeline(large, undefined, { from: at('2012-03-01T18:30:00Z'), to: at('2012-03-02T18:30:00Z') });
      expect(day.truncated).toBe(false);
      expect(day.events.filter((e) => e.type === 'call' || e.type === 'message')).toHaveLength(39);
    });
  });

  describe('over HTTP', () => {
    it('sends the file with its name and writes the export down', async () => {
      const res = await fetch(`${server.url}/api/cases/${small}/cdr/calls/download?number=${encodeURIComponent(A)}`);
      expect(res.status).toBe(200);
      expect(res.headers.get('content-disposition')).toBe('attachment; filename="calls.csv"');
      expect(res.headers.get('content-type')).toContain('text/csv');
      expect(audited.at(-1)).toMatchObject({ action: 'EXPORT', caseId: small, metadata: { rows: 8, total: 8 } });
      expect((await fetch(`${server.url}/api/cases/${small}/money/transfers/download`)).status).toBe(200);
      expect(audited.at(-1)).toMatchObject({ action: 'EXPORT', resourceType: 'transaction' });
    });

    it('refuses a filter it cannot read, in words', async () => {
      const res = await fetch(`${server.url}/api/cases/${small}/cdr/calls?from=yesterday`);
      expect([res.status, ((await res.json()) as { message: string }).message]).toEqual([400, 'One of the filters cannot be read. Check the numbers and the dates.']);
    });
  });
}
