/** What the graph holds of one case. Reads only. */
import { CASE_EDGES } from '../../graph/graph-projector.service.js';
import { withReadSession } from '../../graph/neo4j.client.js';
import { AppError } from '../../types/app-error.js';
import { logger } from '../../utils/logger.js';
import type { Scope } from './case-scope.js';
import type { Count, CountedInGraph } from './count-places.js';

/** Ids for the graph: everything of the case, and what is this case's alone. */
export interface GraphIds { files: IdPair; people: IdPair; others: IdPair }
interface IdPair { own: string[]; every: string[] }

const ids = async (rows: Promise<Array<{ id: string }>>) => (await rows).map(({ id }) => id);

export async function graphIds(scope: Scope): Promise<GraphIds> {
  const { db } = scope;
  const select = { id: true } as const;
  const others = async (own: boolean) => [
    ...(await ids(db.phone.findMany({ where: own ? scope.ownPhones : scope.phones, select }))),
    ...(await ids(db.bankAccount.findMany({ where: own ? scope.ownAccounts : scope.accounts, select }))),
    ...(await ids(db.vehicle.findMany({ where: own ? scope.ownVehicles : scope.vehicles, select }))),
    ...(await ids(db.location.findMany({ where: own ? scope.ownLocations : scope.locations, select }))),
  ];
  return {
    files: { own: await ids(db.evidenceFile.findMany({ where: scope.ownFiles, select })), every: await ids(db.evidenceFile.findMany({ where: scope.files, select })) },
    people: { own: await ids(db.person.findMany({ where: scope.ownPeople, select })), every: await ids(db.person.findMany({ where: scope.people, select })) },
    others: { own: await others(true), every: await others(false) },
  };
}

const LINKS = `MATCH ()-[r:${CASE_EDGES}]->() WHERE r.caseId = $caseId RETURN count(r) AS n`;
/** Ownership and association are facts about a person and go with the person. */
const PERSON_LINKS = 'MATCH (p:Person)-[r:OWNS|ASSOCIATED_WITH]-() WHERE p.id IN $ids RETURN count(DISTINCT r) AS n';
// By its own case id, so that a node whose file is no longer on record is found too.
const FILES = 'MATCH (n:Evidence) WHERE n.caseId = $caseId AND NOT n.id IN $kept RETURN count(n) AS n';
const CASE = 'MATCH (n:Case {id: $caseId}) RETURN count(n) AS n';
const PEOPLE = 'MATCH (n:Person) WHERE n.id IN $ids RETURN count(n) AS n';
const OTHERS = 'MATCH (n) WHERE (n:Phone OR n:BankAccount OR n:Vehicle OR n:Location) AND n.id IN $ids RETURN count(n) AS n';

export async function countGraph(caseId: string, { files, people, others }: GraphIds, timeoutMs = 15_000): Promise<Record<CountedInGraph, Count>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tooLate = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('The graph did not answer in time')), timeoutMs);
  });
  const read = withReadSession(async (session) => {
    const count = async (cypher: string, params: object) => Number(String((await session.run(cypher, params, { timeout: timeoutMs })).records[0]?.get('n') ?? 0));
    const pair = async (cypher: string, list: IdPair) => ({ own: await count(cypher, { ids: list.own }), every: await count(cypher, { ids: list.every }) });
    const mine = new Set(files.own);
    const everyFile = await count(FILES, { caseId, kept: [] });
    const ownFiles = await count(FILES, { caseId, kept: files.every.filter((id) => !mine.has(id)) });
    const theCase = await count(CASE, { caseId });
    const links = await count(LINKS, { caseId });
    const personLinks = await pair(PERSON_LINKS, people);
    const persons = await pair(PEOPLE, people);
    const things = await pair(OTHERS, others);
    const nodes = theCase + ownFiles + persons.own + things.own;
    return {
      'graph-links': { goes: links + personLinks.own, shared: personLinks.every - personLinks.own, stays: 0 },
      'graph-nodes': { goes: nodes, shared: theCase + everyFile + persons.every + things.every - nodes, stays: 0 },
    };
  });
  try {
    return await Promise.race([read, tooLate]);
  } catch (error) {
    logger.warn({ caseId, error: error instanceof Error ? error.message : 'unknown' }, 'The graph could not be counted for an inventory');
    throw AppError.serviceUnavailable(503, 'The graph could not be read, so there is no complete inventory. Try again when it answers.');
  } finally {
    clearTimeout(timer);
    read.catch(() => {});
  }
}
