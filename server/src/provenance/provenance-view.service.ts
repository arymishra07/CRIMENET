/** Claims and findings with everything needed to open and judge their sources. */
import type { Prisma } from '../generated/prisma/client.js';
import { withStandings } from '../evidence/fir-check.js';
import { WHAT_FIELDS, whatFileIs } from '../evidence/what-file-is.js';
import { conflictsOf, nextStepOf } from '../finance/finding-help.js';
import { requirementsOf } from '../finance/requirements.js';
import prisma from '../lib/db.js';
import { maskForCase } from '../sensitive/protected-text.js';
import { AppError } from '../types/app-error.js';
import type { ContestView } from './contest.schemas.js';
import { loadContests, RECHECK_METHOD } from './contests.js';
import { CORRECTION, isCorrected, loadCorrections, SECOND, secondOf, stateOf } from './corrections.js';
import type { CorrectionView } from './correction.schemas.js';
import type {
  ClaimPage, ClaimView, FindingPage, FindingView, ListClaimsQuery, ListFindingsQuery, ObservationView, DecisionView,
} from './provenance.schemas.js';
import { firPartOf } from './fir-as-source.js';
import { countSources, joinsFamily, sourceFamilies, type FamilyLink } from './source-family.js';
import type { SourcePlace } from './source-locator.js';

const RUN = {
  select: {
    id: true, topic: true, version: true, method: true, methodVersion: true, policyVersion: true,
    startedById: true, finishedAt: true,
  },
} satisfies Prisma.CheckRunDefaultArgs;
const OBSERVATION = { omit: { caseId: true, runId: true }, include: { run: RUN } } satisfies Prisma.ObservationDefaultArgs;
const REVIEWS = {
  orderBy: { sequence: 'asc' },
  select: { sequence: true, decision: true, reason: true, createdAt: true, reviewer: { select: { id: true, name: true } } },
} satisfies Prisma.ReviewEventFindManyArgs;
const DECISIONS = { ...REVIEWS, select: { ...REVIEWS.select, id: true, needsSecond: true, clashesSeen: true, secondReviews: SECOND } } satisfies Prisma.ReviewEventFindManyArgs;
const CLAIM = {
  omit: { runId: true },
  include: { run: RUN, observations: { include: { observation: OBSERVATION } } },
} satisfies Prisma.ClaimDefaultArgs;
const CLAIM_WITH_REVIEWS = { ...CLAIM, include: { ...CLAIM.include, reviews: REVIEWS } } satisfies Prisma.ClaimDefaultArgs;
const FINDING = {
  omit: { runId: true },
  include: {
    run: RUN,
    sources: { include: { claim: CLAIM, observation: OBSERVATION }, orderBy: [{ role: 'asc' }, { id: 'asc' }] },
    reviews: DECISIONS,
  },
} satisfies Prisma.FindingDefaultArgs;

type RunRow = Prisma.CheckRunGetPayload<typeof RUN>;
type ObservationRow = Prisma.ObservationGetPayload<typeof OBSERVATION>;
type ClaimRow = Prisma.ClaimGetPayload<typeof CLAIM>;
type ClaimWithReviews = Prisma.ClaimGetPayload<typeof CLAIM_WITH_REVIEWS>;
type FindingRow = Prisma.FindingGetPayload<typeof FINDING>;

interface CaseContext {
  currentRunIds: Set<string>;
  versions: Map<string, { sha256: string; version: number; family: string }>;
  families: Map<string, string>;
  undecidedCopies: FamilyLink[];
  corrections: Map<string, CorrectionView>;
  contests: ContestView[];
  /** Files that are an FIR or look like one. */
  firs: Set<string>;
  /** Files that wait for an officer to say whether they are an FIR. */
  unsettled: Set<string>;
}

export async function currentRunIds(caseId: string): Promise<string[]> {
  const runs = await prisma.checkRun.findMany({
    where: { caseId, status: 'COMPLETED' },
    orderBy: [{ topic: 'asc' }, { version: 'desc' }],
    distinct: ['topic'],
    select: { id: true },
  });
  return runs.map((run) => run.id);
}

