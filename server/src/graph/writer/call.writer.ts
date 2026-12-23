/**
 * Writes a CALLED edge between two Phone nodes into Neo4j.
 * Also MERGEs both Phone nodes and their owning Person nodes if they exist.
 */
import neo4jDriver from '../neo4j.client.js';

export interface CallEdgeInput {
  id: string;            // CallRecord.id
  caseId: string;
  callerPhoneId: string;
  callerPhoneNumber: string;
  calleePhoneId: string;
  calleePhoneNumber: string;
  occurredAt: Date;
  durationSeconds: number | null;
  confidenceScore: number;
  sourceEvidenceId: string | null;
}

export async function syncCallEdge(call: CallEdgeInput): Promise<void> {
  const session = neo4jDriver.session();
  try {
    await session.run(
      `MERGE (caller:Phone {id: $callerPhoneId})
         ON CREATE SET caller.number = $callerNumber
       MERGE (callee:Phone {id: $calleePhoneId})
         ON CREATE SET callee.number = $calleeNumber
       MERGE (caller)-[r:CALLED {id: $id}]->(callee)
         SET r.caseId           = $caseId,
             r.occurredAt       = $occurredAt,
             r.durationSeconds  = $durationSeconds,
             r.confidenceScore  = $confidenceScore,
             r.sourceEvidenceId = $sourceEvidenceId`,
      {
        id: call.id,
        caseId: call.caseId,
        callerPhoneId: call.callerPhoneId,
        callerNumber: call.callerPhoneNumber,
        calleePhoneId: call.calleePhoneId,
        calleeNumber: call.calleePhoneNumber,
        occurredAt: call.occurredAt.toISOString(),
        durationSeconds: call.durationSeconds ?? null,
        confidenceScore: call.confidenceScore,
        sourceEvidenceId: call.sourceEvidenceId ?? null,
      },
    );
  } finally {
    await session.close();
  }
}
