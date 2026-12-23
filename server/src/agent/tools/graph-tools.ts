/**
 * Typed graph tools for the agentic query pipeline.
 *
 * Rules:
 * - `caseId` comes from the server context, never from model output or user input.
 * - Every node and relationship read is checked against that case (`graph/case-scope.ts`).
 * - Queries are fixed text with parameters; model-written Cypher is never run.
 * - Reads only, with a 5 s timeout. A failed query is an error, not an empty result.
 */
import neo4j from 'neo4j-driver';
import { z } from 'zod';
import { LINK_TYPES, nodeInCase, pathInCase, personInCase, relInCase, type LinkType } from '../../graph/case-scope.js';
import { queryRows, type CypherRunner } from '../../graph/cypher-runner.js';
import { runReadOnlyCypher } from '../../graph/neo4j.client.js';
import { logger } from '../../utils/logger.js';

const TOOL_TIMEOUT_MS = 5000;
const DEFAULT_LIMIT = 50;

const toolRunner: CypherRunner = (cypher, params) => runReadOnlyCypher(cypher, params, TOOL_TIMEOUT_MS);

const linkPattern = (types: readonly LinkType[]) => types.join('|');
const PERSON_TIES = linkPattern(['CO_OCCURRED_WITH', 'ASSOCIATED_WITH']);
const TRANSFERS = linkPattern(['TRANSFERRED_TO', 'TRANSACTS']);

/** Neo4j rejects a float where it wants an integer, and JS numbers are floats. */
const limitParam = (limit: number) => neo4j.int(limit);

async function runTool(
  run: CypherRunner,
  tool: string,
  caseId: string,
  cypher: string,
  params: Record<string, unknown>,
): Promise<Record<string, unknown>[]> {
  if (!caseId) throw new Error('A graph tool needs the case it is reading');
  logger.debug({ tool, caseId }, '[graph-tools] query');
  return queryRows(run, cypher, { ...params, caseId });
}

/** Time bounds on a relationship. Ownership has no date of its own and is not filtered. */
function timeFilter(rel: string, from?: string, to?: string): string {
  const bounds = [
    from ? `datetime(${rel}.occurredAt) >= datetime($from)` : null,
    to ? `datetime(${rel}.occurredAt) <= datetime($to)` : null,
  ].filter(Boolean);
  return bounds.length === 0 ? 'true' : `(type(${rel}) = 'OWNS' OR (${bounds.join(' AND ')}))`;
}

// ── Input schemas ────────────────────────────────────────────────────────────

const id = z.string().cuid();
const when = z.string().datetime().optional();

export const FindPersonSchema = z.object({
  name: z.string().min(1).max(200).describe('Name or partial name to search for'),
});
export const GetProfileSchema = z.object({ personId: id.describe('Person node id') });
export const NeighborsSchema = z.object({
  personId: id,
  depth: z.number().int().min(1).max(3).default(1),
  edgeTypes: z.array(z.enum(LINK_TYPES)).optional(),
  from: when.describe('ISO datetime lower bound'),
  to: when.describe('ISO datetime upper bound'),
});
export const PathBetweenSchema = z
  .object({ personAId: id, personBId: id, maxHops: z.number().int().min(1).max(6).default(4) })
  .refine((v) => v.personAId !== v.personBId, { message: 'Choose two different people' });
export const CallsBetweenSchema = z.object({
  phoneAId: id,
  phoneBId: id,
  from: when,
  to: when,
  limit: z.number().int().min(1).max(100).default(DEFAULT_LIMIT),
});
export const TopContactsSchema = z.object({ personId: id, limit: z.number().int().min(1).max(20).default(10) });
export const CommonContactsSchema = z.object({ personAId: id, personBId: id });
export const MoneyFlowSchema = z.object({
  accountId: id,
  direction: z.enum(['IN', 'OUT', 'BOTH']).default('BOTH'),
  depth: z.number().int().min(1).max(3).default(1),
  minAmount: z.number().nonnegative().optional(),
  limit: z.number().int().min(1).max(100).default(DEFAULT_LIMIT),
});
export const TimelineSchema = z.object({
  entityId: id,
  from: when,
  to: when,
  limit: z.number().int().min(1).max(100).default(DEFAULT_LIMIT),
});
export const CommunityOfSchema = z.object({ personId: id });
export const CentralityTopSchema = z.object({ limit: z.number().int().min(1).max(20).default(10) });

