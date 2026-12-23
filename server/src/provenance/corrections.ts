/**
 * The corrections officers made in a case, with where each of them stands. A correction is a run made by hand on
 * its own topic, so a later one or a withdrawal follows it and nothing is changed. Whether it counts is worked out
 * here every time, never stored.
 */
import type { PageComparison, CorrectableField } from '../finance/correct-value.js';
import type { Prisma, ReviewDecision, FindingOutcome } from '../generated/prisma/client.js';
import prisma from '../lib/db.js';
import type { CorrectionState, CorrectionView, SecondState } from './correction.schemas.js';
import type { SourcePlace } from './source-locator.js';

export const CORRECTION_METHOD = 'officer-correction';
export const CORRECTION = 'officer_correction';
export const WITHDRAWAL = 'correction_withdrawn';
/** The topic of a check that rests on corrections is that of the check as read, with this behind it. */
const WITH_CORRECTION = ':corrected';
export const correctedTopic = (topic: string) => `${topic}${WITH_CORRECTION}`;
export const isCorrected = (topic: string) => topic.endsWith(WITH_CORRECTION);
export const correctionTopic = (evidenceFileId: string, field: CorrectableField) => `correction:${evidenceFileId}:${field}`;

/** What a correction keeps in the scope of its claim. */
export interface CorrectionScope { field: CorrectableField; read: string | null; readRunId: string; readTopic: string; why: string; comparison: PageComparison }

const officer = { select: { id: true, name: true } };
export const SECOND = { select: { answer: true, reason: true, createdAt: true, officer } } satisfies Prisma.ReviewEvent$secondReviewsArgs;
type SecondRow = Prisma.SecondReviewGetPayload<typeof SECOND>;

export function secondOf(needed: boolean, open: boolean, rows: SecondRow[] = []): { secondOfficer: SecondState; answer: CorrectionView['answer'] } {
  const [row] = rows;
  if (row) return { secondOfficer: row.answer, answer: { answer: row.answer, reason: row.reason, by: row.officer, at: row.createdAt.toISOString() } };
  return { secondOfficer: !needed ? 'NOT_NEEDED' : open ? 'WAITING' : 'NOT_ANSWERED', answer: null };
}

/** Every correction ever made in the case, by the id of its claim, oldest first. */
export async function loadCorrections(caseId: string): Promise<Map<string, CorrectionView>> {
  const runs = await prisma.checkRun.findMany({
    where: { caseId, method: CORRECTION_METHOD, status: 'COMPLETED' },
    orderBy: [{ finishedAt: 'asc' }, { version: 'asc' }],
    select: {
      topic: true, version: true, finishedAt: true, startedBy: officer,
      claims: { select: { id: true, kind: true, scope: true, normalizedValue: true } },
      observations: { select: { evidenceVersionId: true, rawValue: true, place: true } },
      secondReviews: SECOND,
    },
  });
  if (runs.length === 0) return new Map();

  const made = runs.map((run) => ({ ...run, claim: run.claims[0]!, seen: run.observations[0]! }));
  const last = new Map<string, (typeof made)[number]>();
  for (const run of made) if (run.version! > (last.get(run.topic)?.version ?? 0)) last.set(run.topic, run);
  const scopeOf = (run: (typeof made)[number]) => run.claim.scope as unknown as CorrectionScope;
  const [readings, versions] = await Promise.all([
    prisma.checkRun.findMany({
      where: { caseId, status: 'COMPLETED', topic: { in: [...new Set(made.flatMap((run) => (run.claim.kind === CORRECTION ? [scopeOf(run).readTopic] : [])))] } },
      orderBy: [{ topic: 'asc' }, { version: 'desc' }], distinct: ['topic'], select: { id: true },
    }),
    prisma.evidenceVersion.findMany({ where: { caseId, id: { in: made.map(({ seen }) => seen.evidenceVersionId) } }, select: { id: true, sha256: true } }),
  ]);
  const current = new Set(readings.map(({ id }) => id));
  const sha256 = new Map(versions.map((version) => [version.id, version.sha256]));

  return new Map(made.filter(({ claim }) => claim.kind === CORRECTION).map((run) => {
    const { field, read, readRunId, why, comparison } = scopeOf(run);
    const newest = last.get(run.topic)!;
    const after = made.find(({ topic, version }) => topic === run.topic && version === run.version! + 1);
    const withdrawn = after?.claim.kind === WITHDRAWAL ? { reason: after.seen.rawValue!, at: after.finishedAt.toISOString() } : null;
    const standing = withdrawn ? 'WITHDRAWN' : newest !== run ? 'REPLACED' : current.has(readRunId) ? 'STANDS' : 'OUTDATED';
    const second = secondOf(comparison.state !== 'MATCHES', standing === 'STANDS', run.secondReviews);
    const view: CorrectionView = {
      id: run.claim.id, evidenceFileId: run.seen.evidenceVersionId, field, read, corrected: run.claim.normalizedValue!, typed: run.seen.rawValue!,
      locator: { evidenceFileId: run.seen.evidenceVersionId, sha256: sha256.get(run.seen.evidenceVersionId)!, ...(run.seen.place as SourcePlace) },
      why, by: run.startedBy!, at: run.finishedAt.toISOString(), comparison, standing, withdrawn, ...second,
      counts: standing === 'STANDS' && (second.secondOfficer === 'NOT_NEEDED' || second.secondOfficer === 'CONFIRMED'),
    };
    return [view.id, view];
  }));
}

/** Of a result by the corrections it rests on: one that does not count is enough. */
export function stateOf(corrections: CorrectionView[]): CorrectionState | null {
  if (corrections.length === 0) return null;
  if (corrections.some(({ standing }) => standing !== 'STANDS')) return 'NO_LONGER';
  if (corrections.some(({ secondOfficer }) => secondOfficer === 'REFUSED')) return 'REFUSED';
  return corrections.every(({ counts }) => counts) ? 'COUNTS' : 'WAITING';
}

/**
 * When a decision goes against the result, and so needs a second officer:
 * - the rule gave an answer (SUPPORTED or CONTRADICTED) that counts, and the officer dismisses it;
 * - the officer accepts a result that rests on a correction no second officer has confirmed yet.
 * Everything else is an ordinary decision: accepting what the rule found, dismissing where it decided nothing, and
 * asking for more work.
 */
export function goesAgainst(decision: ReviewDecision, outcome: FindingOutcome, correction: CorrectionState | null): boolean {
  if (decision === 'DISMISSED') return (outcome === 'SUPPORTED' || outcome === 'CONTRADICTED') && (correction === null || correction === 'COUNTS');
  return decision === 'ACCEPTED' && correction === 'WAITING';
}
