/**
 * Who sent a reply is a fact that somebody records, with how it was checked. It is never taken from the
 * name of a file or from what the paper says about itself. There is no real outside check here: an
 * officer records what they did. Tests and local demos use a stand-in, which is stored under its own name
 * and has no route.
 */
import { env } from '../env.js';
import prisma from '../lib/db.js';
import { AppError } from '../types/app-error.js';
import { recordOn, runNow } from './finance-run.js';
import type { AuthorityState } from './invoice-total.rule.js';
import { openFile } from './paper.service.js';

export const AUTHORITY_METHODS = { OFFICER: 'officer-statement', TEST_DOUBLE: 'test-double-not-a-real-check' } as const;

export interface RecordedAuthority { claimId: string; state: AuthorityState; method: string; recordedBy: string; recordedAt: string }

const topicOf = (evidenceFileId: string) => `authority:${evidenceFileId}`;

export async function authorityOf(caseId: string, evidenceFileId: string): Promise<RecordedAuthority | null> {
  const run = await runNow(caseId, topicOf(evidenceFileId));
  if (!run) return null;
  const claim = await prisma.claim.findFirstOrThrow({
    where: { caseId, runId: run.id }, select: { id: true, normalizedValue: true, scope: true, run: { select: { method: true, finishedAt: true } } },
  });
  return {
    claimId: claim.id, state: claim.normalizedValue as AuthorityState, method: claim.run.method,
    recordedBy: (claim.scope as { recordedBy: string }).recordedBy, recordedAt: claim.run.finishedAt.toISOString(),
  };
}

export async function recordAuthority(input: {
  caseId: string;
  evidenceFileId: string;
  state: AuthorityState;
  /** What was done to check it, in the officer's words. */
  how: string;
  officerId: string;
  method?: keyof typeof AUTHORITY_METHODS;
}): Promise<RecordedAuthority> {
  const { caseId, evidenceFileId, state, how, officerId, method = 'OFFICER' } = input;
  if (method === 'TEST_DOUBLE' && env.NODE_ENV === 'production') throw AppError.badRequest(400, 'The stand-in for an outside check is not available here.');
  const startedAt = new Date();
  const now = await runNow(caseId, topicOf(evidenceFileId));
  await openFile(caseId, evidenceFileId);
  const { name } = await prisma.user.findUniqueOrThrow({ where: { id: officerId }, select: { name: true } });

  const observationId = crypto.randomUUID();
  await recordOn(now, {
    caseId, topic: topicOf(evidenceFileId), method: AUTHORITY_METHODS[method], ruleVersion: '1', basis: [method, state, how, officerId],
    evidenceVersionIds: [evidenceFileId], startedAt, startedById: officerId,
  }, {
    observations: [{ id: observationId, evidenceVersionId: evidenceFileId, kind: 'source_authority', rawValue: how, normalizedValue: state, place: null }],
    claims: [{ id: crypto.randomUUID(), kind: 'source_authority', scope: { recordedBy: name }, normalizedValue: state, observationIds: [observationId] }],
  });
  return (await authorityOf(caseId, evidenceFileId))!;
}
