/** The map reads stored scores; they are worked out again only by the job, or for an unusual period. */
import { beforeEach, describe, expect, it, mock } from 'bun:test';

type Row = Record<string, any>;
let cases: Row[] = [];
let stored: Row[] = [];
const caseQueries: Row[] = [];
const db = {
  case: { findMany: async (args: Row) => (caseQueries.push(args.where), cases.filter((c) => !args.where.policeStationId || c.policeStationId === args.where.policeStationId)) },
  crimeZoneScore: {
    deleteMany: async () => void (stored = []),
    createMany: async ({ data }: Row) => void stored.push(...data),
    findMany: async ({ where }: Row) => stored.filter((row) => Object.entries(where).every(([key, value]) => row[key] === value)),
  },
  $transaction: async (work: Promise<unknown>[]) => Promise.all(work),
};
mock.module('../src/lib/db.js', () => ({ default: db }));
mock.module('../src/dlp/tripwire-scope.js', () => ({ decoyIds: async () => [], notDecoy: () => ({}) }));

const { refreshZoneScores } = await import('../src/inngest/zone-risk-recompute.js');
const { getMapZones } = await import('../src/controllers/map.controller.js');

async function zones(query: Row): Promise<Row[]> {
  let body: Row = {};
  const res = { status: () => res, json: (sent: Row) => ((body = sent), res) } as Row;
  await getMapZones({ query } as never, res as never);
  return body.data;
}
const theft = (policeStationId: string, offenseType = 'THEFT') => ({
  latitude: 18.52, longitude: 73.85, offenseType, policeStationId, occurredAt: new Date(),
});

beforeEach(async () => {
  cases = [theft('ps-1'), theft('ps-1'), theft('ps-2', 'ROBBERY')];
  await refreshZoneScores();
  caseQueries.length = 0;
});

describe('GET /api/map/zones', () => {
  it('answers from the stored scores for every station, one station or one offence, without reading a case', async () => {
    const [all] = await zones({});
    const [first] = await zones({ jurisdiction: 'ps-1' });
    const [robbery] = await zones({ offenseType: 'ROBBERY' });
    expect(all!.riskScore).toBeCloseTo(0.75, 2);
    expect(first!.riskScore).toBeCloseTo(0.4, 2);
    expect(robbery!.riskScore).toBeCloseTo(0.35, 2);
    expect(await zones({ jurisdiction: 'ps-1', offenseType: 'ROBBERY' })).toEqual([]);
    expect(await zones({ windowDays: '30' })).toHaveLength(1);
    expect(caseQueries).toEqual([]);
  });

  it('works out a period that is not stored', async () => {
    expect((await zones({ windowDays: '7', jurisdiction: 'ps-2' }))[0]!.riskScore).toBeCloseTo(0.35, 2);
    expect(caseQueries).toHaveLength(1);
  });

  it('drops the score of a cell whose cases are gone', async () => {
    cases = [];
    await refreshZoneScores();
    expect(await zones({})).toEqual([]);
  });
});
