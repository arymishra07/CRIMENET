/**
 * In-memory GDS graph of the person-to-person ties of one case: calls between their phones,
 * transfers between their accounts, co-occurrence and association. It exists for the length
 * of one computation and is dropped afterwards.
 */
import { randomUUID } from 'node:crypto';
import { personInCase, relInCase } from '../case-scope.js';
import { queryRows, type CypherRunner } from '../cypher-runner.js';
import { decoyIds } from '../../dlp/tripwire-scope.js';

/** Every tie of the case, `a` to `b` once each way it was recorded, with the records that make it. */
const TIES = `
  MATCH (a:Person)
  WHERE ${personInCase('a')} AND NOT a.id IN $decoys
  CALL (a) {
    MATCH (a)-[mine:OWNS]->(:Phone)-[r:CALLED]-(:Phone)<-[theirs:OWNS]-(b:Person)
    WHERE ${relInCase('r')} RETURN b, [mine, r, theirs] AS records
    UNION ALL
    MATCH (a)-[mine:OWNS]->(:BankAccount)-[r:TRANSACTS|TRANSFERRED_TO]-(:BankAccount)<-[theirs:OWNS]-(b:Person)
    WHERE ${relInCase('r')} RETURN b, [mine, r, theirs] AS records
    UNION ALL
    MATCH (a)-[r:CO_OCCURRED_WITH|ASSOCIATED_WITH]-(b:Person)
    WHERE ${relInCase('r')} RETURN b, [r] AS records
  }
  WITH a, b, records
  WHERE a.id < b.id AND ${personInCase('b')} AND NOT b.id IN $decoys
`;

const PROJECT = `
  ${TIES}
  WITH DISTINCT a, b
  WITH gds.graph.project($graphName, a, b, {}, { undirectedRelationshipTypes: ['*'] }) AS g
  RETURN g.nodeCount AS nodeCount
`;

const TIE_SOURCES = `
  ${TIES}
  UNWIND records AS record
  RETURN a.id AS personA, b.id AS personB, collect(DISTINCT record.sourceEvidenceId) AS files
`;

export interface Tie {
  people: [string, string];
  files: string[];
}

/** The ties the projection holds, and the files each was read from. */
export async function tiesOfCase(caseId: string, run: CypherRunner): Promise<Tie[]> {
  const rows = await queryRows(run, TIE_SOURCES, { caseId, decoys: await decoyIds('PERSON') });
  return rows.map((row) => ({ people: [row.personA as string, row.personB as string], files: row.files as string[] }));
}

/** The files behind the ties of one person, or only those to the people `other` accepts. */
export function filesBehind(ties: Tie[], personId: string, other: (id: string) => boolean = () => true): string[] {
  const own = ties.filter(({ people: [a, b] }) => (a === personId && other(b)) || (b === personId && other(a)));
  return [...new Set(own.flatMap((tie) => tie.files))].sort();
}

/**
 * Projects the case, hands the graph's name to `work` and drops the graph.
 * Returns an empty list when the case has no tie to analyse.
 */
export async function withCaseProjection<T>(
  caseId: string,
  run: CypherRunner,
  work: (graphName: string) => Promise<T[]>,
): Promise<T[]> {
  const graphName = `case-${caseId}-${randomUUID()}`;
  try {
    const [projected] = await queryRows(run, PROJECT, { caseId, graphName, decoys: await decoyIds('PERSON') });
    if (!projected?.nodeCount) return [];
    return await work(graphName);
  } finally {
    await run('CALL gds.graph.drop($graphName, false) YIELD graphName RETURN graphName', { graphName });
  }
}

/** One `gds.*.stream` result joined to the person it scores. */
export function streamPeople(run: CypherRunner, procedure: string, value: string, graphName: string) {
  return queryRows(
    run,
    `CALL ${procedure}($graphName) YIELD nodeId, ${value}
     WITH gds.util.asNode(nodeId) AS person, ${value}
     RETURN person.id AS personId, person.fullName AS fullName, ${value} AS value`,
    { graphName },
  );
}
