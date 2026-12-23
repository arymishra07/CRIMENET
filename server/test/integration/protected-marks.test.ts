/**
 * Who may mark a person as protected, what is kept about it, when the program does it by itself, and how an officer
 * sees one name again. What the mark then hides is in `protected-names.test.ts`.
 * Needs a Postgres with the migrations applied: set PGVECTOR_TEST_URL. Use a throwaway one.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../src/generated/prisma/client.js';
import { fakeSession, serve } from '../helpers/http.js';
import { world } from './protected-marks.world.js';

const url = Bun.env.PGVECTOR_TEST_URL;

if (!url) {
  describe.skip('The mark on a protected person (set PGVECTOR_TEST_URL)', () => {
    it('runs against a real Postgres', () => {});
  });
} else {
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  const audited: Array<Record<string, any>> = [];
  const record = async (event: Record<string, any>) => void audited.push(event);
  let session = fakeSession({ id: 'nobody', role: 'INSPECTOR' });
  mock.module('../../src/lib/db.js', () => ({ default: db }));
  mock.module('../../src/lib/auth.js', () => ({ auth: { api: { getSession: async () => session } } }));
  mock.module('../../src/audit/audit.service.js', () => ({ audit: { record, recordRead: record }, logAuditAction: record }));


  const { peopleRouter } = await import('../../src/routes/people.routes.js');
  const { unmaskRouter } = await import('../../src/routes/unmask.routes.js');
  const { caseRouter } = await import('../../src/routes/case.routes.js');
  const { generateWatchList } = await import('../../src/money/watch-list.service.js');
  const { linkEntitiesStep } = await import('../../src/inngest/steps/link-entities.step.js');
  const { mergePeople, unmergePeople } = await import('../../src/entity-resolution/merge.service.js');
  const server = serve([['/api/people', peopleRouter], ['/api/unmask', unmaskRouter], ['/api/cases', caseRouter]]);

  const { id, link, file, person, newCase, people } = world(db, `marked${Date.now()}`);
  const as = (name: string, role = 'INSPECTOR', signIn = 'one') => {
    session = fakeSession({ id: id(name), role, policeStationId: id(name === 'outsider' ? 'elsewhere' : 'station') });
    session.session.id = `${id(name)}-${signIn}`;
  };
  async function call(path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST') {
    const res = await fetch(`${server.url}/api${path}`, body === undefined ? {} : { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const text = await res.text();
    return { status: res.status, text, body: JSON.parse(text) as any };
  }

  const VICTIM = { sensitivity: 'VICTIM_SEXUAL_OFFENCE', under18: false };
  const NOTHING = { sensitivity: 'NONE', under18: false };
  const WHY = 'Entered for the wrong person';
  const see = async (linkId: string) => (await call(`/people/links/${linkId}/protection`)).body.data;
  const mark = (linkId: string, to: object, version: number, reason?: string) => call(`/people/links/${linkId}/protection`, { ...to, version, ...(reason && { reason }) });
  const rowsOf = async (name: string, caseName: string) => (await db.personCase.findMany({ where: { personId: id(name), caseId: id(caseName) }, orderBy: { role: 'asc' } })).map((row) => [row.role, row.sensitivity]);
  const minor = async (name: string) => (await db.person.findUniqueOrThrow({ where: { id: id(name) } })).isMinor;
  const sections: Record<string, string> = {};
  const withSections = (caseName: string, codes: string[]) => call(`/cases/${id(caseName)}`, { offenceSectionIds: codes.map((code) => sections[code]) }, 'PATCH');

  let papers = 0;
  /** A paper of the case that names these people, read and linked the way an upload is. */
  async function paper(caseName: string, named: Record<string, 'victim' | 'witness' | 'person'>) {
    const evidenceFileId = await file(`read-${++papers}`, caseName);
    await db.extractedEntity.createMany({ data: Object.entries(named).map(([text, label], n) => ({ evidenceFileId, label, text, normalized: text, start: n * 40, end: n * 40 + text.length, source: 'test' })) });
    await linkEntitiesStep({ evidenceFileId, caseId: id(caseName) });
    return evidenceFileId;
  }
  const linked = (caseName: string, fullName: string) => db.personCase.findFirstOrThrow({ where: { caseId: id(caseName), person: { fullName } }, include: { person: true }, orderBy: { role: 'asc' } });

  beforeAll(async () => {
    await people();
    for (const [code, act] of [['BNS_64', 'BNS'], ['BNS_303', 'BNS'], ['POCSO_4', 'SPECIAL']] as const) {
      sections[code] = (await db.offenceSection.create({ data: { code: `${code}-${id('section')}`, act, title: `Section ${code}` } })).id;
    }
  });
  beforeEach(() => { audited.length = 0; as('officer'); });
  afterAll(async () => { server.close(); await db.$disconnect(); });

  describe('an officer marks a person', () => {
    beforeAll(async () => {
      await newCase('a');
      await newCase('b');
      await person('she', 'a', 'Ruhani Testwala', ['VICTIM', 'WITNESS']);
      await db.personCase.create({ data: { id: link('she', 'b', 'WITNESS'), personId: id('she'), caseId: id('b'), role: 'WITNESS' } });
    });
    const her = link('she', 'a', 'VICTIM');

    it('is one decision for every part she has in the case, and is kept with who, when, from and to', async () => {
      expect(await see(her)).toMatchObject({ ...NOTHING, version: 0, mayChange: true, mayTakeAway: true, elsewhere: false, history: [] });
      const { status, body } = await mark(her, VICTIM, 0);
      expect(status).toBe(200);
      expect(body.data).toMatchObject({ ...VICTIM, version: 1, history: [{ from: NOTHING, to: VICTIM, by: 'Test officer', origin: 'OFFICER', reason: null }] });
      expect(await rowsOf('she', 'a')).toEqual([['VICTIM', 'VICTIM_SEXUAL_OFFENCE'], ['WITNESS', 'VICTIM_SEXUAL_OFFENCE']]);
      // The other entry of the same person shows the same decision. The other case keeps its own.
      expect(await see(link('she', 'a', 'WITNESS'))).toMatchObject({ ...VICTIM, version: 1 });
      expect(await see(link('she', 'b', 'WITNESS'))).toMatchObject({ ...NOTHING, elsewhere: true, history: [] });
      expect(audited.filter((entry) => entry.resourceType === 'person-protection' && entry.action === 'WRITE')).toEqual([
        expect.objectContaining({ userId: id('officer'), caseId: id('a'), resourceId: id('she'), before: NOTHING, after: VICTIM, outcome: 'SUCCESS' }),
      ]);
      expect(JSON.stringify(audited)).not.toContain('Ruhani');
      expect(await db.outboxEvent.count({ where: { payload: { path: ['caseId'], equals: id('b') } } })).toBeGreaterThan(0);
    });

    it('is refused to a reader of the case and to everybody outside it', async () => {
      as('analyst', 'ANALYST');
      expect(await see(her)).toMatchObject({ mayChange: false, mayTakeAway: false });
      expect((await mark(her, NOTHING, 1, WHY)).status).toBe(403);
      as('outsider');
      expect((await call(`/people/links/${her}/protection`)).status).toBe(403);
      expect((await mark(her, NOTHING, 1, WHY)).status).toBe(403);
      as('officer');
      expect((await mark('nobody', VICTIM, 0)).status).toBe(404);
      expect(await rowsOf('she', 'a')).toContainEqual(['VICTIM', 'VICTIM_SEXUAL_OFFENCE']);
    });

    it('needs a reason and a fresh code to take it away or to put another kind in its place', async () => {
      const child = { sensitivity: 'CHILD_VICTIM_WITNESS', under18: false };
      for (const lower of [NOTHING, child]) {
        expect((await mark(her, lower, 1)).status).toBe(400);
        expect((await mark(her, lower, 1, '   short    ')).status).toBe(400);
      }
      session.session.twoFactorVerifiedAt = new Date(Date.now() - 3_600_000);
      const stale = await mark(her, NOTHING, 1, WHY);
      expect([stale.status, stale.body.error]).toEqual([403, 'STEP_UP_REQUIRED']);
      expect((await see(her)).version).toBe(1);

      as('officer');
      // Her name in the reason would undo the mark for every reader of the history.
      expect((await mark(her, child, 1, 'Ruhani is a child, says the school')).body.data.history[0]).toMatchObject({ to: child, reason: '[Protected person 1] is a child, says the school' });
      expect((await mark(her, NOTHING, 2, WHY)).body.data).toMatchObject({ ...NOTHING, version: 3 });
      expect(await rowsOf('she', 'a')).toEqual([['VICTIM', 'NONE'], ['WITNESS', 'NONE']]);
    });

    it('says so when somebody else has decided in the meantime, and never keeps two decisions as one', async () => {
      expect((await mark(her, VICTIM, 0)).status).toBe(409);
      const both = await Promise.all([mark(her, VICTIM, 3), mark(her, { sensitivity: 'CHILD_IN_CONFLICT', under18: true }, 3)]);
      expect(both.map((one) => one.status).sort()).toEqual([200, 409]);
      expect((await see(her)).version).toBe(4);
      expect(new Set((await rowsOf('she', 'a')).map(([, kind]) => kind)).size).toBe(1);
    });

    it('counts under 18 in every case, until each case that said so takes it back', async () => {
      await person('boy', 'a', 'Bunty Samplekar', ['WITNESS']);
      await db.personCase.create({ data: { id: link('boy', 'b', 'WITNESS'), personId: id('boy'), caseId: id('b'), role: 'WITNESS' } });
      const [here, there] = [link('boy', 'a', 'WITNESS'), link('boy', 'b', 'WITNESS')];
      await mark(here, { sensitivity: 'NONE', under18: true }, 0);
      expect(await see(there)).toMatchObject({ under18: true, elsewhere: true, history: [], version: 1 });
      expect((await mark(there, { sensitivity: 'CHILD_VICTIM_WITNESS', under18: true }, 1)).status).toBe(200);
      // The officer of the other case has said it as well.
      expect((await mark(here, NOTHING, 2, WHY)).body.data).toMatchObject({ under18: true, elsewhere: true, version: 3 });
      expect(await minor('boy')).toBe(true);
      expect((await mark(there, { sensitivity: 'CHILD_VICTIM_WITNESS', under18: false }, 3, WHY)).status).toBe(200);
      expect(await minor('boy')).toBe(false);
      expect(await rowsOf('boy', 'b')).toEqual([['WITNESS', 'CHILD_VICTIM_WITNESS']]);
    });

    it('is counted on the case page, and an edited narrative does not keep the stand-in for a name', async () => {
      const page = (await call(`/cases/${id('a')}/overview`)).body.data;
      // She here, the boy in the other case: both names are hidden on this page.
      expect(page.people.protectedCount).toBe(2);
      expect(page.people.items.map((one: any) => [one.name, one.mark?.sensitivity ?? null])).toContainEqual([null, null]);
      expect((await call(`/cases/${id('a')}`, { narrative: 'It was [Protected person 1] who called.' }, 'PATCH')).status).toBe(400);
    });
  });

  describe('the program protects by itself', () => {
    it('a victim, at once, when a paper of a case with a sexual offence names one, and nobody else', async () => {
      await newCase('c');
      expect((await withSections('c', ['BNS_303', 'BNS_64'])).status).toBe(200);
      audited.length = 0;
      await paper('c', { 'Tanvi Samplekar': 'victim', 'Gopal Testwala': 'witness' });
      const [her, him] = [await linked('c', 'Tanvi Samplekar'), await linked('c', 'Gopal Testwala')];
      expect([her.sensitivity, her.person.isMinor]).toEqual(['VICTIM_SEXUAL_OFFENCE', false]);
      expect([him.sensitivity, him.person.isMinor]).toEqual(['NONE', false]);
      expect((await see(her.id)).history).toEqual([expect.objectContaining({ origin: 'PROGRAM', by: null, reason: null, sections: [`BNS_64-${id('section')}`] })]);
      expect(audited).toContainEqual(expect.objectContaining({ actorType: 'SYSTEM', resourceType: 'person-protection', resourceId: her.personId, caseId: id('c') }));
    });

    it('nobody in a case without such a section', async () => {
      await newCase('d');
      await withSections('d', ['BNS_303']);
      await paper('d', { 'Tanvi Samplekar': 'victim' });
      expect((await linked('d', 'Tanvi Samplekar')).sensitivity).toBe('NONE');
    });

    it('the victims a case has already, when such a section is added later; taking the section out changes nothing', async () => {
      expect((await withSections('d', ['BNS_303', 'BNS_64'])).status).toBe(200);
      expect((await linked('d', 'Tanvi Samplekar')).sensitivity).toBe('VICTIM_SEXUAL_OFFENCE');
      await withSections('d', ['BNS_303']);
      expect((await linked('d', 'Tanvi Samplekar')).sensitivity).toBe('VICTIM_SEXUAL_OFFENCE');
      expect((await withSections('d', ['BNS_303', 'BNS_64'])).status).toBe(200);
      expect((await see((await linked('d', 'Tanvi Samplekar')).id)).version).toBe(1);
    });

    it('does not overrule an officer who took it back when a paper is read again, unless another such section is added', async () => {
      const her = await linked('d', 'Tanvi Samplekar');
      expect((await mark(her.id, NOTHING, 1, WHY)).status).toBe(200);
      const { evidenceFileId } = await db.personNameReading.findFirstOrThrow({ where: { personId: her.personId } });
      await linkEntitiesStep({ evidenceFileId, caseId: id('d') });
      await withSections('d', ['BNS_64']);
      expect((await linked('d', 'Tanvi Samplekar')).sensitivity).toBe('NONE');
      await withSections('d', ['BNS_64', 'POCSO_4']);
      expect((await linked('d', 'Tanvi Samplekar')).sensitivity).toBe('VICTIM_SEXUAL_OFFENCE');
    });

    it('the victims of cases that were there before, once, and only when asked twice', async () => {
      await newCase('old', { offenceSectionId: sections.BNS_64 });
      await person('known', 'old', 'Meher Samplekar', ['VICTIM']);
      const { protectKnownVictims } = await import('../../scripts/protect-victims.js');
      expect(await protectKnownVictims(false)).toEqual({ cases: 1, people: 1 });
      expect(await rowsOf('known', 'old')).toEqual([['VICTIM', 'NONE']]);
      expect(await protectKnownVictims(true)).toEqual({ cases: 1, people: 1 });
      expect(await rowsOf('known', 'old')).toEqual([['VICTIM', 'VICTIM_SEXUAL_OFFENCE']]);
      expect(await protectKnownVictims(true)).toEqual({ cases: 0, people: 0 });
    });

    it('keeps the mark when a later paper gives the person another part', async () => {
      await newCase('e');
      const evidenceFileId = await paper('e', { 'Leela Testwala': 'witness' });
      const witness = await linked('e', 'Leela Testwala');
      await mark(witness.id, { sensitivity: 'CHILD_VICTIM_WITNESS', under18: true }, 0);
      // The paper is read again, better.
      await db.extractedEntity.updateMany({ where: { evidenceFileId }, data: { label: 'victim' } });
      await linkEntitiesStep({ evidenceFileId, caseId: id('e') });
      const rows = await db.personCase.findMany({ where: { caseId: id('e') }, orderBy: { role: 'asc' } });
      expect(rows.map((row) => [row.personId, row.role, row.sensitivity])).toEqual(['VICTIM', 'WITNESS'].map((role) => [witness.personId, role, 'CHILD_VICTIM_WITNESS']));
    });
  });

  describe('an officer sees one name again', () => {
    beforeAll(async () => {
      await newCase('f');
      await person('hers', 'f', 'Aarohi Testwala', ['VICTIM']);
      await db.caseAssignment.create({ data: { caseId: id('f'), userId: id('second'), role: 'CO_INVESTIGATOR', grantedById: id('officer') } });
      as('officer');
      await mark(link('hers', 'f', 'VICTIM'), VICTIM, 0);
    });
    const entry = link('hers', 'f', 'VICTIM');
    const nameOnThePage = async () => (await call(`/cases/${id('f')}/overview`)).body.data.people.items[0].name;
    const open = (body: object = {}) => call('/unmask', { personCaseId: entry, reason: 'To send her the summons', ...body });

    it('with a reason, until they sign out, and nobody else does', async () => {
      const hidden = await nameOnThePage();
      expect(hidden).toBeNull();
      expect((await open({ reason: 'because' })).status).toBe(400);
      expect(await nameOnThePage()).toBe(hidden);

      expect((await open()).status).toBe(200);
      expect(await nameOnThePage()).toBe('Aarohi Testwala');
      expect((await call(`/people/${id('hers')}`)).body.data.fullName).toBe('Aarohi Testwala');
      expect(audited).toContainEqual(expect.objectContaining({ userId: id('officer'), caseId: id('f') }));

      as('officer', 'INSPECTOR', 'two');
      expect(await nameOnThePage()).toBe(hidden);
      as('second');
      expect(await nameOnThePage()).toBe(hidden);
    });

    it('not without the right, and no longer once they are off the case', async () => {
      as('analyst', 'ANALYST');
      expect((await open()).status).toBe(403);
      as('second');
      expect((await open()).status).toBe(200);
      expect(await nameOnThePage()).toBe('Aarohi Testwala');
      await db.caseAssignment.updateMany({ where: { caseId: id('f'), userId: id('second') }, data: { role: 'VIEWER' } });
      expect(await nameOnThePage()).toBeNull();
    });

    it('asks for a fresh code', async () => {
      session.session.twoFactorVerifiedAt = new Date(Date.now() - 3_600_000);
      expect((await open()).body.error).toBe('STEP_UP_REQUIRED');
    });
  });

  describe('what else has to hold', () => {
    it('undoing a merge keeps a mark that was set after it', async () => {
      await newCase('g');
      await person('first', 'g', 'Kavya Testwala', ['WITNESS']);
      await person('twin', 'g', 'Kavya T.', ['WITNESS']);
      const moved = await db.$transaction((tx) => mergePeople(tx, id('twin'), id('first'), id('no-pair')));
      expect((await mark(link('first', 'g', 'WITNESS'), { sensitivity: 'CHILD_VICTIM_WITNESS', under18: true }, 0)).status).toBe(200);
      await db.$transaction((tx) => unmergePeople(tx, id('twin'), id('first'), moved));
      expect(await rowsOf('first', 'g')).toEqual([['WITNESS', 'CHILD_VICTIM_WITNESS']]);
      expect(await rowsOf('twin', 'g')).toEqual([['WITNESS', 'CHILD_VICTIM_WITNESS']]);
      expect([await minor('first'), await minor('twin')]).toEqual([true, true]);
    });

    it('no letter to a bank carries the account of a protected person', async () => {
      const paperId = await file('statement', 'g');
      await db.bankAccount.create({ data: { id: id('hers'), accountNumber: '998800112233', bankName: 'Sample Bank', ifsc: id('ifsc'), holderName: 'KAVYA TESTWALA' } });
      await db.ownership.create({ data: { personId: id('first'), assetType: 'BANK_ACCOUNT', bankAccountId: id('hers'), sourceEvidenceId: paperId, confirmed: true } });
      await db.transaction.create({ data: { caseId: id('g'), fromAccountId: id('hers'), amount: 1, rawRowHash: id('row'), occurredAt: new Date(), sourceEvidenceId: paperId } });
      const refused = await generateWatchList(id('g'), [id('hers')], 'Test head').catch((error: { statusCode: number; message: string }) => error) as { statusCode: number; message: string };
      expect(refused.statusCode).toBe(409);
      expect(refused.message).not.toMatch(/kavya|998800112233/i);
    });

    it('the database keeps every step and refuses one that is not whole', async () => {
      const refusal = async (work: Promise<unknown>) => work.then(() => null, (error: Error) => /person_protection_mark_(?!no_)\w+|append-only/.exec(JSON.stringify(error))?.[0] ?? error.message);
      const step = { caseId: id('g'), personId: id('first'), number: 9, sensitivityFrom: 'NONE', sensitivityTo: 'CHILD_IN_CONFLICT', under18From: false, under18To: false, origin: 'OFFICER', officerId: id('officer'), sections: [] as string[] } as const;
      const add = (over: object) => refusal(db.personProtectionMark.create({ data: { ...step, ...over } as never }));
      expect(await add({ sensitivityTo: 'NONE' })).toBe('person_protection_mark_changes_something');
      expect(await add({ officerId: null })).toBe('person_protection_mark_names_who');
      expect(await add({ origin: 'PROGRAM', officerId: null })).toBe('person_protection_mark_program_only_adds');
      expect(await add({ sensitivityFrom: 'CHILD_IN_CONFLICT', sensitivityTo: 'NONE', reason: 'short' })).toBe('person_protection_mark_lowered_with_reason');
      expect(await add({ under18From: true })).toBe('person_protection_mark_lowered_with_reason');
      expect(await refusal(db.personProtectionMark.updateMany({ where: { caseId: id('g') }, data: { reason: 'Something else' } }))).toBe('append-only');
      expect(await refusal(db.personProtectionMark.deleteMany({ where: { caseId: id('g') } }))).toBe('append-only');
      expect(await db.personProtectionMark.count({ where: { caseId: id('g') } })).toBe(1);
    });
  });
}
