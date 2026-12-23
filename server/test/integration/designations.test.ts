/** Needs a Postgres with the migrations applied: set PGVECTOR_TEST_URL. Its own rows are removed at the end. */
import { afterAll, beforeEach, describe, expect, it } from 'bun:test';
import { createHash } from 'node:crypto';
import type { CaseAssignmentRole, Prisma, Role } from '../../src/generated/prisma/client.js';
import { serve } from '../helpers/http.js';
import { reviewScenario } from './review.scenario.js';

const url = Bun.env.PGVECTOR_TEST_URL;

if (!url) {
  describe.skip('The designations of D-121 (set PGVECTOR_TEST_URL)', () => {
    it('runs against a real Postgres', () => {});
  });
} else {
  const { db, audited, store, tag, officer: sup, second: head, viewer: third, stranger: fourth, caseA, as, call, paper } = await reviewScenario(url, 'designation');
  const { evidenceRouter } = await import('../../src/routes/evidence.routes.js');
  const { evidenceChecksRouter } = await import('../../src/routes/evidence-checks.routes.js');
  const { uploadsRouter } = await import('../../src/routes/uploads.routes.js');
  const { caseReleaseRouter, releasedPackageRouter } = await import('../../src/routes/release.routes.js');
  const { stationRouter } = await import('../../src/routes/station.routes.js');
  const { caseRouter } = await import('../../src/routes/case.routes.js');
  const { caseFirRouter } = await import('../../src/routes/fir.routes.js');

  const own = serve([['/api/evidence', evidenceRouter], ['/api/evidence', evidenceChecksRouter], ['/api/uploads', uploadsRouter], ['/api/cases', caseReleaseRouter], ['/api/released-packages', releasedPackageRouter], ['/api/station', stationRouter], ['/api/cases', caseFirRouter], ['/api/cases', caseRouter]]);

  const station = `${tag}-station`;
  const sha = (text: string) => createHash('sha256').update(text).digest('hex');
  const soon = () => new Date(Date.now() + 86_400_000);
  /** The account as it stands in the database, and signed in with that. */
  async function be(id: string, role: Role) {
    await db.user.update({ where: { id }, data: { role, banned: false, banReason: null } });
    as(id, role);
  }
  async function at(path: string, body?: object | FormData, method = body ? 'POST' : 'GET') {
    const form = body instanceof FormData;
    const res = await fetch(`${own.url}/api${path}`, { method, ...(body ? { body: form ? body : JSON.stringify(body), headers: form ? {} : { 'content-type': 'application/json' } } : {}) });
    const bytes = Buffer.from(await res.arrayBuffer());
    return { status: res.status, bytes, body: (res.headers.get('content-type') ?? '').includes('json') ? JSON.parse(bytes.toString()) as any : null };
  }
  /** The rule the database names when it refuses. */
  const refusedBy = async (work: Promise<unknown>) => {
    try {
      await work;
      return null;
    } catch (error) {
      return /(?:emergency_block|package_release|expert_opinion|upload_receipt|handed_in)_[a-z_]+/.exec(`${JSON.stringify(error)} ${(error as Error).message}`)?.[0] ?? (error as { code?: string }).code ?? String(error);
    }
  };
  const inOrder = (answers: Array<{ status: number }>) => answers.map(({ status }) => status).sort();
  const askExport = async () => (await call(`/cases/${caseA}/export`, { filters: { evidenceIds: [await paper('invoice-kt-204')] }, reason: 'Asked for by the court' })).body.data.id as string;
  const approve = (id: string) => call(`/cases/${caseA}/export/${id}/approve`, {});

  const assign = (userId: string, role: CaseAssignmentRole) => db.caseAssignment.upsert({
    where: { caseId_userId: { caseId: caseA, userId } }, update: { role, revokedAt: null }, create: { caseId: caseA, userId, role, grantedById: sup },
  });

  afterAll(async () => {
    own.close();
    await db.outboxEvent.deleteMany({ where: { payload: { path: ['caseId'], equals: caseA } } });
  });
  beforeEach(async () => {
    await db.case.update({ where: { id: caseA }, data: { classification: 'SENSITIVE' } });
    await db.caseAssignment.updateMany({ where: { caseId: caseA, userId: { in: [third, fourth] } }, data: { revokedAt: new Date() } });
    await be(third, 'INSPECTOR');
    await be(fourth, 'INSPECTOR');
    await be(head, 'STATION_HEAD');
    await be(sup, 'SUPERVISOR');
  });

  describe('an approval, on Postgres', () => {
    it('waits for the head when the supervisor asked, and is given once when two lead officers press at once', async () => {
      const id = await askExport();
      expect((await approve(id)).status).toBe(403);
      await be(third, 'SUPERVISOR');
      const answers = [approve(id)];
      as(head, 'STATION_HEAD');
      answers.push(approve(id));
      expect(inOrder(await Promise.all(answers))).toEqual([200, 409]);
      expect((await db.caseExport.findUniqueOrThrow({ where: { id } })).approvedById).toBeOneOf([third, head]);
    });

    it('is refused when the designation was changed or the account blocked after the page was opened', async () => {
      const id = await askExport();
      as(head, 'STATION_HEAD');
      await db.user.update({ where: { id: head }, data: { role: 'ANALYST' } });
      expect((await approve(id)).status).toBe(403);
      await db.user.update({ where: { id: head }, data: { role: 'STATION_HEAD', banned: true } });
      expect((await approve(id)).status).toBe(403);
      expect((await db.caseExport.findUniqueOrThrow({ where: { id } })).status).toBe('AWAITING_APPROVAL');
    });

    it('names who could give it', async () => {
      expect((await at(`/cases/${caseA}/approvers`)).body.data).toEqual([{ name: 'Test second', role: 'STATION_HEAD' }]);
      await db.user.update({ where: { id: head }, data: { role: 'INSPECTOR' } });
      expect((await at(`/cases/${caseA}/approvers`)).body.data).toEqual([]);
    });
  });

  describe('an account that only uploads, on Postgres', () => {
    const file = (text: string) => { const form = new FormData(); form.append('file', new Blob([text], { type: 'text/plain' }), 'note.txt'); return form; };

    it('hands a file in, has a receipt, and reaches neither the file nor the case', async () => {
      await assign(third, 'UPLOAD_ONLY');
      await be(third, 'UPLOADER');
      const text = `invented note ${tag}`;
      expect((await at(`/evidence/cases/${caseA}`, file(text))).body.data).toMatchObject({ results: [], receipts: [{ fileName: 'note.txt', sha256: sha(text), sizeBytes: text.length }] });
      expect((await at(`/evidence/cases/${caseA}`, file(text))).body.data.receipts).toHaveLength(1);
      expect((await at('/uploads/cases')).body.data).toEqual([{ id: caseA, caseNumber: `${tag}/2026` }]);
      expect((await at('/uploads/receipts')).body.data).toHaveLength(2);
      const { id } = await db.evidenceFile.findFirstOrThrow({ where: { caseId: caseA, sha256Hash: sha(text) } });
      for (const path of [`/evidence/${id}`, `/evidence/${id}/download-working-copy`, `/evidence/${id}/viewer-session`, `/evidence/${id}/tile/1`, `/evidence/${id}/timeline`, `/evidence/${id}/opinions`, `/evidence/cases/${caseA}`, '/cases', `/cases/${caseA}`, `/cases/${caseA}/approvers`, `/cases/${caseA}/releases`]) expect([path, (await at(path)).status]).toEqual([path, 403]);
      // The same assignment in the hands of another designation opens nothing either.
      await be(third, 'INSPECTOR');
      expect((await at(`/cases/${caseA}`)).status).toBeOneOf([403, 404]);
      expect((await at('/cases')).body.data).toMatchObject({ data: [], total: 0 });
      expect((await at(`/evidence/cases/${caseA}`)).status).toBeOneOf([403, 404]);

      const [receipt] = await db.uploadReceipt.findMany({ where: { uploadedById: third } });
      expect(await refusedBy(db.uploadReceipt.update({ where: { id: receipt!.id }, data: { fileName: 'other.txt' } }))).toBe('handed_in_records_stay');
      expect(await refusedBy(db.uploadReceipt.delete({ where: { id: receipt!.id } }))).toBe('handed_in_records_stay');
    });
  });

  describe('"Is this an FIR?" from an account that only uploads, on Postgres', () => {
    const NAMES = ['one', 'two', 'three'];
    const text = (name: string) => `%PDF-1.7\n${tag} ${name}`;
    /** Each with what is said ahead of it. */
    const papers = (...files: Array<[name: string, says?: string, more?: Record<string, string>]>) => {
      const form = new FormData();
      for (const [name, says, more = {}] of files) {
        if (says) form.append('firAnswer', says);
        for (const [field, value] of Object.entries(more)) form.append(field, value);
        form.append('file', new Blob([text(name)], { type: 'application/pdf' }), `${name}.pdf`);
      }
      return at(`/evidence/cases/${caseA}`, form);
    };
    const row = (name: string) => db.evidenceFile.findFirstOrThrow({ where: { caseId: caseA, sha256Hash: sha(text(name)) } });
    const panel = async (id: string) => {
      const { current, others, asked } = (await at(`/cases/${caseA}/fir`)).body.data;
      return { isFir: [current, ...others].some((file: any) => file?.id === id), asked: asked.find((file: any) => file.id === id) };
    };
    const decide = (id: string, answer: string, answersSeen: number, more: object = {}) => at(`/cases/${caseA}/fir/answers`, { evidenceFileId: id, answer, answersSeen, ...more });
    beforeEach(async () => {
      await assign(third, 'UPLOAD_ONLY');
      await be(third, 'UPLOADER');
    });

    it('is on record with the file, counts as from any uploader, and opens nothing', async () => {
      const sent = await papers(['one', 'NOT_FIR'], ['two']);
      expect(sent.status).toBe(202);
      // Each receipt is written when its file is stored, so either can be the first.
      sent.body.data.receipts.sort((a: { fileName: string }, b: { fileName: string }) => a.fileName.localeCompare(b.fileName));
      expect(sent.body.data).toMatchObject({ results: [], receipts: NAMES.slice(0, 2).map((name) => ({ fileName: `${name}.pdf`, sha256: sha(text(name)) })) });
      const [one, two] = [await row('one'), await row('two')];
      expect([one, two]).toMatchObject([{ sourceType: null, firStanding: 'SAID_NOT_FIR' }, { sourceType: null, firStanding: null }]);
      expect(await db.firAnswer.findMany({ where: { evidenceFileId: { in: [one.id, two.id] } } })).toMatchObject([{ evidenceFileId: one.id, answer: 'NOT_FIR', atUpload: true, answeredById: third }]);
      expect(JSON.stringify(sent.body)).not.toMatch(new RegExp([one.id, two.id, 'sourceType', 'firNote', 'duplicate'].join('|')));
      for (const path of [`/cases/${caseA}/fir`, `/evidence/${one.id}`]) expect((await at(path)).status).toBe(403);
      // The answer is given with the file. Afterwards it is the officers who answer.
      expect((await decide(one.id, 'THIS_CASE', 1, { reason: 'I was wrong' })).status).toBe(403);
      expect((await at(`/cases/${caseA}/fir`, { evidenceFileId: one.id, reason: 'It is the FIR' })).status).toBe(403);
    });

    it('changes nothing about a file the case holds already, and an officer is asked', async () => {
      as(sup, 'SUPERVISOR');
      expect((await papers(['three', 'NOT_FIR'])).body.data.results).toHaveLength(1);
      const before = await row('three');
      as(third, 'UPLOADER');
      const sent = await papers(['three', 'THIS_CASE']);
      expect(sent.body.data).toMatchObject({ results: [], receipts: [{ fileName: 'three.pdf' }] });
      expect(JSON.stringify(sent.body)).not.toContain('already');
      const after = await row('three');
      expect([after.sourceType, after.firStanding]).toEqual([before.sourceType, before.firStanding]);
      expect(await db.firAnswer.findMany({ where: { evidenceFileId: before.id }, orderBy: { number: 'asc' } })).toMatchObject([{ answer: 'NOT_FIR', answeredById: sup }, { answer: 'THIS_CASE', answeredById: third, typeAfter: before.sourceType }]);

      as(sup, 'SUPERVISOR');
      expect(await panel(before.id)).toMatchObject({ isFir: false, asked: { question: 'DISAGREES' } });
      expect((await decide(before.id, 'NOT_FIR', 2)).status).toBe(400);
      expect((await decide(before.id, 'NOT_FIR', 2, { reason: 'It is a bill, I read it' })).status).toBe(201);
      expect((await panel(before.id)).asked?.question ?? null).toBeNull();
    });

    it('is all that may be said', async () => {
      const count = () => db.evidenceFile.count({ where: { caseId: caseA } });
      const before = await count();
      for (const [field, value] of [['sourceType', 'CDR'], ['collection', '{"source":"a stick"}'], ['newVersionOf', 'x']] as const) {
        const { status, body } = await papers(['four', 'NOT_FIR', { [field]: value }]);
        expect([field, status, body.message]).toEqual([field, 400, expect.stringContaining('say whether it is an FIR, and nothing else')]);
      }
      const unknown = await papers(['four', 'MAYBE']);
      expect([unknown.status, unknown.body.message]).toEqual([400, expect.stringContaining('Say whether the file is an FIR')]);
      expect(await count()).toBe(before);
    });
  });

  describe('a release to a prosecutor, on Postgres', () => {
    it('is opened by the one it names until it is withdrawn, once', async () => {
      const exportId = await askExport();
      as(head, 'STATION_HEAD');
      expect((await approve(exportId)).status).toBe(200);
      await be(third, 'PROSECUTOR');
      await be(fourth, 'PROSECUTOR');
      as(head, 'STATION_HEAD');
      const made = await at(`/cases/${caseA}/export/${exportId}/releases`, { prosecutorId: third, until: soon().toISOString(), reason: 'For the charge sheet' });
      expect(made.status).toBe(201);
      const id = made.body.data.id as string;

      as(third, 'PROSECUTOR');
      expect((await at('/released-packages')).body.data).toMatchObject([{ id, caseNumber: `${tag}/2026`, releasedBy: 'Test second', canOpen: true }]);
      const opened = await at(`/released-packages/${id}/download`);
      expect([opened.status, createHash('sha256').update(opened.bytes).digest('hex')]).toEqual([200, (await db.packageRelease.findUniqueOrThrow({ where: { id } })).packageSha256]);
      expect(audited).toContainEqual(expect.objectContaining({ userId: third, caseId: caseA, resourceId: id, metadata: expect.objectContaining({ step: 'opened by the prosecutor' }) }));
      as(fourth, 'PROSECUTOR');
      expect((await at('/released-packages')).body.data).toEqual([]);
      expect((await at(`/released-packages/${id}/download`)).status).toBe(404);

      // What was released is not changed: not its end, not whom it is for, and not the stored bytes.
      for (const data of [{ expiresAt: soon() }, { releasedToId: fourth }, { packageSha256: 'a'.repeat(64) }]) expect(await refusedBy(db.packageRelease.update({ where: { id }, data }))).toBe('package_release_only_ends');
      expect(await refusedBy(db.packageRelease.delete({ where: { id } }))).toBe('package_release_only_ends');
      const { storageKey } = await db.caseExport.findUniqueOrThrow({ where: { id: exportId } });
      const bytes = store.get(storageKey!)!;
      store.set(storageKey!, Buffer.from('something else'));
      as(third, 'PROSECUTOR');
      expect((await at(`/released-packages/${id}/download`)).status).toBe(409);
      store.set(storageKey!, bytes);

      as(sup, 'SUPERVISOR');
      const withdraw = () => at(`/cases/${caseA}/releases/${id}/withdraw`, { reason: 'Sent to the wrong person' });
      expect(inOrder(await Promise.all([withdraw(), withdraw()]))).toEqual([200, 409]);
      as(third, 'PROSECUTOR');
      expect((await at(`/released-packages/${id}/download`)).status).toBe(409);
      expect((await at('/released-packages')).body.data).toEqual([]);
    });

    it('is refused by the database without an end, a reason, a fingerprint, or to the one who releases', async () => {
      const { id: exportId } = await db.caseExport.create({ data: { caseId: caseA, exportedById: sup, status: 'PENDING' } });
      const row = { caseId: caseA, exportId, packageSha256: 'b'.repeat(64), releasedToId: third, releasedById: head, reason: 'For the court', expiresAt: soon() };
      const release = (data: Partial<Prisma.PackageReleaseUncheckedCreateInput>) => refusedBy(db.packageRelease.create({ data: { ...row, ...data } }));
      expect(await release({ expiresAt: new Date(0) })).toBe('package_release_ends');
      expect(await release({ reason: ' ' })).toBe('package_release_says_why');
      expect(await release({ packageSha256: 'B'.repeat(64) })).toBe('package_release_fingerprint');
      expect(await release({ releasedToId: head })).toBe('package_release_to_somebody_else');
      expect(await release({ withdrawnAt: new Date() })).toBe('package_release_withdrawn_whole');
    });
  });

  describe('the sign-in security of a station, on Postgres', () => {
    const block = () => at(`/station/sign-in/${fourth}/block`, { reason: 'The phone was stolen today' });

    it('blocks once when pressed twice, ends the sessions, and is lifted by somebody else', async () => {
      await db.session.create({ data: { token: `${tag}-t`, userId: fourth, expiresAt: soon() } });
      await be(third, 'CYBER_SECURITY_HEAD');
      const seen = async () => (await at('/station/sign-in')).body.data.find((one: any) => one.id === fourth);
      expect(await seen()).toMatchObject({ role: 'INSPECTOR', suspended: false, openSessions: 1, block: null });
      expect(inOrder(await Promise.all([block(), block()]))).toEqual([200, 409]);
      expect(await seen()).toMatchObject({ suspended: true, openSessions: 0, block: { reason: 'The phone was stolen today', blockedBy: 'Test viewer' } });
      const lift = () => at(`/station/sign-in/${fourth}/lift-block`, { reason: 'The phone was found again' });
      expect((await lift()).status).toBe(403);
      const { id } = await db.emergencyBlock.findFirstOrThrow({ where: { userId: fourth } });
      const ended = { liftedAt: new Date(), liftedReason: 'x' };
      expect(await refusedBy(db.emergencyBlock.update({ where: { id }, data: { ...ended, liftedById: third } }))).toBe('emergency_block_lifted_by_somebody_else');
      expect(await refusedBy(db.emergencyBlock.update({ where: { id }, data: { reason: 'another' } }))).toBe('emergency_block_only_ends');
      expect(await refusedBy(db.emergencyBlock.delete({ where: { id } }))).toBe('emergency_block_only_ends');
      as(head, 'STATION_HEAD');
      expect(inOrder(await Promise.all([lift(), lift()]))).toEqual([200, 409]);
      expect(await db.user.findUniqueOrThrow({ where: { id: fourth }, select: { banned: true, banReason: true } })).toEqual({ banned: false, banReason: null });
      expect(await refusedBy(db.emergencyBlock.update({ where: { id }, data: { liftedReason: 'another' } }))).toBe('emergency_block_only_ends');
    });

    it('has a log without the case, the file or a typed reason', async () => {
      await be(third, 'CYBER_SECURITY_HEAD');
      const entry = { actorType: 'USER' as const, outcome: 'SUCCESS' as const, requestId: tag, userId: sup };
      await db.auditLog.create({ data: { ...entry, action: 'READ', caseId: caseA, resourceType: 'evidence', resourceId: 'file-secret', purpose: 'secret purpose', metadata: { fileName: 'secret.pdf' } } });
      await db.auditLog.create({ data: { ...entry, action: 'USER_UPDATE', resourceType: 'user', resourceId: head, metadata: { change: 'role', reason: 'secret reason' } } });
      // As auth/last-sign-in.service.ts writes it.
      await db.auditLog.create({ data: { ...entry, action: 'USER_UPDATE', resourceType: 'user', resourceId: sup, metadata: { change: 'reported a sign-in as not their own', address: 'secret address' } } });
      await db.auditLog.create({ data: { ...entry, action: 'TRIPWIRE_HIT', caseId: caseA, resourceType: 'case', resourceId: caseA } });
      const { body } = await at('/station/log');
      expect(body.data).toMatchObject([
        { officer: 'Test officer', action: 'USER_UPDATE', aboutCase: false, account: 'Test officer', change: 'reported a sign-in as not their own' },
        { officer: 'Test officer', action: 'USER_UPDATE', aboutCase: false, account: 'Test second', change: 'role' },
        { officer: 'Test officer', action: 'READ', aboutCase: true, account: null, change: null },
      ]);
      expect(JSON.stringify(body)).not.toMatch(new RegExp(`secret|${caseA}`));
    });

    it('leaves a post to be filled by the head', async () => {
      as(head, 'STATION_HEAD');
      const email = `${tag}-new@example.test`;
      expect((await at('/station/appointments', { email, role: 'UPLOADER' })).status).toBe(201);
      const { posts } = (await at('/station/appointments')).body.data;
      expect(posts).toMatchObject([{ email, role: 'UPLOADER', status: 'PENDING', mayChange: true }]);
      expect((await at(`/station/appointments/${posts[0].id}/role`, { role: 'CYBER_SECURITY_HEAD' }, 'PATCH')).status).toBe(200);
      expect((await at('/station/appointments', { email: `${tag}-other@example.test`, role: 'STATION_HEAD' })).status).toBe(403);
      expect(await db.invitedUser.findUniqueOrThrow({ where: { email }, select: { role: true, policeStationId: true } })).toEqual({ role: 'CYBER_SECURITY_HEAD', policeStationId: station });
    });
  });

  it('an opinion stays as it was written', async () => {
    const id = await paper('invoice-kt-204');
    await assign(fourth, 'CO_INVESTIGATOR');
    await be(fourth, 'FORENSIC_EXPERT');
    expect((await at(`/evidence/${id}/opinions`, { opinion: 'The seal is a printed picture' })).status).toBe(201);
    const [made] = await db.expertOpinion.findMany({ where: { evidenceFileId: id } });
    expect(await refusedBy(db.expertOpinion.update({ where: { id: made!.id }, data: { opinion: 'another' } }))).toBe('handed_in_records_stay');
    expect(await refusedBy(db.expertOpinion.create({ data: { caseId: caseA, evidenceFileId: id, authorId: fourth, opinion: ' ' } }))).toBe('expert_opinion_says_something');
    // A file of another case cannot be named with this one.
    expect(await refusedBy(db.expertOpinion.create({ data: { caseId: 'another-case', evidenceFileId: id, authorId: fourth, opinion: 'x' } }))).toMatch(/P2003|expert_opinion_/);
  });
}
