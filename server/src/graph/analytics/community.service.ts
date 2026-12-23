import { queryRows, readRunner, type CypherRunner } from '../cypher-runner.js';
import { filesBehind, streamPeople, tiesOfCase, withCaseProjection } from './case-projection.js';

export interface CommunityMember {
  personId: string;
  fullName: string | null;
  communityId: number;
  /** How much better these groups fit the ties than chance would. The same for every row of a case. */
  modularity: number;
  sourceEvidenceIds: string[];
}

/** Louvain communities among the people of one case. */
export async function getCaseCommunities(caseId: string, run: CypherRunner = readRunner): Promise<CommunityMember[]> {
  return withCaseProjection(caseId, run, async (graphName) => {
    const rows = await streamPeople(run, 'gds.louvain.stream', 'communityId', graphName);
    const [fit] = await queryRows(run, 'CALL gds.louvain.stats($graphName) YIELD modularity RETURN modularity', { graphName });
    const ties = await tiesOfCase(caseId, run);
    const groupOf = new Map(rows.map((row) => [row.personId as string, row.value as number]));
    return rows
      .map((row) => ({
        personId: row.personId as string,
        fullName: (row.fullName ?? null) as string | null,
        communityId: row.value as number,
        modularity: (fit?.modularity ?? 0) as number,
        sourceEvidenceIds: filesBehind(ties, row.personId as string, (id) => groupOf.get(id) === row.value),
      }))
      .sort((a, b) => a.communityId - b.communityId || a.personId.localeCompare(b.personId));
  });
}
