/** POST /api/nl-query and the chat endpoints are authorised against the target case before anything runs. */
import { afterAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import { fakeSession } from './helpers/http.js';

let session = fakeSession({ id: 'insp-1', role: 'INSPECTOR', policeStationId: 'ps-1' });
let assignedCases = new Set<string>();
let assignmentRole = 'OWNER';
let thread: { userId: string; caseId: string; pendingChange?: object } | null = null;
let pendingClaims = 1;
let graphState: { values: Record<string, unknown>; next: string[] } = { values: {}, next: [] };

const run = mock(async () => ({ results: [] }));
const chat = mock(async () => ({ threadId: 't', results: [] }));
const resume = mock(async () => ({ results: [] }));
const ingest = mock(async (input: { stream: NodeJS.ReadableStream }) => {
  input.stream.resume();
  return { id: 'ev-1' };
});
const audits: Array<Record<string, unknown>> = [];
const record = async (event: Record<string, unknown>) => void audits.push(event);

mock.module('../src/lib/auth.js', () => ({ auth: { api: { getSession: async () => session } } }));
mock.module('../src/lib/db.js', () => ({
  default: {
    personCase: { findMany: async () => [] },
    case: { findUnique: async ({ where }: { where: { id: string } }) => ({ id: where.id, policeStationId: 'ps-1', classification: 'ROUTINE' }) },
    caseAssignment: {
      findFirst: async ({ where }: { where: { caseId: string } }) => (assignedCases.has(where.caseId) ? { role: assignmentRole } : null),
    },
    breakGlassGrant: { findFirst: async () => null },
    chatThread: { findUnique: async () => thread, updateMany: async () => ({ count: pendingClaims-- > 0 ? 1 : 0 }), upsert: async () => ({}) },
    user: { findUnique: async () => ({ role: session.user.role, banned: false }) },
  },
}));
mock.module('../src/audit/audit.service.js', () => ({ audit: { record, recordRead: record }, logAuditAction: record }));
mock.module('../src/rag/workflow.js', () => ({
  executeAgenticNlQuery: run,
  submitChatQuery: chat,
  resumeChatQuery: resume,
  agenticRagApp: { getState: async () => graphState },
}));
mock.module('../src/evidence/evidence-intake.service.js', () => ({ ingest }));

const { serve } = await import('./helpers/http.js');
const { nlQueryRouter } = await import('../src/routes/nl-query.routes.js');
const server = serve([['/api/nl-query', nlQueryRouter]]);
afterAll(() => server.close());

const post = (path: string, body: unknown) =>
  fetch(`${server.url}/api/nl-query${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

function chatForm(fields: Record<string, string>, withFile = false) {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.append(key, value);
  if (withFile) form.append('file', new Blob(['a,b\n1,2\n'], { type: 'text/csv' }), 'calls.csv');
  return fetch(`${server.url}/api/nl-query/chat`, { method: 'POST', body: form });
}

beforeEach(() => {
  session = fakeSession({ id: 'insp-1', role: 'INSPECTOR', policeStationId: 'ps-1' });
  assignedCases = new Set(['case-mine']);
  assignmentRole = 'OWNER';
  thread = null;
  graphState = { values: {}, next: [] };
  pendingClaims = 1;
  audits.length = 0;
  for (const fn of [run, chat, resume, ingest]) fn.mockClear();
});

describe('POST /api/nl-query', () => {
  it('refuses a case the caller is not assigned to, before anything runs', async () => {
    const res = await post('/', { caseId: 'case-other', question: 'who called whom' });
    expect(res.status).toBe(403);
    expect(run).not.toHaveBeenCalled();
    expect(audits.some((a) => a.action === 'PERMISSION_DENIED' && a.caseId === 'case-other')).toBeTrue();
  });

  it('runs and audits a query on an assigned case', async () => {
    const res = await post('/', { caseId: 'case-mine', question: 'who called whom' });
    expect(res.status).toBe(200);
    expect(run).toHaveBeenCalledTimes(1);
    expect(audits.some((a) => a.action === 'NL_QUERY' && a.caseId === 'case-mine')).toBeTrue();
  });

  it('answers 400 for a missing or non-string case id', async () => {
    expect((await post('/', { question: 'x' })).status).toBe(400);
    expect((await post('/', { caseId: ['case-mine'], question: 'x' })).status).toBe(400);
    expect(run).not.toHaveBeenCalled();
  });
});

describe('POST /api/nl-query/chat', () => {
  it('refuses another case and never stores the attached file', async () => {
    const res = await chatForm({ caseId: 'case-other', question: 'add this' }, true);
    expect(res.status).toBe(403);
    expect(ingest).not.toHaveBeenCalled();
    expect(chat).not.toHaveBeenCalled();
  });

  it('refuses a thread that belongs to someone else', async () => {
    thread = { userId: 'someone-else', caseId: 'case-mine' };
    const res = await chatForm({ caseId: 'case-mine', question: 'and then?', threadId: 'thread-x' });
    expect(res.status).toBe(404);
    expect(chat).not.toHaveBeenCalled();
  });

  it('refuses a thread of the same user that belongs to another case', async () => {
    thread = { userId: 'insp-1', caseId: 'case-other' };
    const res = await chatForm({ caseId: 'case-mine', question: 'and then?', threadId: 'thread-x' });
    expect(res.status).toBe(404);
    expect(chat).not.toHaveBeenCalled();
  });

  it('refuses a thread whose pending graph state belongs to someone else', async () => {
    graphState = { values: { userId: 'someone-else', caseId: 'case-mine' }, next: ['proposeWrite'] };
    const res = await chatForm({ caseId: 'case-mine', question: 'and then?', threadId: 'thread-x' });
    expect(res.status).toBe(404);
    expect(chat).not.toHaveBeenCalled();
  });

  it('runs on an assigned case and waits for the attachment to be stored', async () => {
    const res = await chatForm({ caseId: 'case-mine', question: 'add this' }, true);
    expect(res.status).toBe(200);
    expect(ingest).toHaveBeenCalledTimes(1);
    expect(audits.some((a) => a.action === 'NL_QUERY' && (a.metadata as { fileAttached?: boolean }).fileAttached)).toBeTrue();
  });
});

describe('who may have a change proposed', () => {
  const proposals = () => (chat.mock.calls[0] as unknown[])[4];

  it('lets the case owner propose in the chat', async () => {
    await chatForm({ caseId: 'case-mine', question: 'link them' });
    expect(proposals()).toEqual({ proposals: 'save', chosenPersonIds: [] });
  });

  it('passes on who the officer meant', async () => {
    await chatForm({ caseId: 'case-mine', question: 'where was Ravi?', personIds: 'p1,p2' });
    expect(proposals()).toEqual({ proposals: 'save', chosenPersonIds: ['p1', 'p2'] });
  });

  it('does not let a view-only assignment propose', async () => {
    assignmentRole = 'VIEWER';
    await chatForm({ caseId: 'case-mine', question: 'link them' });
    expect(proposals()).toEqual({ proposals: 'none', chosenPersonIds: [] });
  });

  it('tells the one-off query whether the caller could propose at all', async () => {
    session = fakeSession({ id: 'an-1', role: 'ANALYST', policeStationId: 'ps-1' });
    await post('/', { caseId: 'case-mine', question: 'link them' });
    expect((run.mock.calls[0] as unknown[])[3]).toBeFalse();
  });
});

describe('POST /api/nl-query/chat/:threadId/resume', () => {
  const supervisor = () => fakeSession({ id: 'sup-1', role: 'SUPERVISOR', policeStationId: 'ps-1' });

  it('refuses a paused thread that records no owner or case', async () => {
    session = supervisor();
    graphState = { values: {}, next: ['proposeWrite'] };
    const res = await post('/chat/thread-x/resume', { decision: 'approve' });
    expect(res.status).toBe(403);
    expect(resume).not.toHaveBeenCalled();
  });

  it('refuses a decision other than approve or reject', async () => {
    session = supervisor();
    graphState = { values: { userId: 'sup-1', caseId: 'case-mine' }, next: ['proposeWrite'] };
    const res = await post('/chat/thread-x/resume', { decision: 'yes please' });
    expect(res.status).toBe(400);
    expect(resume).not.toHaveBeenCalled();
  });

  it('does not let a supervisor approve what they asked for themselves, only refuse it', async () => {
    session = supervisor();
    graphState = { values: { userId: 'sup-1', caseId: 'case-mine' }, next: ['proposeWrite'] };
    expect((await post('/chat/thread-x/resume', { decision: 'approve' })).status).toBe(403);
    expect(resume).not.toHaveBeenCalled();
    expect((await post('/chat/thread-x/resume', { decision: 'reject' })).status).toBe(200);
    expect(resume).toHaveBeenCalledTimes(1);
    expect(audits.some((a) => a.action === 'GRAPH_WRITE' && a.caseId === 'case-mine')).toBeTrue();
  });

  it('writes a change once when two approve it at the same moment', async () => {
    session = supervisor();
    graphState = { values: { userId: 'insp-1', caseId: 'case-mine' }, next: ['proposeWrite'] };
    thread = { userId: 'insp-1', caseId: 'case-mine', pendingChange: { requestedById: 'insp-1' } };
    const answers = await Promise.all([1, 2].map(() => post('/chat/thread-x/resume', { decision: 'approve' })));
    expect(answers.map((res) => res.status).sort()).toEqual([200, 409]);
    expect(resume).toHaveBeenCalledTimes(1);
  });

  it('lets a supervisor decide what an inspector asked for, and records who asked', async () => {
    session = supervisor();
    graphState = { values: { userId: 'insp-1', caseId: 'case-mine' }, next: ['proposeWrite'] };
    const res = await post('/chat/thread-x/resume', { decision: 'approve' });
    expect(res.status).toBe(200);
    const audit = audits.find((a) => a.action === 'GRAPH_WRITE');
    expect(audit?.userId).toBe('sup-1');
    expect((audit?.metadata as { requestedById?: string }).requestedById).toBe('insp-1');
  });

  it('does not let the inspector who asked approve it', async () => {
    graphState = { values: { userId: 'insp-1', caseId: 'case-mine' }, next: ['proposeWrite'] };
    const res = await post('/chat/thread-x/resume', { decision: 'approve' });
    expect(res.status).toBe(403);
    expect(resume).not.toHaveBeenCalled();
  });

  it('refuses a supervisor of another station', async () => {
    session = fakeSession({ id: 'sup-2', role: 'SUPERVISOR', policeStationId: 'ps-2' });
    assignedCases = new Set();
    graphState = { values: { userId: 'insp-1', caseId: 'case-mine' }, next: ['proposeWrite'] };
    const res = await post('/chat/thread-x/resume', { decision: 'approve' });
    expect(res.status).toBe(403);
    expect(resume).not.toHaveBeenCalled();
  });
});
