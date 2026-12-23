/** Which stored file is the FIR of a case. A second FIR never takes the place of the first by itself. */
import { audit } from '../audit/audit.service.js';
import { Prisma, type FirAnswerKind } from '../generated/prisma/client.js';
import prisma from '../lib/db.js';
import { AppError } from '../types/app-error.js';
import { mayOpen, SCAN_FIELDS, scanStateOf } from './scan-state.js';
import type { FirOfCase } from './fir.schemas.js';
import { withStandings } from './fir-check.js';
import { kindOf, WHAT_FIELDS, whatFileIs, type KnownFile } from './what-file-is.js';

type Tx = Prisma.TransactionClient;

/** An FIR of another matter is never the FIR of this case. */
const OF_THIS_CASE = { sourceType: 'FIR', OR: [{ firStanding: null }, { firStanding: { not: 'SAID_OTHER_MATTER' } }] } satisfies Prisma.EvidenceFileWhereInput;

/** The FIR that came first is the FIR of the case until an officer chooses another. */
export async function settleFirstFir(tx: Tx, caseId: string): Promise<void> {
  if (await tx.caseFirChoice.findFirst({ where: { caseId }, select: { id: true } })) return;
  const first = await tx.evidenceFile.findFirst({
    where: { caseId, isTripwire: false, ...OF_THIS_CASE }, orderBy: [{ uploadedAt: 'asc' }, { id: 'asc' }], select: { id: true },
  });
  if (first) await tx.caseFirChoice.createMany({ data: [{ caseId, number: 1, evidenceFileId: first.id }], skipDuplicates: true });
}

/** The newest answer is not what the file counts as: something was found after it, or it was not enough to change the record. */
export const answerDisagrees = (file: KnownFile, newest: FirAnswerKind | undefined): boolean =>
  (newest === 'NOT_FIR' && kindOf(file) !== 'EVIDENCE') || (newest === 'THIS_CASE' && kindOf(file) === 'EVIDENCE') || (newest === 'OTHER_MATTER' && file.firStanding !== 'SAID_OTHER_MATTER');

export async function firOfCase(caseId: string): Promise<FirOfCase> {
  const [all, choices, answers, { createdAt }] = await Promise.all([
    prisma.evidenceFile.findMany({
      where: { caseId },
      select: { id: true, originalFileName: true, uploadedAt: true, uploadedById: true, isTripwire: true, ...SCAN_FIELDS, ...WHAT_FIELDS },
      orderBy: [{ uploadedAt: 'asc' }, { id: 'asc' }],
    }),
    prisma.caseFirChoice.findMany({ where: { caseId }, orderBy: { number: 'desc' } }),
    prisma.firAnswer.findMany({ where: { caseId }, orderBy: { number: 'desc' } }),
    prisma.case.findUniqueOrThrow({ where: { id: caseId }, select: { createdAt: true } }),
  ]);
  // The FIR files, and those an officer has to say something about, or has said it and may have to correct.
  const stored = (await withStandings(all)).filter((file) => {
    const { kind, question } = whatFileIs(file);
    const isAsked = question || answers.some((answer) => answer.evidenceFileId === file.id);
    return kind === 'FIR' || (isAsked && !file.isTripwire) || choices.some((choice) => choice.evidenceFileId === file.id);
  });
  const ids = [...stored.map((file) => file.uploadedById), ...choices.map((choice) => choice.chosenById), ...answers.map((answer) => answer.answeredById)]
    .filter((id): id is string => !!id);
  const officers = ids.length ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : [];
  const nameOf = (id: string | null) => officers.find((officer) => officer.id === id)?.name ?? null;

  const files = stored.map((file) => {
    const { question, note } = whatFileIs(file);
    const own = answers.filter((answer) => answer.evidenceFileId === file.id);
    return {
      id: file.id, fileName: file.originalFileName, uploadedAt: file.uploadedAt.toISOString(), uploadedBy: nameOf(file.uploadedById),
      beforeCase: file.uploadedAt < createdAt, scanState: scanStateOf(file), locked: !mayOpen(file),
      question: answerDisagrees(file, own[0]?.answer) ? 'DISAGREES' as const : question, note, ofOtherMatter: file.firStanding === 'SAID_OTHER_MATTER',
      answers: own.map((answer) => ({
        number: answer.number, answer: answer.answer, atUpload: answer.atUpload, reason: answer.reason, by: nameOf(answer.answeredById), at: answer.createdAt.toISOString(),
      })),
    };
  });
  const isFir = new Set(stored.filter((file) => file.sourceType === 'FIR').map((file) => file.id));
  // Files from before choices were kept: the first FIR, as if it had been noted then.
  const currentId = choices[0]?.evidenceFileId ?? stored.find((file) => isFir.has(file.id) && !file.isTripwire && file.firStanding !== 'SAID_OTHER_MATTER')?.id;
  return {
    current: files.find((file) => file.id === currentId) ?? null,
    others: files.filter((file) => file.id !== currentId && isFir.has(file.id)),
    asked: files.filter((file) => file.id !== currentId && !isFir.has(file.id) && (file.question || file.answers.length > 0)),
    choices: choices.map((choice) => ({
      number: choice.number, evidenceFileId: choice.evidenceFileId, reason: choice.reason, by: nameOf(choice.chosenById), at: choice.createdAt.toISOString(),
    })),
  };
}

export async function chooseFir(caseId: string, evidenceFileId: string, reason: string, userId: string): Promise<FirOfCase> {
  const before = await prisma.$transaction(async (tx) => {
    const file = await tx.evidenceFile.findFirst({ where: { id: evidenceFileId, caseId }, select: { sourceType: true, firStanding: true } });
    if (!file) throw AppError.notFound(404, 'This case has no such file.');
    if (file.sourceType !== 'FIR') throw AppError.badRequest(400, 'Only a file added as an FIR can be the FIR of the case.');
    if (file.firStanding === 'SAID_OTHER_MATTER') throw AppError.badRequest(400, 'An officer said that this is the FIR of another matter. Correct that answer first.');
    await settleFirstFir(tx, caseId);
    const now = await tx.caseFirChoice.findFirst({ where: { caseId }, orderBy: { number: 'desc' } });
    if (now?.evidenceFileId === evidenceFileId) throw AppError.conflict(409, 'This file already is the FIR of the case.');
    await tx.caseFirChoice.create({ data: { caseId, number: (now?.number ?? 0) + 1, evidenceFileId, reason, chosenById: userId } });
    return now?.evidenceFileId ?? null;
  }).catch((error: unknown) => {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw AppError.conflict(409, 'Another officer chose the FIR of this case at the same moment. Look at it again.');
    }
    throw error;
  });
  await audit.record({
    action: 'WRITE', actorType: 'USER', outcome: 'SUCCESS', userId, caseId, resourceType: 'evidence', resourceId: evidenceFileId,
    purpose: 'Chosen as the FIR of the case', metadata: { before },
  });
  return firOfCase(caseId);
}
