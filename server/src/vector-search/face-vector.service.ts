import { getFaceStore } from '../providers/vector-store.factory.js';
import type { Role } from '../auth/rbac.policy.js';
import { env } from '../env.js';

/** Face vectors live in their own index of the configured store; Postgres keeps the metadata. */
const FACE_NAMESPACE = `faces:${env.FACE_MATCH_ENGINE}:${env.FACE_MATCH_ENGINE_VERSION}`;

export async function upsertFaceVector(
  id: string,
  embedding: number[],
  metadata: Record<string, any>
) {
  const store = getFaceStore();
  await store.upsert(FACE_NAMESPACE, [{ id, values: embedding, metadata }]);
}

export async function fetchFaceVector(id: string) {
  const store = getFaceStore();
  const records = await store.fetch(FACE_NAMESPACE, [id]);
  return records.length > 0 ? records[0]!.values : undefined;
}

export async function queryFaceVector(
  embedding: number[],
  topK: number = 5,
  filter?: Record<string, any>
) {
  const store = getFaceStore();
  const records = await store.query(FACE_NAMESPACE, {
    vector: embedding,
    topK,
    filter
  });
  return {
    matches: records.map((r: any) => ({
      id: r.id,
      score: r.score,
      metadata: r.metadata
    }))
  };
}

/**
 * Query the face index. A station id always limits the query to that station, whatever the
 * role; callers pass `null` only for a search they have allowed to cross stations.
 */
export async function searchFacesScoped(
  embedding: number[],
  role: Role,
  policeStationId?: string | null,
  topK: number = 5
) {
  let filter: Record<string, any> | undefined = undefined;

  if (policeStationId) {
    filter = { policeStationId: { $eq: policeStationId } };
  }

  return queryFaceVector(embedding, topK, filter);
}
