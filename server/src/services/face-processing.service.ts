import { readWorkingCopy } from '../evidence/copies/working-copy.js';
import prisma from '../lib/db.js';
import { detectAndEmbed } from '../face-recognition/face-service.client.js';
import { upsertFaceVector } from '../vector-search/face-vector.service.js';

export async function processFaceEmbeddings(
  evidenceFileId: string,
  policeStationId: string,
  fileName = 'image.jpg',
  mimeType = 'image/jpeg',
) {
  // An officer's decision about a face in this file stands: the file is not looked at again.
  const decided = await prisma.faceEmbedding.count({ where: { evidenceFileId, reviewedById: { not: null } } });
  if (decided > 0) return;

  const buffer = await readWorkingCopy(evidenceFileId);
  const { engine, modelVersion, dim, faces } = await detectAndEmbed(buffer, fileName, mimeType);

  // Replaces what an earlier, unfinished or repeated run stored.
  await prisma.faceEmbedding.deleteMany({ where: { evidenceFileId } });
  if (!faces || faces.length === 0) return;

  for (const f of faces) {
    const row = await prisma.faceEmbedding.create({
      data: {
        evidenceFileId,
        policeStationId,
        boundingBox: f.bbox,
        detectorConfidence: f.det_score,
        status: 'PENDING',
        engine,
        modelVersion,
        dim,
        qualityScore: f.quality_score,
        quality: f.quality,
        restored: f.restored,
        sourceKind: 'PHOTO', // Default to PHOTO, can be dynamic later
        // Stamped below, once the vector is really stored; until then the face is not searchable.
        pineconeSyncedAt: null,
      }
    });

    // Write to vector store inline
    await upsertFaceVector(row.id, f.embedding, {
      policeStationId,
      qualityScore: f.quality_score,
    });
    await prisma.faceEmbedding.update({ where: { id: row.id }, data: { pineconeSyncedAt: new Date() } });
  }

  // Nobody is named here. A resemblance is worked out when an officer looks at the face, against
  // whatever has been confirmed by then; faces nobody has named are only grouped with each other.
  const evidenceFile = await prisma.evidenceFile.findUnique({
    where: { id: evidenceFileId },
    select: { caseId: true },
  });
  if (evidenceFile) {
    const { clusterUnknownFaces } = await import('../face-recognition/face-clustering.service.js');
    await clusterUnknownFaces(evidenceFile.caseId);
  }
}
