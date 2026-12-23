/** Decoy records stay out of maps, analytics, exports and answers once tripwires are on. */
import { beforeEach, describe, expect, it, mock } from 'bun:test';

process.env.TRIPWIRES_ENABLED = 'true';

type Row = Record<string, any>;
const DECOYS: Record<string, string> = { CASE: 'case-decoy', PERSON: 'p-decoy', EVIDENCE_FILE: 'ev-decoy', BANK_ACCOUNT: 'acc-decoy' };
let asked: Row[] = [];
let lookups = 0;
const chunks = ['ev-real', 'ev-decoy', null].map((evidenceFileId, i) => ({ id: `c${i}`, textSnippet: `from ${evidenceFileId}`, evidenceFileId }));
const keep = async (args: Row) => (asked.push(args.where), []);

mock.module('../src/lib/db.js', () => ({
  default: {
    tripwireRecord: {
      findMany: async ({ where }: Row) => (lookups++, DECOYS[where.resourceType] ? [{ resourceId: DECOYS[where.resourceType] }] : []),
    },
    case: {
      findMany: keep, count: async (args: Row) => (asked.push(args.where), 0),
      aggregate: async (args: Row) => (asked.push(args.where), { _min: { occurredAt: null }, _max: { occurredAt: null } }),
    },
    caseAssignment: { findMany: async () => [] },
    breakGlassGrant: { findMany: async () => [] },
    evidenceFile: { groupBy: keep, findMany: keep },
    bankAccount: {
      findMany: async () => ['acc-real', 'acc-decoy'].map((id) => ({ id, accountNumber: `number-${id}`, ifsc: 'X', bankName: 'B', holderName: null })),
    },
    caseNarrativeEmbedding: { findMany: async () => chunks, count: async () => chunks.length },
    accessRequest: { findMany: async () => [] },
    personCase: { findMany: async () => [] },
  },
}));
mock.module('../src/access/access-view.service.js', () => ({ listAccessRequests: async () => [] }));

const { env } = await import('../src/env.js');
const { decoyIds } = await import('../src/dlp/tripwire-scope.js');
const { listIncidents } = await import('../src/map/incidents.service.js');
const { computeZoneRiskScores } = await import('../src/geospatial/zone-risk.service.js');
const { getHomeSummary } = await import('../src/dashboard/dashboard.service.js');
const { getCaseCentrality } = await import('../src/graph/analytics/centrality.service.js');
const { predictLinks } = await import('../src/graph/analytics/link-prediction.service.js');
const { generateWatchList } = await import('../src/money/watch-list.service.js');
const { retrieveSmallCase, retrieveLookup } = await import('../src/rag/retriever.js');
const { collectGraphFacts, graphTools } = await import('../src/rag/graph-facts.js');

const officer = { id: 'u1', role: 'SUPERVISOR' as const, policeStationId: 'ps-1' };
beforeEach(() => {
  asked = [];
});
const excluded = () => JSON.stringify(asked);

describe('decoy records', () => {
  it('are left off the map and the zone risk scores', async () => {
    await listIncidents(officer, {});
    await computeZoneRiskScores();
    for (const where of asked) expect(JSON.stringify(where)).toContain('"notIn":["case-decoy"]');
  });

  it('are left out of the home screen counts', async () => {
    await getHomeSummary({ ...officer, name: 'n', email: 'e' } as never);
    // The FIRs are counted apart, for the cases that were just found.
    expect(asked).toHaveLength(4);
    for (const where of asked.slice(0, 3)) expect(JSON.stringify(where)).toContain('case-decoy');
    for (const where of asked.slice(2)) expect(JSON.stringify(where)).toContain('ev-decoy');
  });

  it('are left out of graph analytics', async () => {
    const params: Row[] = [];
    const run = (async (query: string, values: Row) => (params.push({ query, values }), { records: [] })) as never;
    await getCaseCentrality('case-1', run);
    await predictLinks('case-1', 5, run);
    for (const { query, values } of [params[0]!, params.at(-1)!]) {
      expect(query).toContain('IN $decoys');
      expect(values.decoys).toEqual(['p-decoy']);
    }
  });

  it('are not written into a freeze letter', async () => {
    const { csv, letterTemplate } = await generateWatchList('case-1', ['acc-real', 'acc-decoy'], 'Officer');
    expect(csv + letterTemplate).toContain('number-acc-real');
    expect(csv + letterTemplate).not.toContain('number-acc-decoy');
  });

  it('give no passage or chart fact to an answer', async () => {
    for (const passages of [await retrieveSmallCase('case-1'), await retrieveLookup('case-1', 'from', [])]) {
      expect(passages.map((p) => p.text)).toEqual(['from ev-real', 'from null']);
    }
    const seen: string[] = [];
    const tools = { ...graphTools, getProfile: async ({ personId }: Row) => (seen.push(personId), []), pathBetween: async () => [], commonContacts: async () => [] };
    await collectGraphFacts('case-1', 'who is this', ['p-real', 'p-decoy'], tools as never);
    expect(seen).toEqual(['p-real']);
  });

  it('are not looked up at all while tripwires are off', async () => {
    env.TRIPWIRES_ENABLED = false;
    lookups = 0;
    expect(await decoyIds('CASE')).toEqual([]);
    expect(lookups).toBe(0);
    env.TRIPWIRES_ENABLED = true;
  });
});
