import { beforeEach, describe, expect, mock, test } from 'bun:test';
import { workingCopies } from './helpers/working-copies.js';

const created: Record<string, unknown>[] = [];
const updated: string[] = [];
let vectorStoreUp = true;

mock.module('../src/lib/db.js', () => ({
  default: {
    faceEmbedding: {
      count: async () => 0,
      deleteMany: async () => ({}),
      create: async ({ data }: { data: Record<string, unknown> }) => (created.push(data), { id: `face-${created.length}` }),
      update: async ({ where }: { where: { id: string } }) => void updated.push(where.id),
    },
    evidenceFile: { findUnique: async () => null },
  },
}));
mock.module('../src/evidence/copies/working-copy.js', () => workingCopies(() => Buffer.from('image')));
mock.module('../src/face-recognition/face-service.client.js', () => ({
  detectAndEmbed: async () => ({ engine: 'e', modelVersion: '1', dim: 2, faces: [{ bbox: [0, 0, 1, 1], det_score: 0.9, embedding: [1, 0], quality_score: 1 }] }),
}));
mock.module('../src/vector-search/face-vector.service.js', () => ({
  upsertFaceVector: async () => {
    if (!vectorStoreUp) throw new Error('vector store down');
  },
}));

const { processFaceEmbeddings } = await import('../src/services/face-processing.service.js');

beforeEach(() => {
  created.length = 0;
  updated.length = 0;
  vectorStoreUp = true;
});

describe('a face is marked as indexed only once it is', () => {
  test('stamped after the vector is stored', async () => {
    await processFaceEmbeddings('file-1', 'station-1');
    expect(created[0]!.pineconeSyncedAt).toBeNull();
    expect(updated).toEqual(['face-1']);
  });

  test('left unstamped when storing the vector fails', async () => {
    vectorStoreUp = false;
    await expect(processFaceEmbeddings('file-1', 'station-1')).rejects.toThrow('vector store down');
    expect(updated).toEqual([]);
  });
});
