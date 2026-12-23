/**
 * After an officer marked a person as protected with `POST /api/people/links/:linkId/protection`, no answer of the
 * program names them: not from the records, not from what was worked out earlier, not from the graph database. Every
 * route that can answer for the case is asked, before the mark and after it.
 * Needs a Postgres with the migrations applied: set PGVECTOR_TEST_URL. Use a throwaway one.
 */
import { afterAll, beforeAll, describe, expect, it, mock } from 'bun:test';
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import express from 'express';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../src/generated/prisma/client.js';
import { fakeSession } from '../helpers/http.js';
import { noStore, workingCopies } from '../helpers/working-copies.js';
import { day, NEEDLES, rememberingGraph, SHE, world } from './protected-marks.world.js';

const url = Bun.env.PGVECTOR_TEST_URL;

if (!url) {
  describe.skip('No answer names a protected person (set PGVECTOR_TEST_URL)', () => {
    it('runs against a real Postgres', () => {});
  });
} else {
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  const graph = rememberingGraph();
  const said = `${SHE} used 90000 12345 and the account 998877665544.`;
  let session = fakeSession({ id: 'nobody', role: 'INSPECTOR' });
  mock.module('../../src/lib/db.js', () => ({ default: db }));
  mock.module('../../src/lib/auth.js', () => ({ auth: { api: { getSession: async () => session } } }));
  mock.module('../../src/graph/neo4j.client.js', () => ({
    default: graph.driver, graphAnswers: async () => true, runReadOnlyCypher: async () => ({ records: [] }), withReadSession: async () => [], withWriteSession: async () => [],
  }));
  mock.module('../../src/storage/object-store.js', () => ({ ...noStore, downloadStream: async () => Readable.from([Buffer.from(said)]) }));
  mock.module('../../src/evidence/copies/working-copy.js', () => workingCopies(() => Buffer.from(said)));
  // The assistant and the search in the texts need models. These stand-ins answer with everything that must not be said.
  mock.module('../../src/rag/workflow.js', () => ({
    executeAgenticNlQuery: async () => ({ results: [{ answer: said }], sources: [{ text: said }] }), agenticRagApp: { getState: async () => ({}) }, submitChatQuery: async () => ({}), resumeChatQuery: async () => ({}),
  }));
  mock.module('../../src/vector-search/narrative-vector.service.js', () => ({ searchCaseNarrative: async () => [{ textSnippet: said }] }));
  const realAudit = await import('../../src/audit/audit.service.js');
  const record = async () => {};
  mock.module('../../src/audit/audit.service.js', () => ({ ...realAudit, audit: { record, recordRead: record }, logAuditAction: record }));

  const { registerRoutes } = await import('../../src/routes/index.js');
  const { sensitiveMaskMiddleware } = await import('../../src/sensitive/mask.middleware.js');
  const { errorHandler } = await import('../../src/middleware/error-handler.middleware.js');
  const { projectCaseGraph } = await import('../../src/graph/graph-projector.service.js');
  const { syncPersonNode } = await import('../../src/graph/writer/person.writer.js');

  const app = express();
  app.use(express.json(), sensitiveMaskMiddleware);
  registerRoutes(app);
  app.use(errorHandler);
  const server = app.listen(0, '127.0.0.1');
  const port = (server.address() as { port: number }).port;

  const { id, link, file, people, everything } = world(db, `hidden${Date.now()}`);
  // The search takes no other form of id.
  const searched = `c${Date.now()}searched`;
  const as = (name: string, role = 'INSPECTOR') => (session = fakeSession({ id: id(name), role, policeStationId: id('station') }));
  async function call(path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST') {
    const res = await fetch(`http://127.0.0.1:${port}/api${path}`, body === undefined ? {} : { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: res.status, text: await res.text() };
  }

  const named = (text: string) => NEEDLES.exec(text)?.[0] ?? null;

  /** What an officer of the case can ask, by the name of the screen. */
  const QUESTIONS: Array<[string, () => string, unknown?]> = [
    ['the list of cases', () => '/cases?pageSize=100'],
    ['the case', () => `/cases/${id('a')}`],
    ['the case page: people, numbers, accounts, vehicles, journal', () => `/cases/${id('a')}/overview`],
    ['the other case she is in', () => `/cases/${id('b')}/overview`],
    ['the FIR of the case', () => `/cases/${id('a')}/fir`],
    ['the timeline', () => `/cases/${id('a')}/timeline`],
    ['the link chart', () => `/graph/${id('a')}/chart`],
    ['"most central"', () => `/graph/${id('a')}/centrality`],
    ['the groups', () => `/graph/${id('a')}/communities`],
    ['"who may know whom"', () => `/graph/${id('a')}/link-predictions`],
    ['"worth a look"', () => `/graph/${id('a')}/anomalies`],
    ['the edges', () => `/graph/${id('a')}/edges`],
    ['the list of people', () => '/people?pageSize=100'],
    ['a search of people for her name', () => '/people?q=Ruhani'],
    ['her page', () => `/people/${id('she')}`],
    ['the page of her second record', () => `/people/${id('she-again')}`],
    ['the page of the other man', () => `/people/${id('he')}`],
    ['the look-alikes', () => '/entity-resolution/candidates?limit=100'],
    ['one look-alike', () => `/entity-resolution/candidates/${id('pair')}`],
    ['old name links', () => `/entity-resolution/cases/${id('a')}/name-links`],
    ['the faces', () => `/faces/case/${id('a')}`],
    ['the files', () => `/evidence/cases/${id('a')}`],
    ['a paper', () => `/evidence/${id('paper')}`],
    ['the FIR paper', () => `/evidence/${id('fir')}`],
    ['the steps of a paper', () => `/evidence/${id('paper')}/timeline`],
    ['the times of a paper', () => `/evidence/${id('paper')}/times`],
    ['the opening of a paper', () => `/evidence/${id('paper')}/viewer-session`],
    ['the checks of a paper', () => `/cases/${id('a')}/evidence/${id('paper')}/checks`],
    ['the numbers of the calls', () => `/cases/${id('a')}/cdr/numbers`],
    ['who he calls most', () => `/cases/${id('a')}/cdr/top-contacts`, { target: '+919000054321' }],
    ['the first and last call', () => `/cases/${id('a')}/cdr/first-last`, { target: '+919000054321', counterparty: '+919000012345' }],
    ['numbers in common', () => `/cases/${id('a')}/cdr/common-numbers`, { targets: ['+919000054321', '+919000012345'] }],
    ['the UPI chart', () => `/cases/${id('a')}/money/upi-graph`],
    ['the trail of the money', () => `/cases/${id('a')}/money/trail`, { fromAccountId: id('his-account') }],
    ['the chats', () => `/cases/${id('a')}/threads`],
    ['a chat', () => `/threads/${id('chat')}/messages`],
    ['the journal', () => `/cases/${id('a')}/journal`],
    ['the source links', () => `/cases/${id('a')}/source-links`],
    ['the findings', () => `/cases/${id('a')}/findings`],
    ['an answer of the assistant', () => '/nl-query', { caseId: () => id('a'), question: 'Who was called?' }],
    ['what the search finds in the texts', () => `/semantic-search?caseId=${searched}&query=money`],

    ['the first page', () => '/dashboard/summary'],
    ['the map', () => '/map/incidents'],
  ];

  /** These named nobody before the mark either. They are asked because they could. */
  const NAMED_NOBODY = [
    '"worth a look"', 'the edges', 'old name links', 'the steps of a paper', 'the times of a paper', 'the first and last call', 'numbers in common', 'the trail of the money', 'the findings', 'the first page', 'the map',
  ];

  /** Ids in a body are known only when the case is there. */
  const ask = (path: () => string, body?: unknown) => call(path(), body && JSON.parse(JSON.stringify(body, (_key, value) => (typeof value === 'function' ? value() : value))));
  const namedBefore = new Set<string>();

  beforeAll(async () => {
    await people();
    await everything();
    await file('note', 'a', { originalFileName: 'note.txt', detectedMimeType: 'text/plain', firStanding: 'SAID_NOT_FIR', sha256Hash: createHash('sha256').update(said).digest('hex') });
    await db.case.create({ data: { id: searched, firNumber: searched, firYear: 2026, policeStationId: id('station'), offenseType: 'CHEATING', narrative: 'An invented case.', occurredAt: day, registeredAt: day } });
    await db.caseAssignment.create({ data: { caseId: searched, userId: id('officer'), role: 'OWNER', grantedById: id('officer') } });
    await db.personCase.create({ data: { personId: id('she'), caseId: searched, role: 'WITNESS' } });
    as('officer');
    for (const [what, path, body] of QUESTIONS) if (named((await ask(path, body)).text)) namedBefore.add(what);

    const marked = await call(`/people/links/${link('she', 'a', 'VICTIM')}/protection`, { sensitivity: 'VICTIM_SEXUAL_OFFENCE', under18: false, version: 0 });
    expect(marked.status).toBe(200);
  }, 60_000);
  afterAll(async () => { server.close(); await db.$disconnect(); });

  describe('an officer of the case, after she was marked', () => {
    for (const [what, path, body] of QUESTIONS) {
      it(`does not find her in ${what}`, async () => {
        as('officer');
        const { status, text } = await ask(path, body);
        expect(status).toBeLessThan(300);
        expect(named(text)).toBeNull();
      });
    }

    it('would have found her in all others before', () => {
      expect(QUESTIONS.map(([what]) => what).filter((what) => !namedBefore.has(what))).toEqual(NAMED_NOBODY);
    });

    it('sends her in no package, and says beforehand how many names are hidden', async () => {
      as('head', 'STATION_HEAD');
      const { status, text } = await call(`/cases/${id('a')}/export/preview`, { evidenceIds: [id('note')] });
      expect(status).toBe(200);
      const { hiddenNames, files } = JSON.parse(text).data;
      expect(hiddenNames).toBe(1);
      expect(files.find((one: { id: string }) => one.id === id('note')).start).toContain('[Protected person');
      expect(named(text)).toBeNull();
    });

    it('does not find her in the audit log', async () => {
      as('auditor', 'AUDIT_LOGGER');
      const { status, text } = await call('/audit?pageSize=100');
      expect(status).toBe(200);
      expect(text).toContain('Who called');
      expect(named(text)).toBeNull();
    });

    it('does not find her in the graph database', async () => {
      await projectCaseGraph(id('a'));
      await projectCaseGraph(id('b'));
      const she = await db.person.findUniqueOrThrow({ where: { id: id('she') } });
      await syncPersonNode(she);
      expect(graph.nodes.get(id('he'))).toMatchObject({ fullName: 'Omkar Samplekar' });
      expect(named(JSON.stringify([...graph.nodes.values()]))).toBeNull();
    });
  });
}
