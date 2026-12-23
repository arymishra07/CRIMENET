/**
 * Writes/updates a Person node in Neo4j.
 * Safe to call on every confirm — MERGE is idempotent.
 */
import neo4jDriver from '../neo4j.client.js';
import { namelessPeople, NODE_WITHOUT_NAME } from '../protected-nodes.js';

export interface PersonNodeInput {
  id: string;
  fullName: string | null;
  aliases: string[];
  isMinor: boolean;
  status: string;
  updatedAt: Date;
}

export async function syncPersonNode(person: PersonNodeInput): Promise<void> {
  const nameless = (await namelessPeople([person])).has(person.id);
  const session = neo4jDriver.session();
  try {
    await session.run(
      `MERGE (p:Person {id: $id})
       SET p.fullName = $fullName,
           p.aliases  = $aliases,
           p.status   = $status,
           p.syncedAt = $syncedAt`,
      {
        id: person.id,
        fullName: nameless ? NODE_WITHOUT_NAME : (person.fullName ?? ''),
        aliases: nameless ? [] : person.aliases,
        status: person.status,
        syncedAt: person.updatedAt.toISOString(),
      },
    );
  } finally {
    await session.close();
  }
}
