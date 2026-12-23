/** Handlers read the user from `req.session`; memory threads are private and case-checked. */
import { afterAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import { fakeSession } from './helpers/http.js';

let session = fakeSession({ id: 'insp-1', role: 'INSPECTOR', policeStationId: 'ps-1' });
let assigned = true;
let thread: Record<string, unknown> | null = null;
const audits: Array<Record<string, unknown>> = [];
const record = async (event: Record<string, unknown>) => void audits.push(event);
const calls: Record<string, unknown[]> = {};
const spy = <T>(name: string, result: T) => async (...args: unknown[]) => {
  (calls[name] ??= []).push(args[0]);
  return result;
};
const commitImport = mock(async () => ({ written: 0 }));

mock.module('../src/lib/auth.js', () => ({ auth: { api: { getSession: async () => session } } }));
mock.module('../src/importers/import.service.js', () => ({ commitImport, previewImport: mock(async () => ({})) }));
mock.module('../src/lib/db.js', () => ({
  default: {
    personCase: { findMany: async () => [] },
    case: { findUnique: async () => ({ id: 'case-1', policeStationId: 'ps-1', classification: 'ROUTINE', status: 'OPEN' }) },
    caseAssignment: { findFirst: async () => (assigned ? { role: 'OWNER' } : null) },
    breakGlassGrant: { findFirst: async () => null },
    userPreference: { findUnique: spy('prefs.find', null), upsert: spy('prefs.upsert', { language: 'hi' }) },
    savedPlaybook: { findMany: spy('playbook.list', []), create: spy('playbook.create', { id: 'pb-1' }) },
    chatThread: { findUnique: async () => thread, findMany: spy('thread.list', []), update: spy('thread.clear', {}) },
    threadSummary: { deleteMany: spy('summary.delete', { count: 0 }) },
    $transaction: async (steps: Promise<unknown>[]) => Promise.all(steps),
    chatMessage: { findMany: spy('message.list', []), updateMany: spy('message.redact', { count: 1 }) },
    caseJournalEntry: { findMany: spy('journal.list', []) },
    caseFact: { findUnique: async () => ({ id: 'fact-1', caseId: 'case-1', status: 'PROPOSED' }), update: spy('fact.update', {}) },
    user: { update: spy('user.update', {}) },
    userRiskScore: { findMany: spy('risk.list', []) },
    insiderCase: { findMany: spy('insider.list', []) },
  },
}));
mock.module('../src/audit/audit.service.js', () => ({ audit: { record, recordRead: record }, logAuditAction: record }));

const { serve } = await import('./helpers/http.js');
const { preferencesRouter } = await import('../src/routes/preferences.routes.js');
const { memoryRouter } = await import('../src/routes/memory.routes.js');
const { insiderRouter } = await import('../src/routes/insider.routes.js');
// Insider first: the two routers mounted at /api ask for a session on every request.
const server = serve([['/api/insider', insiderRouter], ['/api', memoryRouter], ['/api', preferencesRouter]]);
afterAll(() => server.close());

const call = (method: string, url: string, body?: unknown, headers: Record<string, string> = {}) =>
  fetch(`${server.url}${url}`, {
    method,
    headers: { 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

beforeEach(() => {
  session = fakeSession({ id: 'insp-1', role: 'INSPECTOR', policeStationId: 'ps-1' });
  assigned = true;
  thread = { id: 't-1', caseId: 'case-1', userId: 'insp-1', messages: [] };
  audits.length = 0;
  for (const key of Object.keys(calls)) delete calls[key];
});

describe('handlers that used req.user', () => {
  it('preferences and playbooks answer for the signed-in user', async () => {
    expect((await call('GET', '/api/me/preferences')).status).toBe(200);
    expect((await call('PUT', '/api/me/preferences', { language: 'hi' })).status).toBe(200);
    expect((await call('GET', '/api/playbooks')).status).toBe(200);
    expect((await call('POST', '/api/playbooks', { name: 'p', steps: [{ tool: 'x' }] })).status).toBe(201);
    expect(calls['prefs.find']).toEqual([{ where: { userId: 'insp-1' } }]);
    expect(calls['playbook.list']).toEqual([{ where: { ownerId: 'insp-1' } }]);
  });

  it('insider acknowledgement and heatmap answer', async () => {
    expect((await call('POST', '/api/insider/acknowledge-notice')).status).toBe(200);
    session = fakeSession({ id: 'aud-1', role: 'AUDIT_LOGGER' });
    expect((await call('GET', '/api/insider/heatmap')).status).toBe(200);
    expect(audits.at(-1)).toMatchObject({ action: 'READ', userId: 'aud-1' });
  });

  it('evidence import commit passes the session user as requester', async () => {
    const { importCommitController } = await import('../src/controllers/import.controller.js');
    const res = { status: () => res, json: () => res };
    const failure = await new Promise<unknown>((resolve) => {
      res.json = () => (resolve(undefined), res);
      importCommitController(
        { params: { id: 'ev-1' }, body: {}, session: session } as never,
        res as never,
        resolve,
      );
    });
    expect(failure).toBeUndefined();
    const [evidenceId, , , requesterId] = (commitImport.mock.calls[0] ?? []) as unknown[];
    expect([evidenceId, requesterId]).toEqual(['ev-1', 'insp-1']);
  });

  it('no source file reads req.user', () => {
    const src = path.join(import.meta.dir, '..', 'src');
    const offenders = (fs.readdirSync(src, { recursive: true }) as string[])
      .filter((f) => f.endsWith('.ts') && !f.includes('generated'))
      .filter((f) => /\breq\.user\b|\(req as any\)\.user\b/.test(fs.readFileSync(path.join(src, f), 'utf8')));
    expect(offenders).toEqual([]);
  });
});

describe('memory routes', () => {
  it('lists threads and the journal of an assigned case, and audits both reads', async () => {
    expect((await call('GET', '/api/cases/case-1/threads')).status).toBe(200);
    expect((await call('GET', '/api/cases/case-1/journal')).status).toBe(200);
    expect(audits.filter((a) => a.action === 'READ' && a.caseId === 'case-1').length).toBe(2);
  });

  it('hides another user’s thread', async () => {
    thread = { id: 't-1', caseId: 'case-1', userId: 'someone-else', messages: [] };
    expect((await call('GET', '/api/threads/t-1/messages')).status).toBe(404);
    expect((await call('DELETE', '/api/threads/t-1')).status).toBe(404);
    expect(calls['message.list']).toBeUndefined();
    expect(calls['message.redact']).toBeUndefined();
  });

  it('refuses the owner once the case assignment is gone', async () => {
    assigned = false;
    expect((await call('GET', '/api/threads/t-1/messages')).status).toBe(403);
    expect(calls['message.list']).toBeUndefined();
  });

  it('reads and erases the owner’s thread with an audit row each', async () => {
    expect((await call('GET', '/api/threads/t-1/messages')).status).toBe(200);
    expect((await call('DELETE', '/api/threads/t-1')).status).toBe(200);
    expect(audits.map((a) => a.action)).toEqual(['READ', 'ERASE']);
    expect(audits[1]).toMatchObject({ userId: 'insp-1', caseId: 'case-1', resourceType: 'chat_thread', resourceId: 't-1' });
  });

  it('confirms a fact and audits the change', async () => {
    expect((await call('POST', '/api/facts/fact-1/confirm')).status).toBe(200);
    expect(audits.at(-1)).toMatchObject({ action: 'WRITE', userId: 'insp-1', caseId: 'case-1', resourceId: 'fact-1' });
    expect((await call('POST', '/api/facts/fact-1/delete')).status).toBe(400);
  });
});

describe('HR webhook', () => {
  it('is refused when no signing secret is configured', async () => {
    const { env } = await import('../src/env.js');
    const saved = env.JML_WEBHOOK_SECRET;
    env.JML_WEBHOOK_SECRET = undefined;
    try {
      const { JmlService } = await import('../src/insider/jml.service.js');
      expect(JmlService.verifyWebhookSignature('{}', 'anything')).toBeFalse();
    } finally {
      env.JML_WEBHOOK_SECRET = saved;
    }
  });

  it('is refused with a wrong signature', async () => {
    const res = await call('POST', '/api/insider/admin/personnel-events',
      { userId: 'victim', eventType: 'suspension', effectiveDate: '2026-12-16' }, { 'x-signature': 'anything' });
    expect(res.status).toBe(401);
    expect(calls['user.update']).toBeUndefined();
  });
});
