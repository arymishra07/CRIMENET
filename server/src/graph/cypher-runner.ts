/**
 * The seam between graph queries and the driver, so that a query can also run inside a
 * caller's transaction (integration tests roll theirs back).
 */
import neo4j from 'neo4j-driver';
import { withReadSession } from './neo4j.client.js';

export interface CypherRecord {
  keys: readonly PropertyKey[];
  get(key: string): unknown;
}

export type CypherRunner = (
  cypher: string,
  params: Record<string, unknown>,
) => Promise<{ records: readonly CypherRecord[] }>;

/** Auto-commit read, one session per statement. */
export const readRunner: CypherRunner = (cypher, params) =>
  withReadSession((session) => session.run(cypher, params));

/** Converts driver integers, nodes and lists to plain JSON values. */
export function toPlain(value: unknown): unknown {
  if (neo4j.isInt(value)) return value.toNumber();
  if (Array.isArray(value)) return value.map(toPlain);
  if (value !== null && typeof value === 'object') {
    const source = 'properties' in value ? (value.properties as object) : value;
    return Object.fromEntries(Object.entries(source).map(([key, item]) => [key, toPlain(item)]));
  }
  return value;
}

export async function queryRows(
  run: CypherRunner,
  cypher: string,
  params: Record<string, unknown>,
): Promise<Record<string, unknown>[]> {
  const { records } = await run(cypher, params);
  return records.map((record) =>
    Object.fromEntries(record.keys.map((key) => [String(key), toPlain(record.get(String(key)))])),
  );
}