// ── Tools ────────────────────────────────────────────────────────────────────

/** People of the case whose name or alias contains the text. */
export async function findPerson(input: z.input<typeof FindPersonSchema>, caseId: string, run = toolRunner) {
  const { name } = FindPersonSchema.parse(input);
  return runTool(run, 'findPerson', caseId, `
    MATCH (p:Person)-[:INVOLVED_IN]->(:Case {id: $caseId})
    WHERE toLower(coalesce(p.fullName, '')) CONTAINS toLower($name)
       OR any(alias IN coalesce(p.aliases, []) WHERE toLower(alias) CONTAINS toLower($name))
    RETURN DISTINCT p.id AS personId, p.fullName AS fullName, p.aliases AS aliases
    ORDER BY fullName LIMIT $limit
  `, { name, limit: limitParam(DEFAULT_LIMIT) });
}

/** A person of the case with the assets recorded as theirs. Empty for anyone else. */
export async function getProfile(input: z.input<typeof GetProfileSchema>, caseId: string, run = toolRunner) {
  const { personId } = GetProfileSchema.parse(input);
  return runTool(run, 'getProfile', caseId, `
    MATCH (p:Person {id: $personId})
    WHERE ${personInCase('p')}
    OPTIONAL MATCH (p)-[o:OWNS]->(asset)
    WHERE ${relInCase('o')}
    RETURN p {.id, .fullName, .aliases} AS person,
           [a IN collect(DISTINCT asset) | {
             assetId: a.id, assetType: labels(a)[0],
             label: coalesce(a.number, a.accountNumber, a.plateNumber)
           }] AS assets
    LIMIT 1
  `, { personId });
}

/** Everything within `depth` hops of a person, along links of this case only. */
export async function neighbors(input: z.input<typeof NeighborsSchema>, caseId: string, run = toolRunner) {
  const { personId, depth, edgeTypes, from, to } = NeighborsSchema.parse(input);
  const types = linkPattern(edgeTypes?.length ? edgeTypes : LINK_TYPES);
  return runTool(run, 'neighbors', caseId, `
    MATCH path = (p:Person {id: $personId})-[:${types}*1..${depth}]-(neighbor)
    WHERE neighbor <> p AND ${pathInCase('path')}
      AND all(rel IN relationships(path) WHERE ${timeFilter('rel', from, to)})
    WITH neighbor, path ORDER BY length(path)
    WITH neighbor, head(collect(path)) AS shortest
    WITH neighbor, shortest, last(relationships(shortest)) AS via
    RETURN neighbor.id AS neighborId,
           coalesce(neighbor.fullName, neighbor.number, neighbor.accountNumber, neighbor.plateNumber) AS fullName,
           ${relName('via')} AS relType, via.id AS edgeId, via.sourceEvidenceId AS sourceEvidenceId,
           length(shortest) AS hops
    ORDER BY hops, neighborId LIMIT $limit
  `, { personId, from, to, limit: limitParam(DEFAULT_LIMIT) });
}

/** A family tie is stored as an association that says so; an answer should call it family. */
const relName = (rel: string) => `CASE WHEN type(${rel}) = 'ASSOCIATED_WITH' AND ${rel}.type = 'FAMILY' THEN 'FAMILY' ELSE type(${rel}) END`;

