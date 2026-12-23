/**
 * Cypher predicates that keep a graph query inside one case. Every query using them binds
 * `$caseId`. Apply them to every node and relationship of a path, not only the first hop.
 *
 * Calls, transfers and co-occurrences are recorded per case and carry `caseId`. Associations
 * and ownership are facts about people, stored once: their `caseId` is missing or names the
 * case that projected them last, so they count when every person on the edge is in the case.
 */

/** Relationship types that connect people, their assets and each other. */
export const LINK_TYPES = [
  'CALLED',
  'TRANSFERRED_TO',
  'TRANSACTS',
  'CO_OCCURRED_WITH',
  'ASSOCIATED_WITH',
  'OWNS',
] as const;

export type LinkType = (typeof LINK_TYPES)[number];

/** True when the person bound to `node` is involved in the case. */
export function personInCase(node: string): string {
  return `EXISTS { (${node})-[:INVOLVED_IN]->(:Case {id: $caseId}) }`;
}

/** True when the node is not a person, or is a person of the case. */
export function nodeInCase(node: string): string {
  return `(NOT ${node}:Person OR ${personInCase(node)})`;
}

/** True when the relationship bound to `rel` may be read from the case. */
export function relInCase(rel: string): string {
  return `coalesce(CASE WHEN type(${rel}) IN ['ASSOCIATED_WITH', 'OWNS']
    THEN all(endpoint IN [startNode(${rel}), endNode(${rel})] WHERE ${nodeInCase('endpoint')})
    ELSE ${rel}.caseId = $caseId END, false)`;
}

/** Every relationship and every person along `path` is inside the case. */
export function pathInCase(path: string): string {
  return `all(rel IN relationships(${path}) WHERE ${relInCase('rel')})
    AND all(n IN nodes(${path}) WHERE ${nodeInCase('n')})`;
}
