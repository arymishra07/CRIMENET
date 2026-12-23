/**
 * Imports a small CDR and two statements through the real writers, then runs the CDR analyses,
 * the money trail and the watch list against a real Postgres. Everything happens in one
 * transaction that is always rolled back, so the database is left as it was.
 */
import appDb from '../../src/lib/db.js';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { normaliseCdrRows } from '../../src/importers/cdr.importer.js';
import { normaliseBankRows } from '../../src/importers/bank.importer.js';
import { writeCdrBatch, writeTxBatch } from '../../src/importers/writer.js';
import { importCellTowersFromCsv, resolveCellTowerFks } from '../../src/cdr/cell-tower.service.js';
import { commonNumbers } from '../../src/cdr/common-numbers.service.js';
import { caseNumbers } from '../../src/cdr/numbers.service.js';
import { topContacts } from '../../src/cdr/top-contacts.service.js';
import { towerDump } from '../../src/cdr/tower-dump.service.js';
import { locationTrail } from '../../src/cdr/location-trail.service.js';
import { imeiImsiMap, locationContinuityScore } from '../../src/cdr/imei-imsi.service.js';
import { roamingPeriods, smsAnalysis } from '../../src/cdr/roaming.service.js';
import { findMoneyTrails } from '../../src/money/trail-search.service.js';
import { generateWatchList } from '../../src/money/watch-list.service.js';

// Functions, so that the expectations above can sit at the top of the file.
function X() { return '+919800000001'; }
function Y() { return '+919800000002'; }
function Z() { return '+919800000003'; }

/** What a correct server returns for the data below. */
export const EXPECTED: Record<string, unknown> = {
  towerImport: { upserted: 2, invalid: 0, kept: 0 },
  cdrImport: 5,
  resolveTowers: 4,
  commonNumbers: [[Z(), 2, 3]],
  commonNumbersInRange: [[Z(), 2, 3]],
  // Records and how many of them are messages.
  messagesApart: { common: [1], contacts: [[Y(), 2, 0], [Z(), 2, 1]], numbers: [[X(), 4, 1], [Y(), 3, 0], [Z(), 3, 1]] },
  towerDump: [[X(), 4]],
  trailX: ['T1', 'T2', 'T2', 'T2'],
  trailY: ['T9'],
  imeiX: ['356938035643809', '358240051111110', '490154203237518'],
  imeiY: [],
  continuityX: 0.67,
  roamingX: [['MH', 1, 1]],
  smsX: [[Z(), 1, 0]],
  statements: 'imported',
  // The two hops carry the same money, so the trail is worth what reached its end, not their sum.
  moneyTrail: [[2, 4800.5], [1, 5000]],
  watchListOwnCase: ['exported', true],
  watchListOtherCase: 'refused',
};

const DELEGATES = ['phone', 'phoneDeviceHistory', 'callRecord', 'cellTower', 'transaction', 'bankAccount', 'paymentHandle', 'evidenceFile'] as const;
const ROLLBACK = new Error('rollback');

async function* each<T>(rows: T[]) {
  for (const row of rows) yield row;
}

async function parsed<R>(results: AsyncIterable<{ row: R; rowNumber: number } | { error: string }>): Promise<R[]> {
  const rows: R[] = [];
  for await (const result of results) {
    if ('error' in result) throw new Error(result.error);
    rows.push(result.row);
  }
  return rows;
}

const CALLS = [
  // X calls Y from tower T1 on the first handset.
  { a: X(), b: Y(), at: '10/04/2026 10:00:00', type: 'MOC', dir: 'MO', cell: 'T1', imei: '356938035643809', roam: '' },
  // Y calls X; the cell and handset on the row are X's.
  { a: Y(), b: X(), at: '10/04/2026 11:00:00', type: 'MTC', dir: 'MT', cell: 'T2', imei: '358240051111110', roam: '' },
  { a: X(), b: Z(), at: '10/04/2026 12:00:00', type: 'SMS_MO', dir: 'MO', cell: 'T2', imei: '490154203237518', roam: 'MH' },
  { a: X(), b: Z(), at: '10/04/2026 13:00:00', type: 'MOC', dir: 'MO', cell: 'T2', imei: '490154203237518', roam: 'MH' },
  { a: Y(), b: Z(), at: '10/04/2026 14:00:00', type: 'MOC', dir: 'MO', cell: 'T9', imei: '867400022222228', roam: '' },
];