async function loadContext(caseId: string, current: string[], forFindings = false): Promise<CaseContext> {
  const corrections = forFindings ? await loadCorrections(caseId) : new Map<string, CorrectionView>();
  const contests = forFindings ? await loadContests(caseId, corrections, new Set(current)) : [];
  const [versions, links, files] = await Promise.all([
    prisma.evidenceVersion.findMany({ where: { caseId } }),
    prisma.sourceRelationship.findMany({
      where: { caseId },
      select: {
        fromVersionId: true, toVersionId: true, kind: true,
        reviews: { orderBy: { sequence: 'desc' }, take: 1, select: { decision: true } },
      },
    }),
    prisma.evidenceFile.findMany({ where: { caseId }, select: { id: true, ...WHAT_FIELDS } }).then((all) => withStandings(all)),
  ]);
  const known = files.map((file) => ({ id: file.id, ...whatFileIs(file) }));
  const idsOf = (some: typeof known) => new Set(some.map(({ id }) => id));
  const copies = links.filter((link) => joinsFamily(link.kind));
  const decided = (...decisions: (string | undefined)[]) => copies.filter((link) => decisions.includes(link.reviews[0]?.decision));
  const families = sourceFamilies(versions, decided('ACCEPTED'));
  return {
    currentRunIds: new Set(current),
    families,
    corrections,
    contests,
    undecidedCopies: decided(undefined, 'NEEDS_MORE'),
    firs: idsOf(known.filter(({ kind }) => kind !== 'EVIDENCE')),
    unsettled: idsOf(known.filter(({ kind, question }) => kind === 'EVIDENCE' && question)),
    versions: new Map(versions.map((v) => [v.id, { sha256: v.sha256, version: v.version, family: families.get(v.id)! }])),
  };
}

const iso = (date: Date | null) => date?.toISOString() ?? null;
const span = (row: { timeFrom: Date | null; timeTo: Date | null; timeZone: string | null }) => ({
  timeFrom: iso(row.timeFrom), timeTo: iso(row.timeTo), timeZone: row.timeZone,
});

const viewRun = (run: RunRow, context: CaseContext) => ({
  ...run, finishedAt: run.finishedAt.toISOString(), replaced: !context.currentRunIds.has(run.id),
});

function viewObservation(row: ObservationRow, context: CaseContext): ObservationView {
  const { evidenceVersionId, place, run, ...rest } = row;
  const version = context.versions.get(evidenceVersionId)!;
  return {
    ...rest,
    ...span(row),
    evidenceFileId: evidenceVersionId,
    documentVersion: version.version,
    sourceFamily: version.family,
    locator: place ? { evidenceFileId: evidenceVersionId, sha256: version.sha256, ...(place as SourcePlace) } : null,
    run: viewRun(run, context),
  };
}

function viewClaim({ caseId: _, ...row }: ClaimRow, context: CaseContext): Omit<ClaimView, 'caseId' | 'reviews'> {
  return {
    ...row,
    ...span(row),
    scope: row.scope as Prisma.JsonObject,
    run: viewRun(row.run, context),
    observations: row.observations.map((link) => viewObservation(link.observation, context)),
  };
}

const viewReviews = (reviews: ClaimWithReviews['reviews']) =>
  reviews.map((review) => ({ ...review, createdAt: review.createdAt.toISOString() }));

/** Only the newest decision can still wait: one that was followed by another has had its turn. */
const viewDecisions = (reviews: FindingRow['reviews'], open: boolean): DecisionView[] =>
  reviews.map(({ needsSecond, secondReviews, createdAt, clashesSeen, ...review }, index) => ({
    ...review, createdAt: createdAt.toISOString(), ...(clashesSeen && { clashesSeen: clashesSeen as DecisionView['clashesSeen'] }), ...secondOf(needsSecond, open && index === reviews.length - 1, secondReviews),
  }));

