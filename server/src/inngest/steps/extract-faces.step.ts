import { processFaceEmbeddings } from '../../services/face-processing.service.js';

export async function extractFacesStep(input: {
  evidenceFileId: string;
  caseId: string;
  fileName: string;
  mimeType: string;
}) {
  // Police station ID was part of the original event, but we can fetch it via the Case relation
  const prisma = (await import('../../lib/db.js')).default;
  const caseRecord = await prisma.case.findUnique({
    where: { id: input.caseId },
    select: { policeStationId: true }
  });

  if (!caseRecord) {
    throw new Error(`Case ${input.caseId} not found`);
  }

  return await processFaceEmbeddings(
    input.evidenceFileId,
    caseRecord.policeStationId,
    input.fileName,
    input.mimeType
  );
}
