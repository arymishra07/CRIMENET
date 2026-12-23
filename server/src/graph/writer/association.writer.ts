/**
 * Writes an ASSOCIATED_WITH edge between two Person nodes (family / associate).
 */
import neo4jDriver from '../neo4j.client.js';

export interface AssociationEdgeInput {
  id: string;
  personAId: string;
  personBId: string;
  associationType: string;
  confidenceScore: number;
  sourceEvidenceId: string | null;
  createdAt: Date;
}

export async function syncAssociationEdge(assoc: AssociationEdgeInput): Promise<void> {
  const session = neo4jDriver.session();
  try {
    await session.run(
      `MERGE (a:Person {id: $personAId})
       MERGE (b:Person {id: $personBId})
       MERGE (a)-[r:ASSOCIATED_WITH {id: $id}]-(b)
         SET r.associationType  = $associationType,
             r.confidenceScore  = $confidenceScore,
             r.sourceEvidenceId = $sourceEvidenceId,
             r.createdAt        = $createdAt`,
      {
        id: assoc.id,
        personAId: assoc.personAId,
        personBId: assoc.personBId,
        associationType: assoc.associationType,
        confidenceScore: assoc.confidenceScore,
        sourceEvidenceId: assoc.sourceEvidenceId ?? null,
        createdAt: assoc.createdAt.toISOString(),
      },
    );
  } finally {
    await session.close();
  }
}