const viewClaimWithReviews = ({ reviews, ...row }: ClaimWithReviews, context: CaseContext): ClaimView => ({
  ...viewClaim(row, context), caseId: row.caseId, reviews: viewReviews(reviews),
});

function viewFinding(row: FindingRow, context: CaseContext): FindingView {
  const sources = row.sources.map(({ role, claim, observation }) => ({
    role,
    claim: claim ? viewClaim(claim, context) : undefined,
    observation: observation ? viewObservation(observation, context) : undefined,
  }));
  const under = (s: (typeof sources)[number]) => [...(s.claim?.observations ?? []), ...(s.observation ? [s.observation] : [])];
  const observations = sources.flatMap(under);
  const noProof = new Set([...context.firs, ...context.unsettled]);
  const runs = [...sources.flatMap((s) => (s.claim ? [s.claim.run] : [])), ...observations.map((o) => o.run)];
  const corrections = row.sources.flatMap(({ claim }) => (claim?.kind === CORRECTION ? context.corrections.get(claim.id) ?? [] : []));
  const correctionState = stateOf(corrections);
  const run = viewRun(row.run, context);
  const fir = firPartOf(sources.map((s) => ({ role: s.role, evidenceFileIds: under(s).map((o) => o.evidenceFileId) })), context.firs, context.unsettled);
  const reviews = viewDecisions(row.reviews, !run.replaced && correctionState !== 'NO_LONGER' && correctionState !== 'REFUSED');
  const inForce = reviews.findLast(({ secondOfficer }) => secondOfficer === 'NOT_NEEDED' || secondOfficer === 'CONFIRMED');
  const view = {
    ...row,
    scope: row.scope as Prisma.JsonObject,
    detail: row.detail as Prisma.JsonObject,
    run,
    basis: isCorrected(row.run.topic) ? 'WITH_CORRECTION' as const : 'AS_READ' as const,
    corrections,
    correctionState,
    sources,
    sourcesReplaced: runs.some((run) => run.replaced),
    sourceFamilyCount: new Set(observations.filter((o) => !noProof.has(o.evidenceFileId)).map((o) => o.sourceFamily)).size,
    sourceCount: countSources(observations.map((o) => o.evidenceFileId), context.families, context.undecidedCopies, noProof),
    firPart: fir && { counts: fir.counts, note: fir.note },
    reviews,
    decisionInForce: correctionState === null || correctionState === 'COUNTS' ? inForce?.sequence ?? null : null,
    contests: context.contests.filter(({ findingId }) => findingId === row.id),
    requirements: requirementsOf(row.ruleId),
  };
  return { ...view, conflicts: conflictsOf(view), nextStep: fir?.nextStep ?? nextStepOf(view) };
}

const slice = ({ page, pageSize }: { page: number; pageSize: number }) => ({ skip: (page - 1) * pageSize, take: pageSize });

export async function listClaims(caseId: string, query: ListClaimsQuery): Promise<ClaimPage> {
  const current = await currentRunIds(caseId);
  const where: Prisma.ClaimWhereInput = {
    caseId, kind: query.kind, ...(query.includeReplaced ? {} : { runId: { in: current } }),
  };
  const [total, rows, context] = await Promise.all([
    prisma.claim.count({ where }),
    prisma.claim.findMany({ where, ...CLAIM_WITH_REVIEWS, orderBy: [{ kind: 'asc' }, { id: 'asc' }], ...slice(query) }),
    loadContext(caseId, current),
  ]);
  const claims = rows.map((row) => viewClaimWithReviews(row, context));
  return maskForCase(caseId, { total, page: query.page, pageSize: query.pageSize, claims });
}