/** Each entry is a step's result, or `ERROR: ...` when the step threw. */
export async function runCdrMoneyScenario(db: PrismaClient): Promise<Record<string, unknown>> {
  const results: Record<string, unknown> = {};
  const app = appDb as unknown as Record<string, unknown>;
  const begin = db.$transaction.bind(db);
  const keys = [...DELEGATES, '$transaction', '$queryRawUnsafe', '$executeRawUnsafe'];
  const originals = new Map(keys.map((key) => [key, app[key]]));

  try {
    await begin(
      async (tx) => {
        for (const key of DELEGATES) app[key] = tx[key];
        app.$queryRawUnsafe = tx.$queryRawUnsafe.bind(tx);
        app.$executeRawUnsafe = tx.$executeRawUnsafe.bind(tx);
        app.$transaction = (fn: (client: typeof tx) => Promise<unknown>) => fn(tx);

        const step = async (name: string, run: () => Promise<unknown>) => {
          await tx.$executeRawUnsafe('SAVEPOINT scenario_step');
          try {
            results[name] = await run();
            await tx.$executeRawUnsafe('RELEASE SAVEPOINT scenario_step');
          } catch (err) {
            await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT scenario_step');
            results[name] = 'ERROR: ' + String((err as Error).message).replace(/\s+/g, ' ').slice(-200);
          }
        };

        const tag = `scenario-${crypto.randomUUID()}`;
        const station = await tx.policeStation.create({
          data: { name: tag, code: tag, district: 'scenario', state: 'scenario' },
        });
        const newCase = (firNumber: string) =>
          tx.case.create({
            data: {
              firNumber, firYear: 2026, policeStationId: station.id, offenseType: 'scenario',
              narrative: 'scenario', occurredAt: new Date(), registeredAt: new Date(),
            },
          });
        const caseA = (await newCase(`${tag}-a`)).id;
        const caseB = (await newCase(`${tag}-b`)).id;
        const newFile = async (caseId: string, name: string) =>
          (
            await tx.evidenceFile.create({
              data: {
                caseId, originalFileName: name, declaredMimeType: 'text/csv', detectedMimeType: 'text/csv',
                sizeBytes: 1n, sha256Hash: `${tag}-${name}`, sha512Hash: 'x', storageKey: `${tag}/${name}`,
              },
            })
          ).id;

        await step('towerImport', () =>
          importCellTowersFromCsv('cellId,lac,lat,lng\nT1,scenario,28.60,77.20\nT2,scenario,28.70,77.30\n'),
        );

        const calls = await parsed(
          normaliseCdrRows(
            each(CALLS.map((c) => ({ ...c, lac: 'scenario' }))),
            { aParty: 'a', bParty: 'b', callDatetime: 'at', callType: 'type', direction: 'dir', firstCellId: 'cell', lac: 'lac', imei: 'imei', roamingCircle: 'roam' },
            null,
          ),
        );
        // An empty roaming cell means the subscriber was in the home circle.
        for (const call of calls) call.roamingCircle ||= null;
        const cdrFile = await newFile(caseA, 'calls.csv');
        await step('cdrImport', async () => (await writeCdrBatch(calls, caseA, { evidenceFileId: cdrFile })).inserted);

        await step('resolveTowers', () => resolveCellTowerFks(caseA));
        const range = { start: new Date('2026-04-01'), end: new Date('2026-05-01') };
        const common = async (window?: typeof range) =>
          (await commonNumbers(caseA, [X(), Y()], window)).rows.map((r) => [r.number, r.targetCount, r.totalCalls]);
        await step('commonNumbers', () => common());
        await step('commonNumbersInRange', () => common(range));
        await step('messagesApart', async () => ({
          common: (await commonNumbers(caseA, [X(), Y()])).rows.map((r) => r.smsCount),
          contacts: (await topContacts(caseA, X())).rows.map((r) => [r.counterparty, r.callCount, r.smsCount]).sort(),
          numbers: (await caseNumbers(caseA)).rows.map((r) => [r.number, r.callCount, r.smsCount]).sort(),
        }));
        await step('towerDump', async () =>
          (await towerDump(caseA, ['T1', 'T2:scenario'], range)).rows.map((r) => [r.number, r.presenceCount]),
        );
        await step('trailX', async () => (await locationTrail(caseA, X())).rows.map((r) => r.cellId));
        await step('trailY', async () => (await locationTrail(caseA, Y())).rows.map((r) => r.cellId));
        const handsets = async (target: string) => (await imeiImsiMap(caseA, target)).rows.map((r) => r.imei);
        await step('imeiX', () => handsets(X()));
        await step('imeiY', () => handsets(Y()));
        await step('continuityX', async () => Math.round((await locationContinuityScore(caseA, X())) * 100) / 100);
        await step('roamingX', async () =>
          (await roamingPeriods(caseA, X())).rows.map((r) => [r.circle, r.callCount, r.smsCount]),
        );
        await step('smsX', async () =>
          (await smsAnalysis(caseA, X())).rows.map((r) => [r.counterparty, r.sentCount, r.receivedCount]),
        );

        // Money: H pays M (H's statement), M pays N (M's statement); another case has its own pair.
        const holder = async (accountNumber: string) =>
          (await tx.bankAccount.create({ data: { accountNumber, ifsc: 'HDFC0000001', bankName: 'HDFC', holderName: '=cmd()' } })).id;
        const h = await holder(`${tag}-h`);
        const other = await holder(`${tag}-other`);
        const statement = async (caseId: string, accountId: string, rows: Array<Record<string, string>>, name: string) => {
          const normalised = await parsed(
            normaliseBankRows(each(rows), { date: 'date', withdrawal: 'withdrawal', deposit: 'deposit', counterpartyAccount: 'acc', counterpartyIfsc: 'ifsc' }, null),
          );
          await writeTxBatch(normalised, accountId, caseId, { evidenceFileId: await newFile(caseId, name) });
        };
        const M = 'MULE0001';
        const N = 'DEST0001';
        const ids: Record<string, string> = {};
        await step('statements', async () => {
          await statement(caseA, h, [{ date: '10/04/2026', withdrawal: '5,000.00', deposit: '0.00', acc: M, ifsc: 'SBIN0000001' }], 'h.csv');
          ids.m = (await tx.bankAccount.findFirstOrThrow({ where: { accountNumber: M, ifsc: 'SBIN0000001' } })).id;
          await statement(caseA, ids.m, [{ date: '11/04/2026', withdrawal: '4,800.50', deposit: '0.00', acc: N, ifsc: 'ICIC0000001' }], 'm.csv');
          await statement(caseB, other, [{ date: '10/04/2026', withdrawal: '1.00', deposit: '', acc: 'B0001', ifsc: 'SBIN0000001' }], 'b.csv');
          return 'imported';
        });
        await step('moneyTrail', async () =>
          (await findMoneyTrails(caseA, { fromAccountId: h, maxDepth: 4 })).trails.map((t) => [t.hops.length, t.totalAmount]),
        );
        await step('watchListOwnCase', async () => {
          const { csv } = await generateWatchList(caseA, [h, ids.m!], 'Officer');
          // The holder name starts with "=", which a spreadsheet must not run as a formula.
          return ['exported', csv.includes(`"'=cmd()"`)];
        });
        await step('watchListOtherCase', async () => {
          try {
            await generateWatchList(caseA, [h, other], 'Officer');
            return 'exported';
          } catch (err) {
            if ((err as { statusCode?: number }).statusCode === 404) return 'refused';
            throw err;
          }
        });

        throw ROLLBACK;
      },
      { timeout: 120_000 },
    );
  } catch (err) {
    if (err !== ROLLBACK) throw err;
  } finally {
    for (const [key, value] of originals) app[key] = value;
  }
  return results;
}
