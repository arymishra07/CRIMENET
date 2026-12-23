/** What an officer says about a file that looks like an FIR, or was given as one. Kept with name and time; the newest counts. */
import { audit } from '../audit/audit.service.js';
import type { FirStanding } from '../generated/prisma/client.js';
import { requestGraphProjection } from '../graph/request-projection.js';
import prisma from '../lib/db.js';
import { AppError } from '../types/app-error.js';
import { withStandings } from './fir-check.js';
import { answerDisagrees, firOfCase, settleFirstFir } from './fir-of-case.js';
import type { FirAnswerBody, FirOfCase } from './fir.schemas.js';
import { WHAT_FIELDS, whatFileIs } from './what-file-is.js';

export async function answerFir(caseId: string, body: FirAnswerBody, userId: string): Promise<FirOfCase> {
  const { evidenceFileId, answer, reason, answersSeen } = body;
  const { typeBefore, typeAfter } = await prisma.$transaction(async (tx) => {
    // One answer or choice about a file at a time, or it could be made the FIR of the case while it stops being one.
    await tx.$queryRaw`SELECT 1 FROM "evidence_file" WHERE "id" = ${evidenceFileId} FOR UPDATE`;
    const stored = await tx.evidenceFile.findFirst({ where: { id: evidenceFileId, caseId, isTripwire: false }, select: { id: true, ...WHAT_FIELDS } });
    if (!stored) throw AppError.notFound(404, 'This case has no such file.');
    const [file] = (await withStandings([stored], tx)) as [typeof stored];
    const [last] = await tx.firAnswer.findMany({ where: { evidenceFileId }, orderBy: { number: 'desc' }, take: 1, select: { number: true, answer: true } });
    if ((last?.number ?? 0) !== answersSeen) {
      throw AppError.conflict(409, 'Another officer answered in the meantime. Read that answer first.');
    }
    if (answerDisagrees(file, last?.answer) && (reason?.length ?? 0) < 5) {
      throw AppError.badRequest(400, 'The last answer about this file and what is known of it do not agree. Give the reason for your decision.');
    }
    if (answer === 'NOT_FIR' && whatFileIs(file).mayProve && !answerDisagrees(file, last?.answer)) throw AppError.conflict(409, 'Nothing takes this file for an FIR, so there is nothing to correct.');
    if (answer !== 'THIS_CASE') {
      await settleFirstFir(tx, caseId);
      const current = await tx.caseFirChoice.findFirst({ where: { caseId }, orderBy: { number: 'desc' }, select: { evidenceFileId: true } });
      if (current?.evidenceFileId === evidenceFileId) {
        throw AppError.conflict(409, 'This file is the FIR of the case. Add the right FIR and choose it for the case first, then answer again.');
      }
    }

    const before = file.sourceType;
    const after = answer !== 'NOT_FIR' ? 'FIR' : before === 'FIR' ? body.sourceType ?? null : before;
    await tx.firAnswer.create({
      data: { caseId, evidenceFileId, number: answersSeen + 1, answer, reason: reason ?? null, formSeen: file.firStanding === 'FORM', typeBefore: before, typeAfter: after, answeredById: userId },
    });
    await tx.evidenceFile.update({ where: { id: evidenceFileId }, data: { sourceType: after, firStanding: `SAID_${answer}` satisfies FirStanding } });
    if (answer === 'THIS_CASE') await settleFirstFir(tx, caseId);
    // The graph shows the kind of a file, and links that count only while its file is evidence.
    await requestGraphProjection([caseId], tx);
    return { typeBefore: before, typeAfter: after };
  });
  await audit.record({
    action: 'WRITE', actorType: 'USER', outcome: 'SUCCESS', userId, caseId, resourceType: 'evidence', resourceId: evidenceFileId,
    purpose: 'Said whether the file is an FIR', metadata: { answer, typeBefore, typeAfter, number: answersSeen + 1 },
  });
  return firOfCase(caseId);
}
