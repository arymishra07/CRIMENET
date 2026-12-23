import prisma from '../../lib/db.js';

export async function anchorOriginalStep(input: { evidenceFileId: string }) {
  const { anchorEvidenceFile } = await import('../../ledger/evidence-anchoring.service.js');

  const fileRecord = await prisma.evidenceFile.findUnique({
    where: { id: input.evidenceFileId },
    select: { sha256Hash: true }
  });

  if (!fileRecord?.sha256Hash) return null;

  // anchorEvidenceFile is fire-and-forget: writes the ledgerTxId back to the EvidenceFile row internally
  await anchorEvidenceFile(input.evidenceFileId, fileRecord.sha256Hash);

  // Return the updated ledgerTxId for caller visibility (may be null if anchor failed)
  const updated = await prisma.evidenceFile.findUnique({
    where: { id: input.evidenceFileId },
    select: { ledgerTxId: true }
  });
  return updated?.ledgerTxId ?? null;
}
