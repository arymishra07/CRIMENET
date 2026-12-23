/**
 * Writes a TRANSFERRED_TO edge between BankAccount nodes into Neo4j.
 */
import neo4jDriver from '../neo4j.client.js';

export interface TransactionEdgeInput {
  id: string;
  caseId: string;
  fromAccountId: string;
  fromAccountNumber: string;
  toAccountId: string;
  toAccountNumber: string;
  amount: number;
  occurredAt: Date;
  confidenceScore: number;
  sourceEvidenceId: string | null;
}

export async function syncTransactionEdge(tx: TransactionEdgeInput): Promise<void> {
  const session = neo4jDriver.session();
  try {
    await session.run(
      `MERGE (from:BankAccount {id: $fromAccountId})
         ON CREATE SET from.number = $fromAccountNumber
       MERGE (to:BankAccount {id: $toAccountId})
         ON CREATE SET to.number = $toAccountNumber
       MERGE (from)-[r:TRANSFERRED_TO {id: $id}]->(to)
         SET r.caseId           = $caseId,
             r.amount           = $amount,
             r.occurredAt       = $occurredAt,
             r.confidenceScore  = $confidenceScore,
             r.sourceEvidenceId = $sourceEvidenceId`,
      {
        id: tx.id,
        caseId: tx.caseId,
        fromAccountId: tx.fromAccountId,
        fromAccountNumber: tx.fromAccountNumber,
        toAccountId: tx.toAccountId,
        toAccountNumber: tx.toAccountNumber,
        amount: tx.amount,
        occurredAt: tx.occurredAt.toISOString(),
        confidenceScore: tx.confidenceScore,
        sourceEvidenceId: tx.sourceEvidenceId ?? null,
      },
    );
  } finally {
    await session.close();
  }
}