/** Checks that broke off and have no finished run on the same topic after them. */
async function failedChecks(caseId: string, method?: string): Promise<FindingPage['failedChecks']> {
  const [failed, done] = await Promise.all([
    prisma.checkRun.findMany({
      where: { caseId, method, status: 'ERROR' },
      orderBy: { finishedAt: 'desc' },
      select: { id: true, topic: true, method: true, methodVersion: true, error: true, finishedAt: true, inputs: { select: { evidenceVersionId: true } } },
    }),
    prisma.checkRun.groupBy({ by: ['topic'], where: { caseId, status: 'COMPLETED' }, _max: { finishedAt: true } }),
  ]);
  const doneAt = new Map(done.map((run) => [run.topic, run._max.finishedAt!]));
  return failed
    .filter((run) => !(doneAt.get(run.topic)! >= run.finishedAt))
    .map(({ inputs, ...run }) => ({
      ...run, error: run.error!, finishedAt: run.finishedAt.toISOString(), evidenceFileIds: inputs.map(({ evidenceVersionId }) => evidenceVersionId),
    }));
}

export async function listFindings(caseId: string, query: ListFindingsQuery): Promise<FindingPage> {
  const current = await currentRunIds(caseId);
  const where: Prisma.FindingWhereInput = {
    // The answer to an officer who contests a result stands with that result, not beside it.
    caseId, outcome: query.outcome, run: { method: query.method ?? { not: RECHECK_METHOD } }, ...(query.includeReplaced ? {} : { runId: { in: current } }),
  };
  const [total, rows, failed] = await Promise.all([
    prisma.finding.count({ where }),
    prisma.finding.findMany({ where, ...FINDING, orderBy: [{ run: { finishedAt: 'desc' } }, { id: 'asc' }], ...slice(query) }),
    failedChecks(caseId, query.method),
  ]);
  const context = await loadContext(caseId, current, true);
  const findings = rows.map((row) => viewFinding(row, context));
  return maskForCase(caseId, { total, page: query.page, pageSize: query.pageSize, findings, failedChecks: failed });
}

/** What counts now and rests on one of these files, and the checks on them that broke off. For work inside the server: nothing is masked. */
export async function findingsOnFiles(caseId: string, fileIds: string[]): Promise<Pick<FindingPage, 'findings' | 'failedChecks'>> {
  const current = await currentRunIds(caseId);
  const [rows, failed] = await Promise.all([
    prisma.finding.findMany({
      where: { caseId, runId: { in: current }, run: { method: { not: RECHECK_METHOD }, inputs: { some: { evidenceVersionId: { in: fileIds } } } } }, ...FINDING, orderBy: [{ run: { finishedAt: 'desc' } }, { id: 'asc' }],
    }),
    failedChecks(caseId),
  ]);
  const context = await loadContext(caseId, current, true);
  return {
    findings: rows.map((row) => viewFinding(row, context)),
    failedChecks: failed.filter(({ method, evidenceFileIds }) => method !== RECHECK_METHOD && evidenceFileIds.some((id) => fileIds.includes(id))),
  };
}

/** All that one check found, in the order of its fields. */
export async function findingsOfRun(caseId: string, runId: string): Promise<FindingView[]> {
  const rows = await prisma.finding.findMany({ where: { caseId, runId }, ...FINDING, orderBy: { id: 'asc' } });
  const context = await loadContext(caseId, await currentRunIds(caseId), true);
  return maskForCase(caseId, rows.map((row) => viewFinding(row, context)));
}

export async function getClaim(id: string): Promise<ClaimView> {
  const row = await prisma.claim.findUnique({ where: { id }, ...CLAIM_WITH_REVIEWS });
  if (!row) throw AppError.notFound(404, 'Claim not found');
  const context = await loadContext(row.caseId, await currentRunIds(row.caseId));
  return maskForCase(row.caseId, viewClaimWithReviews(row, context));
}

/** `unmasked` is for work inside the server. What leaves it is always masked. */
export async function getFinding(id: string, { unmasked = false } = {}): Promise<FindingView> {
  const row = await prisma.finding.findUnique({ where: { id }, ...FINDING });
  if (!row) throw AppError.notFound(404, 'Finding not found');
  const context = await loadContext(row.caseId, await currentRunIds(row.caseId), true);
  const view = viewFinding(row, context);
  return unmasked ? view : maskForCase(row.caseId, view);
}
