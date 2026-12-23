// @ts-nocheck
import { describe, it, expect, mock, beforeEach } from 'bun:test';
import { workingCopies } from '../../test/helpers/working-copies.js';
import { processFaceEmbeddings } from './face-processing.service.js';

let dbUpdates: any[] = [];
let dbCreates: any[] = [];
let decided = 0;
let cleared = 0;

let clusteredCaseId: string | null = null;
let upsertedVectors: any[] = [];

mock.module('../lib/db.js', () => ({
  default: {
    faceEmbedding: {
      count: async () => decided,
      deleteMany: async () => void cleared++,
      create: async (args: any) => {
        const row = { id: 'face_123', ...args.data };
        dbCreates.push(row);
        return row;
      },
      update: async (args: any) => {
        dbUpdates.push(args.data);
        return { ...args.where, ...args.data };
      }
    },
    evidenceFile: {
      findUnique: async (args: any) => {
        return { id: args.where.id, caseId: 'case_1' };
      }
    }
  }
}));

mock.module('../evidence/copies/working-copy.js', () => workingCopies(() => Buffer.from('fake-image-bytes')));

mock.module('../vector-search/face-vector.service.js', () => ({
  upsertFaceVector: async (id, embedding, meta) => {
    upsertedVectors.push({ id, embedding, meta });
  }
}));

mock.module('../face-recognition/face-clustering.service.js', () => ({
  clusterUnknownFaces: async (caseId: string) => {
    clusteredCaseId = caseId;
  }
}));

// We'll control matchFace per test
let mockCandidates: any[] = [];
mock.module('../face-recognition/face-match.service.js', () => ({
  matchFace: async () => mockCandidates
}));

// Mock fetch for the python service call
const originalFetch = global.fetch;

describe('processFaceEmbeddings', () => {
  beforeEach(() => {
    dbUpdates = [];
    dbCreates = [];
    decided = 0;
    cleared = 0;
    clusteredCaseId = null;
    upsertedVectors = [];
    mockCandidates = [];
    global.fetch = mock(async (url: string) => {
      return {
        ok: true,
        json: async () => ({
          engine: 'test-engine',
          modelVersion: 'v1',
          dim: 128,
          faces: [
            { 
              bbox: [0,0,10,10], 
              det_score: 0.99, 
              embedding: [0.1, 0.2], 
              keypoints: [], 
              pose: [0,0,0],
              quality_score: 0.8,
              quality: {},
              restored: false
            }
          ]
        })
      } as any;
    });
  });

  it('names nobody, however close the resemblance', async () => {
    mockCandidates = [
      { person: { id: 'person_other' }, score: 0.9 },
      { person: { id: 'person_lower' }, score: 0.75 }
    ];

    await processFaceEmbeddings('ev_1', 'station_1');

    expect(dbCreates.length).toBe(1);
    expect(upsertedVectors.length).toBe(1);
    
    expect(dbCreates[0].status).toBe('PENDING');
    expect(dbCreates[0].personId).toBeUndefined();
    expect(dbUpdates.map((data) => Object.keys(data))).toEqual([['pineconeSyncedAt']]);
    expect(clusteredCaseId).toBe('case_1');
  });

  it('calls clusterUnknownFaces if face has no biometric match', async () => {
    mockCandidates = []; // no match

    await processFaceEmbeddings('ev_1', 'station_1');

    // Should create embedding row
    expect(dbCreates.length).toBe(1);
    
    // Should NOT update personId
    expect(dbUpdates.map((data) => Object.keys(data))).toEqual([['pineconeSyncedAt']]);

    // Should call clustering logic for the unmatched face's case
    expect(clusteredCaseId).toBe('case_1');
  });

  it('posts the image as real multipart that the face service can read', async () => {
    const answer = global.fetch;
    let sent: RequestInit | undefined;
    global.fetch = mock(async (url: string, init?: RequestInit) => {
      sent = init;
      return answer(url);
    }) as any;

    await processFaceEmbeddings('ev_1', 'station_1', 'suspect.png', 'image/png');

    // Encode the body exactly as fetch would and read it back as the service does.
    const wire = new Request('http://localhost/detect-and-embed', { method: 'POST', body: sent!.body });
    expect(wire.headers.get('content-type')).toContain('multipart/form-data; boundary=');
    const file = (await wire.formData()).get('file') as File;
    expect(file.name).toBe('suspect.png');
    expect(file.type).toBe('image/png');
    expect(await file.text()).toBe('fake-image-bytes');
  });

  it('leaves a file alone once an officer has decided about a face in it', async () => {
    decided = 1;
    await processFaceEmbeddings('ev_1', 'station_1');
    expect([dbCreates.length, cleared]).toEqual([0, 0]);
  });

  it('replaces what an earlier run stored', async () => {
    await processFaceEmbeddings('ev_1', 'station_1');
    expect(cleared).toBe(1);
  });
});
