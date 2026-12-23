import prisma from '../lib/db.js';
import { getFaceStore, getVectorStore } from '../providers/vector-store.factory.js';
import { env } from '../env.js';

export async function deleteEvidenceVectors(evidenceFileId: string) {
  // 1. Get all narrative embeddings
  const chunks = await prisma.caseNarrativeEmbedding.findMany({
    where: { evidenceFileId },
    select: { id: true, caseId: true }
  });

  if (chunks.length > 0) {
    const store = getVectorStore();
    // Group by caseId namespace
    const byNamespace: Record<string, string[]> = {};
    for (const chunk of chunks) {
      const ns = `case:${chunk.caseId}`;
      if (!byNamespace[ns]) byNamespace[ns] = [];
      byNamespace[ns].push(chunk.id);
    }
    for (const [ns, ids] of Object.entries(byNamespace)) {
      await store.delete(ns, ids);
    }
  }

  // 2. Get all face embeddings (their own index)
  const faces = await prisma.faceEmbedding.findMany({
    where: { evidenceFileId },
    select: { id: true }
  });

  if (faces.length > 0) {
    const FACE_NAMESPACE = `faces:${env.FACE_MATCH_ENGINE}:${env.FACE_MATCH_ENGINE_VERSION}`;
    await getFaceStore().delete(FACE_NAMESPACE, faces.map(f => f.id));
  }
}

export async function deleteCaseVectors(caseId: string) {
  // 1. Get all narrative embeddings
  const chunks = await prisma.caseNarrativeEmbedding.findMany({
    where: { caseId },
    select: { id: true }
  });

  if (chunks.length > 0) {
    const store = getVectorStore();
    await store.delete(`case:${caseId}`, chunks.map(c => c.id));
  }

  // 2. Get all face embeddings (via EvidenceFile)
  const evidenceFiles = await prisma.evidenceFile.findMany({
    where: { caseId },
    select: { id: true }
  });

  const evidenceIds = evidenceFiles.map(e => e.id);
  if (evidenceIds.length > 0) {
    const faces = await prisma.faceEmbedding.findMany({
      where: { evidenceFileId: { in: evidenceIds } },
      select: { id: true }
    });
    if (faces.length > 0) {
      const FACE_NAMESPACE = `faces:${env.FACE_MATCH_ENGINE}:${env.FACE_MATCH_ENGINE_VERSION}`;
      await getFaceStore().delete(FACE_NAMESPACE, faces.map(f => f.id));
    }
  }
}
