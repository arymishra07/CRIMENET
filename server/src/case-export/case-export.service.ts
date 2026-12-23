/** An export of a ROUTINE case: asked for and built at once. Other cases go through `export-approval.service.ts`. */
import type { Prisma } from '../generated/prisma/client.js';
import prisma from '../lib/db.js';
import { AppError } from '../types/app-error.js';
import { buildPackage, isRoutine } from './package-build.js';

export async function createCaseExport(caseId: string, userId: string, filters?: { evidenceIds?: string[] }) {
  if (!(await isRoutine(caseId))) throw AppError.conflict(409, 'An export of this case needs the approval of a second officer first.');
  const record = await prisma.caseExport.create({
    data: { caseId, exportedById: userId, filters: filters as Prisma.InputJsonValue | undefined, status: 'PENDING' },
  });
  return buildPackage(record, userId);
}
