/**
 * Links between files in the graph. Postgres decides which there are; the graph holds a copy that the
 * projector removes and writes again, so a link that was taken back is gone after the next run.
 */
import neo4j from 'neo4j-driver';
import { SourceRelationshipKind } from '../generated/prisma/client.js';
import { acceptedSourceLinks, type AcceptedLink } from '../provenance/accepted-links.js';
import { logger } from '../utils/logger.js';
import neo4jDriver from './neo4j.client.js';

const KINDS = Object.values(SourceRelationshipKind);
/** For the projector, which clears the edges of a case by type. */
export const SOURCE_LINK_EDGES = KINDS.join('|');

/** The accepted links of a case as statements, one for each kind, because Cypher takes no type as a value. */
export async function sourceLinkEdges(caseId: string): Promise<Array<{ batch: object[]; cypher: string }>> {
  const links = await acceptedSourceLinks(caseId);
  return KINDS.map((kind) => ({
    batch: links.filter((link) => link.kind === kind).map(({ id, fromVersionId, toVersionId }) => ({ id, caseId, fromId: fromVersionId, toId: toVersionId })),
    cypher: `
      UNWIND $batch AS row
      MATCH (a:Evidence {id: row.fromId, caseId: row.caseId}), (b:Evidence {id: row.toId, caseId: row.caseId})
      MERGE (a)-[r:${kind} {id: row.id}]->(b)
      SET r.caseId = row.caseId
    `,
  }));
}

export type GraphState = 'UP_TO_DATE' | 'NOT_UP_TO_DATE';

async function linkIdsInGraph(caseId: string): Promise<string[]> {
  const session = neo4jDriver.session({ defaultAccessMode: neo4j.session.READ });
  try {
    const { records } = await session.run(
      `MATCH (:Evidence)-[r:${SOURCE_LINK_EDGES}]->(:Evidence) WHERE r.caseId = $caseId RETURN collect(r.id) AS ids`,
      { caseId },
    );
    return records[0]?.get('ids') ?? [];
  } finally {
    await session.close();
  }
}

/** Whether the graph holds exactly the accepted links. A graph that is away or slow is not up to date. */
export async function graphStateOf(caseId: string, accepted: AcceptedLink[], timeoutMs = 2_000): Promise<GraphState> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tooLate = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('The graph did not answer in time')), timeoutMs);
  });
  try {
    const held = new Set(await Promise.race([linkIdsInGraph(caseId), tooLate]));
    return held.size === accepted.length && accepted.every(({ id }) => held.has(id)) ? 'UP_TO_DATE' : 'NOT_UP_TO_DATE';
  } catch (error) {
    logger.warn({ caseId, error: error instanceof Error ? error.message : 'unknown' }, 'The graph could not be asked for its links between files');
    return 'NOT_UP_TO_DATE';
  } finally {
    clearTimeout(timer);
  }
}
