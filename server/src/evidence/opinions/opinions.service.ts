/**
 * Opinions of forensic experts on a file. They are read beside the results and change none of them: no result, count or
 * export looks here. What was written stays; an expert who sees it differently later writes a further opinion.
 */
import prisma from '../../lib/db.js';
import { maskForCase } from '../../sensitive/protected-text.js';
import { AppError } from '../../types/app-error.js';
import type { OpinionView } from './opinion.schemas.js';

/** The route has checked the case of the file. */
export async function opinionsOn(evidenceFileId: string): Promise<{ caseId: string; opinions: OpinionView[] }> {
  const file = await prisma.evidenceFile.findUnique({
    where: { id: evidenceFileId }, select: { caseId: true, expertOpinions: { orderBy: { createdAt: 'desc' } } },
  });
  if (!file) throw AppError.notFound(404, 'Evidence not found');
  const people = await prisma.user.findMany({ where: { id: { in: [...new Set(file.expertOpinions.map((one) => one.authorId))] } }, select: { id: true, name: true } });
  const opinions = file.expertOpinions.map((one) => ({
    id: one.id, opinion: one.opinion, author: people.find(({ id }) => id === one.authorId)?.name ?? 'Unknown', writtenAt: one.createdAt.toISOString(),
  }));
  return { caseId: file.caseId, opinions: await maskForCase(file.caseId, opinions) };
}

export async function writeOpinion(evidenceFileId: string, authorId: string, opinion: string): Promise<{ id: string; caseId: string }> {
  const file = await prisma.evidenceFile.findUnique({ where: { id: evidenceFileId }, select: { caseId: true } });
  if (!file) throw AppError.notFound(404, 'Evidence not found');
  return prisma.expertOpinion.create({ data: { evidenceFileId, caseId: file.caseId, authorId, opinion }, select: { id: true, caseId: true } });
}