/** The shortest chain of case links between two people of the case. */
export async function pathBetween(input: z.input<typeof PathBetweenSchema>, caseId: string, run = toolRunner) {
  const { personAId, personBId, maxHops } = PathBetweenSchema.parse(input);
  return runTool(run, 'pathBetween', caseId, `
    MATCH (a:Person {id: $personAId}), (b:Person {id: $personBId})
    WHERE ${personInCase('a')} AND ${personInCase('b')}
    MATCH path = shortestPath((a)-[:${linkPattern(LINK_TYPES)}*1..${maxHops}]-(b))
    WHERE ${pathInCase('path')}
    RETURN [n IN nodes(path) | n.id] AS nodeIds,
           [n IN nodes(path) | coalesce(n.fullName, n.number, n.accountNumber)] AS names,
           [rel IN relationships(path) | ${relName('rel')}] AS relTypes,
           [rel IN relationships(path) | rel.id] AS edgeIds,
           length(path) AS hops
    LIMIT 5
  `, { personAId, personBId });
}

/** Call records of this case between two phones. */
export async function callsBetween(input: z.input<typeof CallsBetweenSchema>, caseId: string, run = toolRunner) {
  const { phoneAId, phoneBId, from, to, limit } = CallsBetweenSchema.parse(input);
  return runTool(run, 'callsBetween', caseId, `
    MATCH (:Phone {id: $phoneAId})-[r:CALLED]-(:Phone {id: $phoneBId})
    WHERE ${relInCase('r')} AND ${timeFilter('r', from, to)}
    RETURN r.id AS edgeId, r.occurredAt AS occurredAt, r.durationSeconds AS durationSeconds,
           r.confidenceScore AS confidence, r.sourceEvidenceId AS sourceEvidenceId
    ORDER BY occurredAt DESC LIMIT $limit
  `, { phoneAId, phoneBId, from, to, limit: limitParam(limit) });
}

/** The people most often tied to a person by co-occurrence or association. */
export async function topContacts(input: z.input<typeof TopContactsSchema>, caseId: string, run = toolRunner) {
  const { personId, limit } = TopContactsSchema.parse(input);
  return runTool(run, 'topContacts', caseId, `
    MATCH (p:Person {id: $personId})-[r:${PERSON_TIES}]-(other:Person)
    WHERE ${personInCase('p')} AND ${personInCase('other')} AND ${relInCase('r')}
    RETURN other.id AS contactId, other.fullName AS fullName, count(DISTINCT r) AS interactions
    ORDER BY interactions DESC, contactId LIMIT $limit
  `, { personId, limit: limitParam(limit) });
}

/** People of the case tied to both of two people. */
export async function commonContacts(input: z.input<typeof CommonContactsSchema>, caseId: string, run = toolRunner) {
  const { personAId, personBId } = CommonContactsSchema.parse(input);
  return runTool(run, 'commonContacts', caseId, `
    MATCH (a:Person {id: $personAId})-[r1:${PERSON_TIES}]-(common:Person)-[r2:${PERSON_TIES}]-(b:Person {id: $personBId})
    WHERE ${personInCase('a')} AND ${personInCase('b')} AND ${personInCase('common')}
      AND ${relInCase('r1')} AND ${relInCase('r2')}
      AND common.id <> $personAId AND common.id <> $personBId
    RETURN DISTINCT common.id AS personId, common.fullName AS fullName,
           type(r1) AS relToA, type(r2) AS relToB
    ORDER BY personId LIMIT $limit
  `, { personAId, personBId, limit: limitParam(DEFAULT_LIMIT) });
}

