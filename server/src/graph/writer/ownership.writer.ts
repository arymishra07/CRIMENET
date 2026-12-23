/**
 * Writes an OWNS edge from a Person node to a Phone / BankAccount / Vehicle node.
 */
import neo4jDriver from '../neo4j.client.js';

export interface OwnershipEdgeInput {
  id: string;
  personId: string;
  assetType: string;   // 'PHONE' | 'BANK_ACCOUNT' | 'VEHICLE'
  assetId: string;     // phoneId | bankAccountId | vehicleId
  assetLabel: string;  // Neo4j node label: 'Phone' | 'BankAccount' | 'Vehicle'
  createdAt: Date;
}

export async function syncOwnershipEdge(own: OwnershipEdgeInput): Promise<void> {
  const session = neo4jDriver.session();
  try {
    // Build MERGE with dynamic label via apoc.merge.node would need APOC.
    // Instead, use a parameterised label check approach via templated Cypher.
    // We run with string-interpolated label — safe here since assetLabel is enum-controlled.
    await session.run(
      `MERGE (p:Person {id: $personId})
       MERGE (a:\`${own.assetLabel}\` {id: $assetId})
       MERGE (p)-[r:OWNS {id: $id}]->(a)
         SET r.assetType = $assetType,
             r.createdAt = $createdAt`,
      {
        id: own.id,
        personId: own.personId,
        assetId: own.assetId,
        assetType: own.assetType,
        createdAt: own.createdAt.toISOString(),
      },
    );
  } finally {
    await session.close();
  }
}
