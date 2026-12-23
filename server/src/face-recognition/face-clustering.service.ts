import prisma from '../lib/db.js';
import { fetchFaceVector } from '../vector-search/face-vector.service.js';
import { logger } from '../utils/logger.js';

// Simple DBSCAN for arrays of floats
function cosineDistance(u: number[], v: number[]): number {
  let dot = 0;
  let normU = 0;
  let normV = 0;
  for (let i = 0; i < u.length; i++) {
    const ui = u[i]!;
    const vi = v[i]!;
    dot += ui * vi;
    normU += ui * ui;
    normV += vi * vi;
  }
  return 1.0 - (dot / (Math.sqrt(normU) * Math.sqrt(normV)));
}

function dbscan(points: number[][], eps: number, minPts: number) {
  const NOISE = -1;
  const UNCLASSIFIED = 0;
  const labels = new Array(points.length).fill(UNCLASSIFIED);
  let clusterId = 0;

  function regionQuery(p: number) {
    const neighbors = [];
    for (let i = 0; i < points.length; i++) {
      if (cosineDistance(points[p]!, points[i]!) <= eps) {
        neighbors.push(i);
      }
    }
    return neighbors;
  }

  function expandCluster(p: number, neighbors: number[], c: number) {
    labels[p] = c;
    for (let i = 0; i < neighbors.length; i++) {
      const pn = neighbors[i]!;
      if (labels[pn] === UNCLASSIFIED) {
        labels[pn] = c;
        const pnNeighbors = regionQuery(pn);
        if (pnNeighbors.length >= minPts) {
          neighbors.push(...pnNeighbors);
        }
      } else if (labels[pn] === NOISE) {
        labels[pn] = c;
      }
    }
  }

  for (let i = 0; i < points.length; i++) {
    if (labels[i] !== UNCLASSIFIED) continue;
    
    const neighbors = regionQuery(i);
    if (neighbors.length < minPts) {
      labels[i] = NOISE;
    } else {
      clusterId += 1;
      expandCluster(i, neighbors, clusterId);
    }
  }

  return labels;
}

export async function clusterUnknownFaces(caseId: string) {
  // Find all unassigned faces in the case
  const faces = await prisma.faceEmbedding.findMany({
    where: {
      evidenceFile: { caseId },
      personId: null
    },
    include: { cluster: true }
  });

  if (faces.length === 0) return;

  const points: number[][] = [];
  const faceIds: string[] = [];

  for (const face of faces) {
    // We fetch from Pinecone since we don't store embedding locally anymore
    const vec = await fetchFaceVector(face.id);
    if (vec) {
      points.push(vec);
      faceIds.push(face.id);
    }
  }

  if (points.length === 0) return;

  // Run DBSCAN using eps=0.35 (cosine distance threshold ~0.65 cosine similarity)
  const eps = 0.35;
  const minPts = 2; // minimum 2 occurrences to form a cluster
  
  const labels = dbscan(points, eps, minPts);

  // Clear old clusters for this case that have no faces? Or just rebuild them
  // A naive approach: we could just drop all clusters for the case and rebuild.
  // Wait, if an officer renamed a cluster, dropping it would lose that.
  // We should just update clusters or create new ones.
  // For simplicity, we just create new clusters and assign faces.

  // First, unassign all faces in this case from any cluster
  await prisma.faceEmbedding.updateMany({
    where: { id: { in: faceIds } },
    data: { clusterId: null }
  });

  const clusterMap = new Map<number, string[]>();
  for (let i = 0; i < labels.length; i++) {
    const label = labels[i]!;
    if (label > 0) { // Not noise or unclassified
      if (!clusterMap.has(label)) clusterMap.set(label, []);
      clusterMap.get(label)!.push(faceIds[i]!);
    }
  }

  // Create clusters
  for (const [label, fIds] of clusterMap.entries()) {
    const cluster = await prisma.faceCluster.create({
      data: {
        caseId,
        label: `Unknown Person #${label}`,
      }
    });

    await prisma.faceEmbedding.updateMany({
      where: { id: { in: fIds } },
      data: { clusterId: cluster.id }
    });
  }

  logger.info(`Clustered ${faceIds.length} unknown faces into ${clusterMap.size} clusters for case ${caseId}`);
}
