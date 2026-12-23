/**
 * What officers hold against a result, each with the check's own answer. Both are runs of their own: the officer's
 * view is made by hand, the answer by the rule. Neither changes the result they are about.
 */
import type { FindingOutcome } from '../generated/prisma/client.js';
import prisma from '../lib/db.js';
import type { CorrectionView } from './correction.schemas.js';
import type { ContestView, Recheck } from './contest.schemas.js';
import { SECOND, secondOf } from './corrections.js';
import type { SourcePlace } from './source-locator.js';

export const CONTEST_METHOD = 'officer-contest';
export const RECHECK_METHOD = 'contest-recheck';
export const CONTEST = 'officer_view';
export const contestTopic = (findingId: string) => `contest:${findingId}`;
export const recheckTopic = (contestId: string) => `recheck:${contestId}`;

/** What a contest keeps in the scope of its claim. `key` is its basis alone. */
export interface ContestScope { findingId: string; outcome: FindingOutcome; key: string; reason: string; basis: { kind: ContestView['basis']['kind']; [field: string]: unknown }; text: string; correctionId: string | null; namesFile: boolean }

const NOT_CHECKED = 'The check of this has not finished. Send the same basis again to start it once more.';

/** Oldest first. `current` are the runs that count now. */
export async function loadContests(caseId: string, corrections: Map<string, CorrectionView>, current: Set<string>, findingId?: string): Promise<ContestView[]> {
  const made = await prisma.checkRun.findMany({
    where: { caseId, method: CONTEST_METHOD, status: 'COMPLETED', ...(findingId && { topic: contestTopic(findingId) }) },
    orderBy: [{ finishedAt: 'asc' }, { version: 'asc' }],
    select: {
      id: true, finishedAt: true, startedBy: { select: { id: true, name: true } }, secondReviews: SECOND,
      claims: { select: { id: true, scope: true, normalizedValue: true } },
      observations: { select: { evidenceVersionId: true, place: true, input: { select: { evidenceVersion: { select: { sha256: true } } } } } },
    },
  });
  if (made.length === 0) return [];
  const ids = made.map(({ claims }) => claims[0]!.id);
  const [checks, results] = await Promise.all([
    prisma.checkRun.findMany({
      where: { caseId, method: RECHECK_METHOD, topic: { in: ids.map(recheckTopic) } }, orderBy: { finishedAt: 'asc' },
      select: { topic: true, status: true, error: true, finishedAt: true, findings: { select: { outcome: true, detail: true } } },
    }),
    prisma.finding.findMany({ where: { caseId, id: { in: made.map(({ claims }) => (claims[0]!.scope as unknown as ContestScope).findingId) } }, select: { id: true, runId: true } }),
  ]);
  const runOf = new Map(results.map(({ id, runId }) => [id, runId]));

  return made.map((run): ContestView => {
    const claim = run.claims[0]!;
    const seen = run.observations[0]!;
    const { findingId: on, outcome, reason, basis, text, correctionId, namesFile } = claim.scope as unknown as ContestScope;
    const own = checks.filter(({ topic }) => topic === recheckTopic(claim.id));
    const done = own.findLast(({ status }) => status === 'COMPLETED');
    const recheck = done ? { ...(done.findings[0]!.detail as unknown as { recheck: Omit<Recheck, 'outcome'> }).recheck, outcome: done.findings[0]!.outcome } : null;
    const last = made.findLast(({ claims }) => (claims[0]!.scope as unknown as ContestScope).findingId === on);
    const standing = !current.has(runOf.get(on)!) ? 'OUTDATED' : last !== run ? 'FOLLOWED' : 'STANDS';
    const correction = corrections.get(correctionId ?? '');
    // One question gets one answer: a correction that already waits for a second officer settles this too.
    const second = correction && correction.secondOfficer !== 'NOT_NEEDED'
      ? { secondOfficer: correction.secondOfficer, answer: correction.answer }
      : secondOf(recheck !== null && recheck.answer !== 'AGREES_WITH_OFFICER', standing === 'STANDS', run.secondReviews);
    return {
      id: claim.id, findingId: on, outcome, says: claim.normalizedValue as ContestView['says'], reason,
      basis: {
        kind: basis.kind, text, correctionId, evidenceFileId: namesFile ? seen.evidenceVersionId : null,
        locator: namesFile && seen.place ? { evidenceFileId: seen.evidenceVersionId, sha256: seen.input.evidenceVersion.sha256, ...(seen.place as SourcePlace) } : null,
      },
      by: run.startedBy!, at: run.finishedAt.toISOString(), standing, recheck, checkedAt: done?.finishedAt.toISOString() ?? null,
      error: done ? null : own.at(-1)?.error ?? NOT_CHECKED,
      state: !recheck ? 'BROKE_OFF' : recheck.answer === 'AGREES_WITH_OFFICER' ? 'AGREED' : 'DIFFER', ...second,
    };
  });
}
