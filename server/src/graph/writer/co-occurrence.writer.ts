/**
 * Writes a CO_OCCURRED_WITH edge between two Person nodes into Neo4j.
 */
import neo4jDriver from '../neo4j.client.js';

export interface CoOccurrenceEdgeInput {
  id: string;
  caseId: string;
  personAId: string;
  personBId: string;
  locationId: string | null;
  occurredAt: Date;
  confidenceScore: number;
  sourceEvidenceId: string | null;
}

export async function syncCoOccurrenceEdge(co: CoOccurrenceEdgeInput): Promise<void> {
  const session = neo4jDriver.session();
  try {
    await session.run(
      `MERGE (a:Person {id: $personAId})
       MERGE (b:Person {id: $personBId})
       MERGE (a)-[r:CO_OCCURRED_WITH {id: $id}]-(b)
         SET r.caseId           = $caseId,
             r.locationId       = $locationId,
             r.occurredAt       = $occurredAt,
             r.confidenceScore  = $confidenceScore,
             r.sourceEvidenceId = $sourceEvidenceId`,
      {
        id: co.id,
        caseId: co.caseId,
        personAId: co.personAId,
        personBId: co.personBId,
        locationId: co.locationId ?? null,
        occurredAt: co.occurredAt.toISOString(),
        confidenceScore: co.confidenceScore,
        sourceEvidenceId: co.sourceEvidenceId ?? null,
      },
    );
  } finally {
    await session.close();
  }
}
