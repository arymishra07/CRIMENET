/** The files of a case for its screen: the evidence, and apart from it what is an FIR or looks like one. */
import { z } from 'zod';
import prisma from '../lib/db.js';
import { withStandings } from './fir-check.js';
import { mayOpen, scanStateOf } from './scan-state.js';
import { EVIDENCE_FILES, FIR_FILES, whatFileIs } from './what-file-is.js';

/** How many of the newest files to list. */
export const caseFilesQuery = z.object({ limit: z.coerce.number().int().min(1).max(500).optional() });

export async function listCaseFiles(caseId: string, limit = 50) {
  // Where a file is kept is the server's business.
  const newest = { orderBy: { uploadedAt: 'desc' }, take: limit, omit: { storageKey: true } } as const;
  // The FIR is never pushed out of its place by newer files.
  const [files, firs, total] = await Promise.all([
    prisma.evidenceFile.findMany({ where: { caseId }, ...newest }), prisma.evidenceFile.findMany({ where: { caseId, ...FIR_FILES }, ...newest }),
    prisma.evidenceFile.count({ where: { caseId, ...EVIDENCE_FILES } }),
  ]);
  const all = [...files, ...firs.filter((fir) => !files.some((file) => file.id === fir.id))];
  const rows = (await withStandings(all)).map((file) => ({ ...file, what: whatFileIs(file), scanState: scanStateOf(file), locked: !mayOpen(file) }));
  // `total`: the evidence files of the case, listed here or not.
  return { items: rows.filter(({ what }) => what.kind === 'EVIDENCE'), firs: rows.filter(({ what }) => what.kind !== 'EVIDENCE'), total };
}
