import { beforeEach, describe, expect, it, mock } from 'bun:test';

let queries: Array<{ sql: string; params: unknown[] }> = [];

mock.module('../lib/db.js', () => ({
  default: {
    $queryRawUnsafe: async (sql: string, ...params: unknown[]) => {
      queries.push({ sql, params });
      return [];
    },
    $executeRawUnsafe: async () => 0,
    $transaction: async (fn: (tx: unknown) => unknown) =>
      fn({
        $executeRawUnsafe: async () => 0,
        $queryRawUnsafe: async (sql: string, ...params: unknown[]) => {
          queries.push({ sql, params });
          return [];
        },
      }),
  },
}));

const { commonNumbers } = await import('./common-numbers.service.js');
const { towerDump } = await import('./tower-dump.service.js');
const { locationTrail } = await import('./location-trail.service.js');
const { imeiImsiMap, locationContinuityScore } = await import('./imei-imsi.service.js');
const { roamingPeriods, smsAnalysis } = await import('./roaming.service.js');
const { resolveCellTowerFks } = await import('./cell-tower.service.js');

const range = { start: new Date('2026-04-01'), end: new Date('2026-05-01') };

/** Postgres rejects a statement whose bound values do not match its placeholders. */
const highestPlaceholder = (sql: string) => Math.max(0, ...[...sql.matchAll(/\$(\d+)/g)].map((m) => Number(m[1])));

beforeEach(() => {
  queries = [];
});

describe('CDR SQL (the same queries run against Postgres in test/integration)', () => {
  it('binds one value per placeholder', async () => {
    await commonNumbers('c', ['+911', '+912', '+913']);
    await commonNumbers('c', ['+911', '+912'], range);
    await towerDump('c', ['T1', 'T2:L'], range);
    await locationTrail('c', '+911', range);
    await resolveCellTowerFks('c', 10);
    for (const { sql, params } of queries) expect(params).toHaveLength(highestPlaceholder(sql));
  });

  it('attributes cell, handset and roaming to the subject of the record', async () => {
    await towerDump('c', ['T1'], range);
    await locationTrail('c', '+911');
    await imeiImsiMap('c', '+911');
    await locationContinuityScore('c', '+911');
    await roamingPeriods('c', '+911');
    expect(queries).toHaveLength(6);
    for (const { sql } of queries) {
      expect(sql).toContain('cr."targetMsisdn"');
      expect(sql).not.toContain('ph.number');
    }
  });

  it('only compares callType with values the database enum has', async () => {
    await roamingPeriods('c', '+911');
    await smsAnalysis('c', '+911');
    for (const { sql } of queries) expect(sql).not.toContain("'SMS'");
  });

  it('limits an update through a subquery, which Postgres allows', async () => {
    await resolveCellTowerFks(undefined, 10);
    for (const { sql } of queries) expect(sql).toMatch(/IN \(\s*SELECT[\s\S]*LIMIT \$2/);
    expect(queries[0]!.params).toEqual([null, 10]);
  });
});
