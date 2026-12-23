/**
 * Writes what one run read or worked out, in one step. The rules a caller can rely on:
 *
 * - Replay: the same input, method and versions give the record that is already there, and nothing new.
 * - Replacement: a newer run on the same topic takes the place of the last one, which stays readable.
 *   The caller says which version it started from, so work based on an older state cannot win.
 * - Failure: a run that broke off is an ERROR. It holds no findings and replaces nothing.
 */
import { createHash } from 'node:crypto';
import { audit } from '../audit/audit.service.js';
import type {
  CheckRunStatus, FindingOutcome, FindingSourceRole, Prisma, SourceRelationshipKind,
} from '../generated/prisma/client.js';
import prisma from '../lib/db.js';
import { AppError } from '../types/app-error.js';
import { pinVersions } from './evidence-version.js';
import { sourcePlaceSchema, type SourcePlace } from './source-locator.js';

export interface RunInfo {
  caseId: string;
  /** What the run answers, such as `read:<file id>`. */
  topic: string;
  method: string;
  methodVersion: string;
  policyVersion?: string | null;
  /** The files it read. Those behind the claims and observations it uses are added. */
  evidenceVersionIds: string[];
  startedAt: Date;
  /** The officer who did it by hand or asked for it; left out for the server's own work. */
  startedById?: string;
}

/** An interval in UTC, with the zone it was worked out from. Without a known zone there is no interval. */
interface TimeSpan { timeFrom?: Date | null; timeTo?: Date | null; timeZone?: string | null }

/** Ids are the caller's own (`randomUUID()`), so that the parts of one result can name each other. */
export interface NewObservation extends TimeSpan {
  id: string;
  evidenceVersionId: string;
  kind: string;
  rawValue: string | null;
  normalizedValue: string | null;
  unit?: string | null;
  language?: string | null;
  place: SourcePlace | null;
}
export interface NewClaim extends TimeSpan {
  id: string;
  kind: string;
  scope: Prisma.InputJsonObject;
  normalizedValue: string | null;
  unit?: string | null;
  observationIds: string[];
}
export interface NewFinding {
  id: string;
  ruleId: string;
  outcome: FindingOutcome;
  scope: Prisma.InputJsonObject;
  detail: Prisma.InputJsonObject;
  sources: Array<{ role: FindingSourceRole } & ({ claimId: string } | { observationId: string })>;
}
export interface NewRelationship {
  fromVersionId: string;
  toVersionId: string;
  kind: SourceRelationshipKind;
  detail?: Prisma.InputJsonObject;
}
export interface RunResult {
  observations?: NewObservation[];
  claims?: NewClaim[];
  findings?: NewFinding[];
  relationships?: NewRelationship[];
}

const unique = (ids: string[]) => [...new Set(ids)].sort();

function assertComplete({ claims = [], findings = [] }: RunResult): void {
  if (claims.some((claim) => claim.observationIds.length === 0)) {
    throw AppError.badRequest(400, 'A claim must rest on at least one observation.');
  }
  for (const { outcome, sources } of findings) {
    const needed = outcome === 'SUPPORTED' ? 'SUPPORTS' : outcome === 'CONTRADICTED' ? 'CONTRADICTS' : null;
    if (needed && !sources.some((source) => source.role === needed)) {
      throw AppError.badRequest(400, `A finding that says ${outcome} must name the source it rests on.`);
    }
  }
}

/** Claims and observations of earlier runs that this result uses, and the files they came from. */
async function earlierSources(tx: Prisma.TransactionClient, caseId: string, result: RunResult) {
  const { observations = [], claims = [], findings = [] } = result;
  const own = new Set([...observations, ...claims].map((item) => item.id));
  const sources = findings.flatMap((finding) => finding.sources);
  const claimIds = unique(sources.flatMap((s) => ('claimId' in s ? [s.claimId] : []))).filter((id) => !own.has(id));
  const observationIds = unique([
    ...claims.flatMap((claim) => claim.observationIds),
    ...sources.flatMap((s) => ('observationId' in s ? [s.observationId] : [])),
  ]).filter((id) => !own.has(id));

  const [foundClaims, foundObservations] = await Promise.all([
    tx.claim.findMany({
      where: { caseId, id: { in: claimIds } },
      select: { observations: { select: { observation: { select: { evidenceVersionId: true } } } } },
    }),
    tx.observation.findMany({ where: { caseId, id: { in: observationIds } }, select: { evidenceVersionId: true } }),
  ]);
  if (foundClaims.length !== claimIds.length || foundObservations.length !== observationIds.length) {
    throw AppError.badRequest(400, 'A claim or observation used here is not part of this case.');
  }
  return {
    ids: [...claimIds, ...observationIds],
    versionIds: [
      ...foundClaims.flatMap((claim) => claim.observations.map((o) => o.observation.evidenceVersionId)),
      ...foundObservations.map((o) => o.evidenceVersionId),
    ],
  };
}

function inputKeyOf(run: RunInfo, versionIds: string[], earlierIds: string[]): string {
  const { topic, method, methodVersion, policyVersion = null } = run;
  const input = [topic, method, methodVersion, policyVersion, unique(versionIds), unique(earlierIds)];
  return createHash('sha256').update(JSON.stringify(input)).digest('hex');
}

const runRow = (run: RunInfo, inputKey: string, status: CheckRunStatus) => ({
  id: crypto.randomUUID(),
  caseId: run.caseId,
  topic: run.topic,
  inputKey,
  method: run.method,
  methodVersion: run.methodVersion,
  policyVersion: run.policyVersion ?? null,
  status,
  startedById: run.startedById ?? null,
  startedAt: run.startedAt,
  finishedAt: new Date(),
});

