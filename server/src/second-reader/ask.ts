/**
 * The only way to the second reader. In this order: may this case be sent at all, is the answer already stored,
 * is there room under the limits, is it in the audit log. Only then does anything leave.
 */
import { createHash } from 'node:crypto';
import { audit } from '../audit/audit.service.js';
import type { SecondReaderFeature } from '../config/claude-models.js';
import type { SecondReading } from '../generated/prisma/client.js';
import { claudeReader } from '../providers/claude.provider.js';
import { withCaseData } from '../security/case-data.js';
import { AppError } from '../types/app-error.js';
import { logger } from '../utils/logger.js';
import { answered, fail, finish, reserve, type Ended } from './calls.js';
import { PROMPT_VERSION } from './prompt.js';
import type { ReadError, Reader, ReadRequest, Region } from './reader.js';
import { assertMayAsk } from './settings.js';

export interface Prepared extends Omit<ReadRequest, 'region'> {
  /** How many names and numbers were taken out of the text. */
  hidden?: number;
  /** What our own code makes of the answer: only what it found again in the file is kept. */
  check(value: unknown): { result: object; dropped: number };
}

export interface Question {
  part: SecondReaderFeature;
  caseId: string;
  evidenceFileId: string;
  page: number;
  target: string;
  /** What our own reading holds for this place. */
  source: unknown;
  officerId: string;
  /** Hides names or cuts out the field. Run only when there is something to ask. */
  prepare(): Promise<Prepared>;
}

const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

/** The file is part of the key: an answer about one file is never given for another, in this case or elsewhere. */
export const sourceKeyOf = ({ part, evidenceFileId, page, target, source }: Pick<Question, 'part' | 'evidenceFileId' | 'page' | 'target' | 'source'>) =>
  digest([part, evidenceFileId, page, target, source]);

const FAILED: Record<ReadError, string> = {
  REFUSED: 'The second reader declined to read this place.',
  CUT_OFF: 'The answer of the second reader was cut off.',
  WRONG_FORM: 'The second reader answered in a form that cannot be used.',
  TIMEOUT: 'The second reader did not answer in time.',
  BROKEN_OFF: 'The connection to the second reader broke off.',
  BUSY: 'The second reader is not available right now.',
  NOT_ACCEPTED: 'The second reader did not accept the request. Its key or settings may be wrong.',
  NOT_SENT: 'The rules for outgoing data stopped the request. Nothing was sent.',
};
/** Said with every failure, so that nobody takes one for a finding. */
const NO_ANSWER = 'This is an error, not a result: it does not mean that nothing is there. The file\'s own reading is unchanged.';
export const failureText = (error: string): string => `${FAILED[error as ReadError] ?? FAILED.BROKEN_OFF} ${NO_ANSWER}`;

export async function ask(question: Question, given?: Reader): Promise<SecondReading> {
  const { part, caseId, evidenceFileId, page, target, officerId } = question;
  await assertMayAsk(part, caseId);
  const reader = given ?? claudeReader();
  const sourceKey = sourceKeyOf(question);
  const inputKey = digest([sourceKey, reader.provider, reader.model, PROMPT_VERSION]);
  const known = await answered(inputKey);
  if (known) return known;

  const { check, hidden = 0, ...prepared } = await question.prepare();
  // Asked again: preparing takes seconds, and the case or the approval may have changed.
  const approval = await assertMayAsk(part, caseId);
  const region = approval.region as Region;
  const request: ReadRequest = { ...prepared, region };
  const picture = 'picture' in request.document;

  const place = await reserve({
    caseId, evidenceFileId, page, part, target, sourceKey, inputKey, promptVersion: PROMPT_VERSION, approvalId: approval.id, provider: reader.provider, region,
    askedModel: reader.model, picture, hidden, startedById: officerId, costNanoUsd: reader.mostItCanCost(request),
  });
  if (place.done) return place.done;
  const { id } = place;

  try {
    await audit.record({
      action: 'WRITE', actorType: 'USER', outcome: 'SUCCESS', userId: officerId, caseId, resourceType: 'second_reading', resourceId: id,
      metadata: { sentTo: reader.provider, model: reader.model, region, part, evidenceFileId, page, target, picture, hidden, approvalId: approval.id },
    });
  } catch (error) {
    await fail(id, { usage: null, costNanoUsd: 0n }, 'NOT_SENT');
    throw error;
  }

  const started = Date.now();
  const answer = await withCaseData(caseId, () => reader.read(request)).catch(() => ({ ok: false as const, error: 'BROKEN_OFF' as const, model: undefined, usage: null }));
  const ended: Ended = {
    answeredBy: answer.model, usage: answer.usage,
    ...(answer.usage && { costNanoUsd: reader.costOf(answer.usage, answer.model ?? reader.model, region) }),
  };
  // Ids and numbers only.
  logger.info({ id, part, model: answer.model, ms: Date.now() - started, outcome: answer.ok ? 'DONE' : answer.error }, 'Second reader answered');
  if (!answer.ok) {
    await fail(id, ended, answer.error);
    throw AppError.serviceUnavailable(503, failureText(answer.error));
  }
  try {
    const { result, dropped } = check(answer.value);
    return await finish(id, ended, result, dropped);
  } catch {
    await fail(id, ended, 'WRONG_FORM');
    throw AppError.serviceUnavailable(503, failureText('WRONG_FORM'));
  }
}
