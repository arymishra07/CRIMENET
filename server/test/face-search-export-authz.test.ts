/** Face search stays inside the caller's station; case export is checked against the target case. */
import { afterAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import { fakeSession } from './helpers/http.js';

let session = fakeSession({ id: 'insp-1', role: 'INSPECTOR', policeStationId: 'ps-1' });
const audits: Array<Record<string, unknown>> = [];
const record = async (event: Record<string, unknown>) => void audits.push(event);
const matchFace = mock(async (_embedding: number[], _role: string, _station?: string | null) => []);
const createCaseExport = mock(async () => ({ id: 'export-1' }));

mock.module('../src/lib/auth.js', () => ({ auth: { api: { getSession: async () => session } } }));
mock.module('../src/lib/db.js', () => ({
  default: {
    case: { findUnique: async ({ where }: { where: { id: string } }) => ({ id: where.id, policeStationId: where.id === 'case-mine' ? 'ps-1' : 'ps-2', classification: 'ROUTINE' }) },
    caseAssignment: { findFirst: async () => null },
    breakGlassGrant: { findFirst: async () => null },
  },
}));
mock.module('../src/audit/audit.service.js', () => ({ audit: { record, recordRead: record }, logAuditAction: record }));
mock.module('../src/face-recognition/face-match.service.js', () => ({ matchFace }));
mock.module('../src/case-export/case-export.service.js', () => ({ createCaseExport }));

const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) =>
  String(input).endsWith('/detect-and-embed')
    ? Response.json({
        engine: 'opencv_sface', modelVersion: '2021dec', dim: 2,
        faces: [{ bbox: [0, 0, 9, 9], det_score: 0.9, embedding: [0.1, 0.2], keypoints: [], pose: [0, 0, 0], quality_score: 0.7, quality: {}, restored: false }],
      })
    : realFetch(input, init)) as typeof fetch;

const { serve } = await import('./helpers/http.js');
const { faceRecognitionRouter } = await import('../src/routes/face-recognition.routes.js');
const { caseExportRouter } = await import('../src/routes/case-export.routes.js');
const server = serve([['/api/faces', faceRecognitionRouter], ['/api/cases', caseExportRouter]]);
afterAll(() => {
  server.close();
  globalThis.fetch = realFetch;
});

function search(fields: Record<string, string> = {}) {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.append(key, value);
  form.append('image', new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' }), 'probe.jpg');
  return fetch(`${server.url}/api/faces/search`, { method: 'POST', body: form });
}

const exportCase = (id: string, body: unknown = {}) =>
  fetch(`${server.url}/api/cases/${id}/export`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  session = fakeSession({ id: 'insp-1', role: 'INSPECTOR', policeStationId: 'ps-1' });
  audits.length = 0;
  matchFace.mockClear();
  createCaseExport.mockClear();
});

describe('POST /api/faces/search', () => {
  it('an inspector cannot widen the search, even with a reason', async () => {
    for (const scope of ['DISTRICT', 'STATE']) {
      expect((await search({ scope, reasonCode: 'urgent' })).status).toBe(403);
    }
    expect(matchFace).not.toHaveBeenCalled();
  });

  it('an unknown scope is rejected instead of searching everywhere', async () => {
    // Refused outright for an inspector; a supervisor gets past the gate and fails validation.
    for (const scope of ['CASE', 'ALL', 'station']) expect((await search({ scope })).status).toBe(403);
    session = fakeSession({ id: 'sup-1', role: 'SUPERVISOR', policeStationId: 'ps-1' });
    for (const scope of ['CASE', 'ALL', 'station']) expect((await search({ scope })).status).toBe(400);
    expect(matchFace).not.toHaveBeenCalled();
  });

  it('a caller without a station cannot search at all', async () => {
    session = fakeSession({ id: 'insp-2', role: 'INSPECTOR' });
    expect((await search()).status).toBe(403);
    expect(matchFace).not.toHaveBeenCalled();
  });

  it('roles without face:search are refused', async () => {
    for (const role of ['ANALYST', 'FORENSIC_EXPERT', 'ADMIN']) {
      session = fakeSession({ id: 'u', role, policeStationId: 'ps-1' });
      expect((await search()).status).toBe(403);
    }
  });

  it('station scope applies the station filter for inspectors and supervisors, and is audited', async () => {
    for (const role of ['INSPECTOR', 'SUPERVISOR']) {
      session = fakeSession({ id: 'u', role, policeStationId: 'ps-1' });
      expect((await search()).status).toBe(200);
      expect(matchFace.mock.calls.at(-1)?.slice(1)).toEqual([role, 'ps-1']);
    }
    expect(audits.filter((a) => a.action === 'FACE_SEARCH').length).toBe(2);
  });

  it('a supervisor may search state-wide only with a reason', async () => {
    session = fakeSession({ id: 'sup-1', role: 'SUPERVISOR', policeStationId: 'ps-1' });
    expect((await search({ scope: 'STATE' })).status).toBe(400);
    expect((await search({ scope: 'STATE', reasonCode: 'FIR-12 absconder' })).status).toBe(200);
    expect(matchFace.mock.calls.at(-1)?.slice(1)).toEqual(['SUPERVISOR', null]);
    expect(audits.at(-1)?.metadata).toMatchObject({ scope: 'STATE', reasonCode: 'FIR-12 absconder' });
  });
});

describe('POST /api/cases/:id/export', () => {
  it('refuses a supervisor of another station', async () => {
    session = fakeSession({ id: 'sup-1', role: 'SUPERVISOR', policeStationId: 'ps-1' });
    expect((await exportCase('case-theirs')).status).toBe(403);
    expect(createCaseExport).not.toHaveBeenCalled();
  });

  it('exports the supervisor’s own case', async () => {
    session = fakeSession({ id: 'sup-1', role: 'SUPERVISOR', policeStationId: 'ps-1' });
    expect((await exportCase('case-mine', { filters: { evidenceIds: ['ev-1'] } })).status).toBe(201);
    expect(createCaseExport).toHaveBeenCalledWith('case-mine', 'sup-1', { evidenceIds: ['ev-1'] });
  });

  it('rejects malformed filters', async () => {
    session = fakeSession({ id: 'sup-1', role: 'SUPERVISOR', policeStationId: 'ps-1' });
    expect((await exportCase('case-mine', { filters: { evidenceIds: 'ev-1' } })).status).toBe(400);
    expect(createCaseExport).not.toHaveBeenCalled();
  });
});
