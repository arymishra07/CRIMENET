import neo4j from 'neo4j-driver';
import { personInCase, relInCase } from '../case-scope.js';
import { queryRows, readRunner, type CypherRunner } from '../cypher-runner.js';
import { decoyIds } from '../../dlp/tripwire-scope.js';

export interface LinkPrediction {
  node1Id: string;
  node1Name: string | null;
  node2Id: string;
  node2Name: string | null;
  commonNeighbors: number;
  jaccardScore: number;
  adamicAdarScore: number;
  /** The files that record the ties to the people they share. */
  sourceEvidenceIds: string[];
}

const TIES = 'CO_OCCURRED_WITH|ASSOCIATED_WITH';

/** How many people of the case `node` is tied to. */
const degreeOf = (node: string) => `COUNT {
  MATCH (${node})-[tie:${TIES}]-(other:Person)
  WHERE ${relInCase('tie')} AND ${personInCase('other')}
  RETURN DISTINCT other
}`;

const PREDICT = `
  MATCH (p1:Person)-[r1:${TIES}]-(shared:Person)-[r2:${TIES}]-(p2:Person)
  WHERE p1.id < p2.id
    AND ${personInCase('p1')} AND ${personInCase('p2')} AND ${personInCase('shared')}
    AND ${relInCase('r1')} AND ${relInCase('r2')}
    AND NONE(person IN [p1, p2, shared] WHERE person.id IN $decoys)
    AND NOT EXISTS { MATCH (p1)-[direct:${TIES}]-(p2) WHERE ${relInCase('direct')} }
  WITH p1, p2, collect(DISTINCT shared) AS neighbours,
       collect(DISTINCT r1.sourceEvidenceId) + collect(DISTINCT r2.sourceEvidenceId) AS files
  WITH p1, p2, files, neighbours, size(neighbours) AS cnCount, ${degreeOf('p1')} AS d1, ${degreeOf('p2')} AS d2
  UNWIND neighbours AS cn
  WITH p1, p2, files, cnCount, d1, d2, ${degreeOf('cn')} AS cnDegree
  WITH p1, p2, files, cnCount, d1, d2,
       sum(CASE WHEN cnDegree > 1 THEN 1.0 / log(cnDegree) ELSE 0.0 END) AS adamicAdar
  RETURN p1.id AS node1Id, p1.fullName AS node1Name, p2.id AS node2Id, p2.fullName AS node2Name,
         cnCount, (1.0 * cnCount) / (d1 + d2 - cnCount) AS jaccard, adamicAdar, files
  ORDER BY cnCount DESC, jaccard DESC, node1Id, node2Id
  LIMIT $topK
`;

/** Pairs of the case who share contacts but have no recorded tie of their own. */
export async function predictLinks(
  caseId: string,
  topK: number = 10,
  run: CypherRunner = readRunner,
): Promise<LinkPrediction[]> {
  const rows = await queryRows(run, PREDICT, { caseId, topK: neo4j.int(topK), decoys: await decoyIds('PERSON') });
  return rows.map((row) => ({
    node1Id: row.node1Id as string,
    node1Name: (row.node1Name ?? null) as string | null,
    node2Id: row.node2Id as string,
    node2Name: (row.node2Name ?? null) as string | null,
    commonNeighbors: row.cnCount as number,
    jaccardScore: row.jaccard as number,
    adamicAdarScore: row.adamicAdar as number,
    sourceEvidenceIds: [...new Set(row.files as string[])].sort(),
  }));
}
