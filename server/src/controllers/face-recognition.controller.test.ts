import { beforeEach, describe, expect, it, mock } from 'bun:test';
import type { Request, Response } from 'express';

let audited: Array<Record<string, unknown>> = [];
let candidates: Array<{ person: { id: string; fullName: string }; score: number }> = [];
let searchFails = false;
let matchedStations: Array<string | null | undefined> = [];

mock.module('../lib/db.js', () => ({ default: {} }));
mock.module('../audit/audit.service.js', () => ({
  audit: { record: async (event: Record<string, unknown>) => void audited.push(event) },
  logAuditAction: async (event: Record<string, unknown>) => void audited.push(event),
}));
mock.module('../face-recognition/face-match.service.js', () => ({
  matchFace: async (_embedding: number[], _role: string, station?: string | null) => {
    matchedStations.push(station);
    if (searchFails) throw new Error('index is down');
    return candidates;
  },
}));

const { searchFaces } = await import('./face-recognition.controller.js');
const { AuditAction } = await import('../generated/prisma/client.js');

let sentBody: RequestInit['body'];

beforeEach(() => {
  audited = [];
  candidates = [];
  searchFails = false;
  matchedStations = [];
  sentBody = undefined;
  globalThis.fetch = (async (_url: string, init?: RequestInit) => {
    sentBody = init?.body;
    return Response.json({
      engine: 'opencv_sface',
      modelVersion: '2021dec',
      dim: 2,
      faces: [{ bbox: [0, 0, 9, 9], det_score: 0.9, embedding: [0.1, 0.2], keypoints: [], pose: [0, 0, 0], quality_score: 0.7, quality: {}, restored: false }],
    });
  }) as typeof fetch;
});

function call(body: Record<string, string>, user: Record<string, string> = { id: 'u1', role: 'INSPECTOR', policeStationId: 's1' }) {
  let payload: unknown;
  const res = {
    status() { return this; },
    json(value: unknown) { payload = value; return this; },
  } as unknown as Response;
  const req = {
    session: { user },
    body,
    file: { buffer: Buffer.from('jpeg-bytes'), originalname: 'probe.jpg', mimetype: 'image/jpeg' },
  } as unknown as Request;
  return searchFaces(req, res).then(() => payload);
}

describe('face search', () => {
  it('sends the upload as multipart with its own name and type', async () => {
    await call({});
    const wire = new Request('http://localhost/x', { method: 'POST', body: sentBody });
    expect(wire.headers.get('content-type')).toContain('multipart/form-data; boundary=');
    const file = (await wire.formData()).get('file') as File;
    expect([file.name, file.type, await file.text()]).toEqual(['probe.jpg', 'image/jpeg', 'jpeg-bytes']);
  });

  it('records the search under an action the audit table accepts', async () => {
    await call({});
    expect(audited).toHaveLength(1);
    expect(Object.values(AuditAction) as string[]).toContain(audited[0]!.action as string);
    expect(audited[0]!.userId).toBe('u1');
  });

  it('records who was offered and how close the faces were', async () => {
    candidates = [{ person: { id: 'p1', fullName: 'A' }, score: 0.71 }];
    await call({});
    expect(audited).toHaveLength(1);
    expect(audited[0]).toMatchObject({ outcome: 'SUCCESS', metadata: { matches: [{ face: 0, personId: 'p1', score: 0.71 }] } });
  });

  it('records a search that failed', async () => {
    searchFails = true;
    await call({}).catch(() => undefined);
    expect(audited).toHaveLength(1);
    expect(audited[0]).toMatchObject({ outcome: 'ERROR', metadata: { matches: [] } });
  });

  it('keeps a station search inside the station', async () => {
    await call({});
    expect(matchedStations).toEqual(['s1']);
  });

  it('refuses a station search from an account with no station instead of searching everywhere', async () => {
    await expect(call({}, { id: 'u2', role: 'SUPERVISOR' })).rejects.toMatchObject({ statusCode: 403 });
    expect(matchedStations).toEqual([]);
  });

  it('refuses a scope it does not implement instead of searching everywhere', async () => {
    for (const scope of ['CASE', 'DISTRICT', 'anything']) {
      await expect(call({ scope, reasonCode: 'r' })).rejects.toBeDefined();
    }
    expect(matchedStations).toEqual([]);
  });

  it('needs a reason code to search state-wide', async () => {
    await expect(call({ scope: 'STATE' })).rejects.toBeDefined();
    await call({ scope: 'STATE', reasonCode: 'missing person' });
    expect(matchedStations).toEqual([null]);
  });
});
