/** The time before upload, for the officers of a case: what is known, and what an officer adds. Rows are only added. */
import { audit } from '../../audit/audit.service.js';
import { env } from '../../env.js';
import type { Prisma } from '../../generated/prisma/client.js';
import prisma from '../../lib/db.js';
import { maskForCase } from '../../sensitive/protected-text.js';
import { AppError } from '../../types/app-error.js';
import { readingOf } from './stored-times.js';
import { assess } from './time-gap.js';
import type { CollectionBody, TimesView } from './times.schemas.js';

const newestFirst = { createdAt: 'desc' } as const;

/** By file id. Every file has to belong to this case. */
export async function timesOfFiles(caseId: string, ids: string[]): Promise<Map<string, TimesView>> {
  const ofFiles = { where: { caseId, evidenceFileId: { in: ids } }, orderBy: newestFirst };
  const [files, offence, readings, recordings, collections, explanations] = await Promise.all([
    prisma.evidenceFile.findMany({ where: { caseId, id: { in: ids } }, select: { id: true, uploadedAt: true, detectedMimeType: true } }),
    prisma.case.findUniqueOrThrow({ where: { id: caseId }, select: { occurredAt: true } }),
    prisma.fileTimeReading.findMany(ofFiles),
    prisma.mediaReading.findMany({ ...ofFiles, select: { evidenceFileId: true, report: true, createdAt: true } }),
    prisma.collectionStatement.findMany(ofFiles),
    prisma.timeExplanation.findMany(ofFiles),
  ]);
  const officers = [...new Set([...collections.map((row) => row.statedById), ...explanations.map((row) => row.explainedById)])];
  const people = officers.length ? await prisma.user.findMany({ where: { id: { in: officers } }, select: { id: true, name: true } }) : [];
  const nameOf = (id: string) => people.find((person) => person.id === id)?.name ?? null;
  const of = <Row extends { evidenceFileId: string }>(rows: Row[], id: string) => rows.filter((row) => row.evidenceFileId === id);

  return new Map(files.map((file) => {
    const reading = readingOf(file.detectedMimeType, of(readings, file.id)[0], of(recordings, file.id)[0]);
    const stated = of(collections, file.id);
    const explained = of(explanations, file.id);
    const by = (id: string) => nameOf(id) ?? 'An officer';
    const view = assess({
      uploadedAt: file.uploadedAt, offenceAt: offence.occurredAt, reading,
      collections: stated.map((row) => ({ ...row, by: by(row.statedById) })),
      explanations: explained.map((row) => ({ ...row, by: by(row.explainedById) })),
    }, { gapHours: env.EVIDENCE_GAP_HOURS, beforeOffenceDays: env.EVIDENCE_BEFORE_OFFENCE_DAYS });
    return [file.id, {
      uploadedAt: file.uploadedAt.toISOString(),
      file: { ...reading, readAt: reading.readAt?.toISOString() ?? null },
      collections: stated.map((row) => ({
        id: row.id, collectedAt: row.collectedAt?.toISOString() ?? null, enteredAs: row.enteredAs, collectedBy: row.collectedBy, source: row.source,
        by: { id: row.statedById, name: nameOf(row.statedById) }, at: row.createdAt.toISOString(),
      })),
      explanations: explained.map((row) => ({
        id: row.id, codes: row.codes, explanation: row.explanation, by: { id: row.explainedById, name: nameOf(row.explainedById) }, at: row.createdAt.toISOString(),
      })),
      ...view,
    }] as const;
  }));
}

export async function timesOf(evidenceFileId: string): Promise<TimesView & { caseId: string }> {
  const file = await prisma.evidenceFile.findUnique({ where: { id: evidenceFileId }, select: { caseId: true } });
  if (!file) throw AppError.notFound(404, 'Evidence not found');
  return { ...(await timesOfFiles(file.caseId, [evidenceFileId])).get(evidenceFileId)!, caseId: file.caseId };
}

/** The statement given with an upload is stored with the file, so that neither is on record without the other. */
export const statementRow = (file: { id: string; caseId: string }, userId: string, given: CollectionBody): Prisma.CollectionStatementUncheckedCreateInput => ({
  evidenceFileId: file.id, caseId: file.caseId, statedById: userId,
  collectedAt: given.collectedAt ? new Date(given.collectedAt) : null, enteredAs: given.collectedAt ?? null,
  collectedBy: given.collectedBy ?? null, source: given.source ?? null,
});

async function noted(userId: string, caseId: string, evidenceFileId: string, purpose: string, metadata: object): Promise<void> {
  await audit.record({
    action: 'WRITE', actorType: 'USER', outcome: 'SUCCESS', userId, caseId, resourceType: 'evidence', resourceId: evidenceFileId, purpose, metadata: { ...metadata },
  });
}

export async function stateCollection(evidenceFileId: string, userId: string, given: CollectionBody): Promise<TimesView> {
  const { caseId } = await timesOf(evidenceFileId);
  const { id } = await prisma.collectionStatement.create({ data: statementRow({ id: evidenceFileId, caseId }, userId, given) });
  await noted(userId, caseId, evidenceFileId, 'Stated how the file was collected', { statementId: id });
  return answered(await timesOf(evidenceFileId));
}

/** Explains everything that is open now. What becomes open later has to be explained again. */
export async function explainTimes(evidenceFileId: string, userId: string, explanation: string): Promise<TimesView> {
  const { caseId, mark } = await timesOf(evidenceFileId);
  if (mark.open.length === 0) throw AppError.conflict(409, 'Nothing about the time before upload is waiting for an explanation.');
  const codes = mark.open.map(({ code }) => code);
  const { id } = await prisma.timeExplanation.create({ data: { evidenceFileId, caseId, codes, explanation, explainedById: userId } });
  await noted(userId, caseId, evidenceFileId, 'Explained the time before upload', { explanationId: id, codes });
  return answered(await timesOf(evidenceFileId));
}

/** For the screen: an officer may have written the name of a protected person. */
export const answered = ({ caseId, ...view }: TimesView & { caseId: string }): Promise<TimesView> => maskForCase(caseId, view);
