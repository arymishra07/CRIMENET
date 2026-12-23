/**
 * Graph writer barrel — imports all writer functions.
 *
 * Call these after a Postgres row is confirmed (entity-resolution confirm,
 * face-match confirm, or a new CallRecord/Transaction/CoOccurrence/FamilyOrAssociate
 * insert) to keep the Neo4j graph in sync.
 *
 * Each function uses MERGE so it is safe to call multiple times (idempotent).
 */

export { syncPersonNode } from './person.writer.js';
export { syncCallEdge } from './call.writer.js';
export { syncTransactionEdge } from './transaction.writer.js';
export { syncCoOccurrenceEdge } from './co-occurrence.writer.js';
export { syncAssociationEdge } from './association.writer.js';
export { syncOwnershipEdge } from './ownership.writer.js';
