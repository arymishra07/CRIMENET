/**
 * The graph tools and analyses against a real Neo4j with GDS. Everything runs in one
 * transaction that is rolled back. Skipped when no database is reachable.
 */
import { afterAll, describe, expect, it } from 'bun:test';
import neo4jDriver from '../../src/graph/neo4j.client.js';
import { graphScenario } from './graph-scenario.js';

const reachable = await neo4jDriver.verifyConnectivity().then(() => true, () => false);

describe.skipIf(!reachable)('graph queries on Neo4j', () => {
  afterAll(() => neo4jDriver.close());

  it('stay inside the case', async () => {
    const session = neo4jDriver.session();
    const transaction = session.beginTransaction();
    try {
      for (const check of await graphScenario((cypher, params) => transaction.run(cypher, params))) {
        expect([check.name, check.actual]).toEqual([check.name, check.expected]);
      }
    } finally {
      await transaction.rollback();
      await session.close();
    }
  }, 60_000);
});
