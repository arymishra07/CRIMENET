/**
 * What an officer answered to "Is this an FIR?" while uploading a file. It is stored with the file, so that neither is
 * on record without the other. Nobody had looked at the paper yet, so it settles less than an answer with a reason:
 * the reader still looks, and it never makes an FIR into something else.
 */
import { z } from 'zod';
import { audit } from '../audit/audit.service.js';
import { FirAnswerKind, type FirStanding, type Prisma } from '../generated/prisma/client.js';
import type { EvidenceSourceType } from '../generated/prisma/enums.js';
import { requestGraphProjection } from '../graph/request-projection.js';
import { withStandings } from './fir-check.js';
import { settleFirstFir } from './fir-of-case.js';
import { kindOf, WHAT_FIELDS } from './what-file-is.js';

type Tx = Prisma.TransactionClient;

/** The answer as an upload carries it: a field ahead of the file. Undefined: nobody was asked. */
export const firAnswerField = (firAnswer: string | undefined, sourceType: EvidenceSourceType | undefined) =>
  z.enum(FirAnswerKind, { error: 'Say whether the file is an FIR: THIS_CASE, OTHER_MATTER or NOT_FIR' }).optional()
    .refine((answer) => !(answer === 'NOT_FIR' && sourceType === 'FIR'), 'The file was sent as an FIR and with the answer that it is not an FIR')
    .safeParse(firAnswer);

const KEPT = 'Your answer is on record. This case already holds the file as an FIR, or as one that looks like it, and that stays so until an officer decides with a reason.';
const NOT_YOURS = 'Your answer is on record. The case already holds this file, and an officer of the case decides what it is.';
const NEWEST = 'Another answer about this file was already on record. Both stay on record, and yours is the newest.';

interface Given {
  answer: FirAnswerKind;
  sourceType?: EvidenceSourceType;
  wasHere: boolean;
  /** By an account that may only add files. What a file of the case is stays the word of its officers. */
  fileOnly?: boolean;
}

/**
 * For the file as the upload found it, or stored it: then without its kind, which is settled here together with the
 * answer. Gives back what the file is now, and what the officer has to be told.
 */
export async function answerAtUpload(tx: Tx, { id, caseId }: { id: string; caseId: string }, { answer, sourceType: given, wasHere, fileOnly }: Given, userId: string) {
  await tx.$queryRaw`SELECT 1 FROM "evidence_file" WHERE "id" = ${id} FOR UPDATE`;
  // A file from before this was noted is looked through first, or the answer would hide what stands in it.
  const [file] = await withStandings([await tx.evidenceFile.findUniqueOrThrow({ where: { id }, select: { id: true, ...WHAT_FIELDS } })], tx);
  const { sourceType, firStanding } = file!;
  // From before choices were kept: the FIR that was here already is noted first.
  if (sourceType === 'FIR' || answer !== 'NOT_FIR') await settleFirstFir(tx, caseId);
  const last = await tx.firAnswer.findFirst({ where: { evidenceFileId: id }, orderBy: { number: 'desc' }, select: { number: true, answer: true } });
  const current = await tx.caseFirChoice.findFirst({ where: { caseId }, orderBy: { number: 'desc' }, select: { evidenceFileId: true } });

  const counts = !(fileOnly && wasHere)
    && (answer === 'THIS_CASE' || (answer === 'NOT_FIR' ? kindOf(file!) === 'EVIDENCE' : current?.evidenceFileId !== id));
  const typeAfter = answer !== 'NOT_FIR' && counts ? 'FIR' : sourceType ?? given ?? null;
  // "Yes, of this case" leaves the reader its say: a bill that was called an FIR by mistake is then asked about.
  const before = firStanding ?? null;
  const said: FirStanding | null = answer !== 'THIS_CASE' ? `SAID_${answer}` : before === 'SAID_NOT_FIR' || before === 'SAID_OTHER_MATTER' ? null : before;
  await tx.firAnswer.create({
    data: {
      caseId, evidenceFileId: id, number: (last?.number ?? 0) + 1, answer, atUpload: true, formSeen: false,
      typeBefore: sourceType ?? given ?? null, typeAfter, answeredById: userId,
    },
  });
  const now = { sourceType: typeAfter, firStanding: counts ? said : before };
  await tx.evidenceFile.update({ where: { id }, data: now });
  if (typeAfter === 'FIR') await settleFirstFir(tx, caseId);
  if (wasHere) await requestGraphProjection([caseId], tx);
  return { ...now, firNote: fileOnly && wasHere ? NOT_YOURS : !counts ? KEPT : last && last.answer !== answer ? NEWEST : null };
}

export const recordAnswerAtUpload = (userId: string, file: { id: string; caseId: string }, answer: FirAnswerKind) =>
  audit.record({
    action: 'WRITE', actorType: 'USER', outcome: 'SUCCESS', userId, caseId: file.caseId, resourceType: 'evidence', resourceId: file.id,
    purpose: 'Said at upload whether the file is an FIR', metadata: { answer, atUpload: true },
  });
