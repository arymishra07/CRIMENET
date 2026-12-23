/** Agent graph tools: case scope on every query, integer limits, arguments honoured. */
import { beforeEach, describe, expect, it, mock } from 'bun:test';
import neo4j from 'neo4j-driver';

let cypher = '';
let params: Record<string, unknown> = {};
let snapshot: unknown = null;

mock.module('../src/graph/neo4j.client.js', () => ({
  runReadOnlyCypher: async (text: string, values: Record<string, unknown>) => {
    cypher = text.replace(/\s+/g, ' ');
    params = values;
    return { records: [] };
  },
  withReadSession: async () => ({ records: [] }),
  default: {},
}));
mock.module('../src/lib/db.js', () => ({ default: { analyticsSnapshot: { findUnique: async () => snapshot } } }));

const tools = await import('../src/agent/tools/graph-tools.js');

const CASE = 'ccasescope000000000000000';
const A = 'cpersonaaaaaaaaaaaaaaaaaa';
const B = 'cpersonbbbbbbbbbbbbbbbbbb';
const IN_CASE = '-[:INVOLVED_IN]->(:Case {id: $caseId})';

beforeEach(() => {
  cypher = '';
  params = {};
  snapshot = null;
});

const calls: Array<[string, () => Promise<unknown>]> = [
  ['findPerson', () => tools.findPerson({ name: 'ravi' }, CASE)],
  ['getProfile', () => tools.getProfile({ personId: A }, CASE)],
  ['neighbors', () => tools.neighbors({ personId: A, depth: 3 }, CASE)],
  ['pathBetween', () => tools.pathBetween({ personAId: A, personBId: B, maxHops: 4 }, CASE)],
  ['topContacts', () => tools.topContacts({ personId: A, limit: 5 }, CASE)],
  ['commonContacts', () => tools.commonContacts({ personAId: A, personBId: B }, CASE)],
  ['timeline', () => tools.timeline({ entityId: A, limit: 5 }, CASE)],
  ['communityOf', () => tools.communityOf({ personId: A }, CASE)],
];

describe('graph tools', () => {
  it.each(calls)('%s reads only people of the case', async (_name, call) => {
    await call();
    expect(cypher).toContain(IN_CASE);
    expect(params.caseId).toBe(CASE);
  });

  it.each(calls.filter(([name]) => name !== 'getProfile' && name !== 'pathBetween'))(
    '%s sends its limit as a Neo4j integer',
    async (_name, call) => {
      await call();
      expect(neo4j.isInt(params.limit)).toBeTrue();
    },
  );

  it('multi-hop queries check every relationship of the path', async () => {
    for (const [name, call] of calls.filter(([n]) => n === 'neighbors' || n === 'pathBetween')) {
      await call();
      expect([name, /all\(rel IN relationships\(path\) WHERE/.test(cypher)]).toEqual([name, true]);
      expect(cypher).not.toContain('r[0].caseId');
    }
  });

  it('associations and ownership are not dropped for lacking a case id', async () => {
    await tools.neighbors({ personId: A, depth: 2 }, CASE);
    expect(cypher).toContain("IN ['ASSOCIATED_WITH', 'OWNS']");
  });

  it('moneyFlow honours direction and minimum amount', async () => {
    const run = async (direction: 'IN' | 'OUT' | 'BOTH') => {
      await tools.moneyFlow({ accountId: A, direction, depth: 2, minAmount: 500, limit: 10 }, CASE);
      return cypher;
    };
    expect(await run('OUT')).toContain(']->(other:BankAccount)');
    expect(await run('IN')).toContain('<-[r:TRANSFERRED_TO|TRANSACTS*1..2]-(other:BankAccount)');
    expect(await run('BOTH')).toContain('})-[r:TRANSFERRED_TO|TRANSACTS*1..2]-(other:BankAccount)');
    expect(cypher).toContain('rel.amount >= $minAmount');
    expect(params.minAmount).toBe(500);
  });

  it('a failed query is an error, not an empty answer', async () => {
    await expect(tools.findPerson({ name: 'x' }, '')).rejects.toThrow();
  });

  it('reads the stored analysis, which is a plain list of rows', async () => {
    snapshot = { payload: [{ personId: A, fullName: 'A', score: 2, communityId: 7 }] };
    expect(await tools.communityOf({ personId: A }, CASE)).toEqual([{ personId: A, communityId: 7 }]);
    expect(await tools.centralityTop({ limit: 1 }, CASE)).toEqual([{ personId: A, fullName: 'A', score: 2 }]);
    expect(cypher).toBe('');
  });
});