async function writeResult(tx: Prisma.TransactionClient, caseId: string, runId: string, result: RunResult): Promise<void> {
  const { observations = [], claims = [], findings = [], relationships = [] } = result;
  await tx.observation.createMany({
    data: observations.map(({ place, ...row }) => ({
      ...row, caseId, runId, place: place ? sourcePlaceSchema.parse(place) : undefined,
    })),
  });
  await tx.claim.createMany({ data: claims.map(({ observationIds: _, ...row }) => ({ ...row, caseId, runId })) });
  await tx.claimObservation.createMany({
    data: claims.flatMap(({ id, observationIds }) =>
      unique(observationIds).map((observationId) => ({ caseId, claimId: id, observationId }))),
  });
  await tx.finding.createMany({ data: findings.map(({ sources: _, ...row }) => ({ ...row, caseId, runId })) });
  await tx.findingSource.createMany({
    data: findings.flatMap(({ id, sources }) => sources.map((source) => ({ ...source, caseId, findingId: id }))),
  });
  // A link that was proposed before keeps its first record and the decisions made about it.
  await tx.sourceRelationship.createMany({
    data: relationships.map((link) => ({ ...link, caseId, runId })),
    skipDuplicates: true,
  });
}

/** The completed run that counts for a topic now. Its version is what `recordRun` wants to be told. */
export async function currentRun(caseId: string, topic: string): Promise<{ id: string; version: number } | null> {
  const run = await prisma.checkRun.findFirst({
    where: { caseId, topic, status: 'COMPLETED' },
    orderBy: { version: 'desc' },
    select: { id: true, version: true },
  });
  return run && { id: run.id, version: run.version! };
}

async function note(run: RunInfo, runId: string, outcome: 'SUCCESS' | 'ERROR', replayed: boolean): Promise<void> {
  await audit.record({
    action: run.startedById ? 'WRITE' : 'SYSTEM_TASK',
    actorType: run.startedById ? 'USER' : 'SYSTEM',
    outcome,
    userId: run.startedById,
    caseId: run.caseId,
    resourceType: 'check_run',
    resourceId: runId,
    metadata: { method: run.method, methodVersion: run.methodVersion, replayed },
  });
}

/**
 * `expectedVersion` is the version of the topic's current run when the work began, 0 when there was
 * none. If another run has finished since, this one is refused with 409 and has to be done again.
 */
export async function recordRun(
  run: RunInfo & { expectedVersion: number },
  result: RunResult,
): Promise<{ id: string; version: number; replayed: boolean }> {
  assertComplete(result);
  const { caseId, topic, expectedVersion } = run;

  const recorded = await prisma.$transaction(async (tx) => {
    const earlier = await earlierSources(tx, caseId, result);
    const versionIds = unique([...run.evidenceVersionIds, ...earlier.versionIds]);
    const named = [
      ...(result.observations ?? []).map((o) => o.evidenceVersionId),
      ...(result.relationships ?? []).flatMap((link) => [link.fromVersionId, link.toVersionId]),
    ];
    if (named.some((id) => !versionIds.includes(id))) {
      throw AppError.badRequest(400, 'The result names a file that this run did not read.');
    }

    const inputKey = inputKeyOf(run, versionIds, earlier.ids);
    const alreadyDone = async () => {
      const done = await tx.checkRun.findUnique({
        where: { caseId_inputKey_status: { caseId, inputKey, status: 'COMPLETED' } },
        select: { id: true, version: true },
      });
      return done && { id: done.id, version: done.version!, replayed: true };
    };
    const before = await alreadyDone();
    if (before) return before;

    await pinVersions(tx, caseId, versionIds);
    const row = { ...runRow(run, inputKey, 'COMPLETED'), version: expectedVersion + 1 };
    const { _max } = await tx.checkRun.aggregate({ where: { caseId, topic }, _max: { version: true } });
    // Waits for a run that is being written at this moment, and then writes nothing if that one was first.
    const written = (_max.version ?? 0) === expectedVersion
      ? (await tx.checkRun.createMany({ data: [row], skipDuplicates: true })).count
      : 0;
    if (written === 0) {
      const meanwhile = await alreadyDone();
      if (meanwhile) return meanwhile;
      throw AppError.conflict(409, 'A newer check on this has finished in the meantime. Start again from its result.');
    }
    await tx.checkRunInput.createMany({
      data: versionIds.map((evidenceVersionId) => ({ caseId, runId: row.id, evidenceVersionId })),
    });
    await writeResult(tx, caseId, row.id, result);
    return { id: row.id, version: row.version, replayed: false };
  });

  await note(run, recorded.id, 'SUCCESS', recorded.replayed);
  return recorded;
}

/** `error` says why, in words that hold no case text. The same failure is written once. */
export async function recordFailedRun(run: RunInfo, error: string): Promise<{ id: string }> {
  const { caseId } = run;
  const versionIds = unique(run.evidenceVersionIds);
  const inputKey = inputKeyOf(run, versionIds, []);
  const { id, replayed } = await prisma.$transaction(async (tx) => {
    await pinVersions(tx, caseId, versionIds);
    const row = { ...runRow(run, inputKey, 'ERROR'), error };
    const { count } = await tx.checkRun.createMany({ data: [row], skipDuplicates: true });
    if (count === 0) {
      const first = await tx.checkRun.findUniqueOrThrow({
        where: { caseId_inputKey_status: { caseId, inputKey, status: 'ERROR' } },
        select: { id: true },
      });
      return { id: first.id, replayed: true };
    }
    await tx.checkRunInput.createMany({
      data: versionIds.map((evidenceVersionId) => ({ caseId, runId: row.id, evidenceVersionId })),
    });
    return { id: row.id, replayed: false };
  });
  await note(run, id, 'ERROR', replayed);
  return { id };
}