/** Transfers of this case out of, into, or either way from an account. */
export async function moneyFlow(input: z.input<typeof MoneyFlowSchema>, caseId: string, run = toolRunner) {
  const { accountId, direction, depth, minAmount, limit } = MoneyFlowSchema.parse(input);
  const hop = `-[r:${TRANSFERS}*1..${depth}]-`;
  const arrow = direction === 'OUT' ? `${hop}>` : direction === 'IN' ? `<${hop}` : hop;
  return runTool(run, 'moneyFlow', caseId, `
    MATCH (a:BankAccount {id: $accountId})${arrow}(other:BankAccount)
    WHERE other <> a
      AND all(rel IN r WHERE ${relInCase('rel')} AND ($minAmount IS NULL OR rel.amount >= $minAmount))
    WITH other, r ORDER BY size(r)
    WITH other, head(collect(r)) AS chain
    WITH other, chain, last(chain) AS via
    RETURN other.id AS accountId, coalesce(other.accountNumber, other.number) AS accountNumber,
           via.amount AS amount, via.occurredAt AS occurredAt, via.id AS edgeId,
           size(chain) AS hops
    ORDER BY hops, accountId LIMIT $limit
  `, { accountId, minAmount: minAmount ?? null, limit: limitParam(limit) });
}

/** Dated and undated links of one entity, oldest first. */
export async function timeline(input: z.input<typeof TimelineSchema>, caseId: string, run = toolRunner) {
  const { entityId, from, to, limit } = TimelineSchema.parse(input);
  return runTool(run, 'timeline', caseId, `
    MATCH (e)-[r:${linkPattern(LINK_TYPES)}]-(other)
    WHERE e.id = $entityId AND ${nodeInCase('e')} AND ${nodeInCase('other')}
      AND ${relInCase('r')} AND ${timeFilter('r', from, to)}
    RETURN type(r) AS eventType, r.occurredAt AS occurredAt, r.id AS edgeId, other.id AS otherId
    ORDER BY occurredAt ASC LIMIT $limit
  `, { entityId, from, to, limit: limitParam(limit) });
}

// ── Analytics ────────────────────────────────────────────────────────────────

/** The stored analytics result of a case. Snapshots hold a plain list of rows. */
async function snapshotRows<T>(caseId: string, kind: string, row: z.ZodType<T>): Promise<T[] | null> {
  const prisma = (await import('../../lib/db.js')).default;
  const snapshot = await prisma.analyticsSnapshot.findUnique({
    where: { caseId_kind: { caseId, kind } },
    select: { payload: true },
  });
  const parsed = z.array(row).safeParse(snapshot?.payload);
  return parsed.success ? parsed.data : null;
}

/** The person's community in the latest analysis, otherwise their direct ties. */
export async function communityOf(input: z.input<typeof CommunityOfSchema>, caseId: string, run = toolRunner) {
  const { personId } = CommunityOfSchema.parse(input);
  const members = await snapshotRows(caseId, 'community', z.object({ personId: z.string(), communityId: z.number() }));
  const member = members?.find((m) => m.personId === personId);
  if (member) return [{ personId, communityId: member.communityId }];

  return runTool(run, 'communityOf', caseId, `
    MATCH (p:Person {id: $personId})-[r:${PERSON_TIES}]-(neighbor:Person)
    WHERE ${personInCase('p')} AND ${personInCase('neighbor')} AND ${relInCase('r')}
    RETURN neighbor.id AS neighborId, neighbor.fullName AS fullName, type(r) AS relType
    ORDER BY neighborId LIMIT $limit
  `, { personId, limit: limitParam(20) });
}

/** The most central people of the case: from the latest analysis, otherwise by link count. */
export async function centralityTop(input: z.input<typeof CentralityTopSchema>, caseId: string, run = toolRunner) {
  const { limit } = CentralityTopSchema.parse(input);
  const ranked = await snapshotRows(
    caseId,
    'centrality',
    z.object({ personId: z.string(), fullName: z.string().nullable(), score: z.number() }),
  );
  if (ranked) return ranked.slice(0, limit);

  return runTool(run, 'centralityTop', caseId, `
    MATCH (p:Person)-[r:${linkPattern(LINK_TYPES)}]-()
    WHERE ${personInCase('p')} AND ${relInCase('r')}
    RETURN p.id AS personId, p.fullName AS fullName, count(r) AS degree
    ORDER BY degree DESC, personId LIMIT $limit
  `, { limit: limitParam(limit) });
}
