/**
 * An evidence version is one evidence file's exact bytes, fixed by its hash. A corrected copy is
 * uploaded like any other file, with its own scan and receipt, and is the next version of the document.
 */
import type { EvidenceVersion, Prisma } from '../generated/prisma/client.js';
import { AppError } from '../types/app-error.js';

/** The versions behind these files of the case. A file from before versions existed gets its first one. */
export async function pinVersions(
  tx: Prisma.TransactionClient,
  caseId: string,
  evidenceFileIds: string[],
): Promise<EvidenceVersion[]> {
  const ids = [...new Set(evidenceFileIds)];
  const files = await tx.evidenceFile.findMany({
    where: { caseId, id: { in: ids } },
    select: { id: true, sha256Hash: true },
    orderBy: { id: 'asc' }, // one order for everybody, so two writers never wait for each other
  });
  if (files.length !== ids.length) throw AppError.badRequest(400, 'A source file is not part of this case.');
  await tx.evidenceVersion.createMany({
    data: files.map(({ id, sha256Hash }) => ({ id, caseId, sha256: sha256Hash, documentId: id, version: 1 })),
    skipDuplicates: true,
  });
  return tx.evidenceVersion.findMany({ where: { caseId, id: { in: ids } } });
}

/** The place of a file that is being stored: version 1 of a new document, or the next one of an old one. */
export async function versionFor(
  tx: Prisma.TransactionClient,
  file: { id: string; caseId: string },
  newVersionOf?: string,
): Promise<{ documentId: string; version: number }> {
  if (!newVersionOf) return { documentId: file.id, version: 1 };
  const [previous] = await pinVersions(tx, file.caseId, [newVersionOf]);
  const { documentId } = previous!;
  // Two copies that arrive together are numbered one after the other.
  await tx.$queryRaw`SELECT 1 FROM "evidence_version" WHERE "id" = ${documentId} FOR UPDATE`;
  const { _max } = await tx.evidenceVersion.aggregate({ where: { documentId }, _max: { version: true } });
  return { documentId, version: (_max.version ?? 0) + 1 };
}
