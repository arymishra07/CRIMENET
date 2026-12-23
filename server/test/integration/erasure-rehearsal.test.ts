/** Needs a Postgres with the migrations applied: set PGVECTOR_TEST_URL. Its own rows are removed at the end. */
import { afterAll, beforeAll, describe, expect, it, mock } from 'bun:test';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../src/generated/prisma/client.js';

const url = Bun.env.PGVECTOR_TEST_URL;

if (!url) {
  describe.skip('The rehearsal of an erasure (set PGVECTOR_TEST_URL)', () => {
    it('runs against a real Postgres', () => {});
  });
} else {
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  const audited: Array<Record<string, any>> = [];
  const record = async (event: Record<string, unknown>) => void audited.push(event);
  mock.module('../../src/lib/db.js', () => ({ default: db }));
  mock.module('../../src/audit/audit.service.js', () => ({ audit: { record, recordRead: record }, logAuditAction: record }));

  const tag = `erasure-${Date.now()}`;
  const id = (name: string) => `${tag}-${name}`;
  const [caseA, caseB] = [id('a'), id('b')];

  /** The graph answers with what it was asked for. It also knows a file that is no longer on record. */
  let graphAway = false;
  const asked: string[] = [];
  const answer = (cypher: string, { ids = [], kept = [] }: { ids?: string[]; kept?: string[] }) => {
    if (cypher.includes(':Evidence')) return [id('file-own'), id('file-shared'), id('file-gone')].filter((file) => !kept.includes(file)).length;
    if (cypher.includes('(n:Case')) return 1;
    return cypher.includes('r.caseId') ? 5 : ids.length;
  };
  mock.module('../../src/graph/neo4j.client.js', () => ({
    withReadSession: async (work: (session: object) => Promise<unknown>) => {
      if (graphAway) throw new Error('away');
      return work({ run: async (cypher: string, params: object) => {
        asked.push(cypher);
        return { records: [{ get: () => answer(cypher, params) }] };
      } });
    },
    default: {},
  }));

  const { inventoryHash, storedInventory, takeInventory } = await import('../../src/ops/erasure/inventory.js');
  const { finishRehearsal, makeInventory, rehearse } = await import('../../src/ops/erasure/rehearsal.js');
  const { goForward } = await import('../../src/ops/erasure/state.js');
  const { approveErasure, requestErasure } = await import('../../src/ops/erasure.service.js');
  const { PLACES } = await import('../../src/ops/erasure/places.js');
  const { recordRun } = await import('../../src/provenance/check-run.service.js');

  const at = new Date('2026-01-05T10:00:00Z');
  const supervisor = { id: id('sup'), role: 'SUPERVISOR', policeStationId: id('station') } as never;
  const admin = { id: id('adm'), role: 'ADMIN' } as never;
  const refusal = async (work: Promise<unknown>) => work.then(() => 'done', (error: { statusCode?: number }) => error.statusCode ?? 'error');
  /** What the database said. (Bun's `expect().rejects` can wait for ever on these.) */
  const said = async (work: Promise<unknown>) => work.then(() => 'accepted', (error) => `${error} ${JSON.stringify(error)}`);
  const byHand = PLACES.filter(({ plan }) => plan === 'BY_HAND').map((place) => place.id);

  const file = (name: string, caseId: string) => ({
    id: id(name), caseId, originalFileName: `${name}.pdf`, declaredMimeType: 'application/pdf', detectedMimeType: 'application/pdf',
    sizeBytes: 1, sha256Hash: id(name), sha512Hash: id(name), storageKey: id(name), scanStatus: 'CLEAN',
  });
  const call = (caseId: string, from: string, to: string, source: string) => ({
    caseId, callerPhoneId: id(from), calleePhoneId: id(to), rawRowHash: `${from}-${to}`, occurredAt: at, sourceEvidenceId: id(source),
  });
  const piece = (name: string, evidenceFileId: string | null) => ({
    id: id(name), caseId: caseA, evidenceFileId, textSnippet: 'x', chunkIndex: 0, contentHash: name, embeddingModel: 'm', embeddingDim: 3,
  });
  const vector = (namespace: string, name: string) =>
    db.$executeRaw`INSERT INTO "vector_record" ("index_name", "namespace", "id", "embedding") VALUES ('test', ${namespace}, ${id(name)}, '[1,2,3]'::vector)`;

  beforeAll(async () => {
    await db.policeStation.create({ data: { id: id('station'), name: tag, code: tag, district: 'd', state: 's' } });
    await db.user.createMany({ data: ['asker', 'sup', 'adm'].map((name) => ({ id: id(name), name, role: name === 'sup' ? 'SUPERVISOR' as const : 'ADMIN' as const, email: `${id(name)}@example.org` })) });
    await db.case.createMany({ data: [caseA, caseB].map((one) => ({
      id: one, firNumber: one, firYear: 2026, policeStationId: id('station'), offenseType: 'x', narrative: 'x', occurredAt: at, registeredAt: at,
    })) });
    for (const row of [file('file-own', caseA), file('file-shared', caseA), file('file-b', caseB)]) {
      await db.evidenceFile.create({ data: { ...row, version: { create: { documentId: row.id, version: 1 } } } });
    }
    await db.evidencePage.createMany({ data: ['file-own', 'file-shared'].map((name) => ({ evidenceFileId: id(name), page: 1, width: 1, height: 1, rotation: 0, words: [] })) });
    await db.evidenceArtifact.createMany({ data: ['file-own', 'file-shared', 'file-b'].map((name) => ({ evidenceFileId: id(name), kind: 'TEXT', storageKey: `${id(name)}-text`, sha256: 'x', tool: 't', toolVersion: '1' })) });

    const lies = (name: string, place: 'QUARANTINE' | 'ORIGINAL' | 'WORKING', state: 'KEPT' | 'REMOVED') =>
      ({ evidenceFileId: id(name), place, state, storageKey: `${place.toLowerCase()}/${id(name)}/copy`, sizeBytes: 1n, sha256: id(name), sha512: id(name) });
    await db.storedCopy.createMany({ data: [lies('file-own', 'QUARANTINE', 'REMOVED'), lies('file-own', 'ORIGINAL', 'KEPT'), lies('file-own', 'WORKING', 'KEPT'), lies('file-shared', 'WORKING', 'KEPT'), lies('file-b', 'WORKING', 'KEPT')] });
    await db.announcedWrite.createMany({ data: ['file-own', 'file-b'].map((name) => ({ storageKey: `working/${id(name)}/copy`, kind: 'WRITE' as const })) });

    // own: this case alone. both: also in the other case. read: only named in a file. joined: joined to a record of the other case.
    await db.person.createMany({ data: ['own', 'both', 'read', 'joined', 'b'].map((name) => ({ id: id(`person-${name}`), fullName: name })) });
    await db.person.update({ where: { id: id('person-b') }, data: { mergedIntoId: id('person-joined') } });
    await db.personCase.createMany({ data: [['own', caseA], ['both', caseA], ['joined', caseA], ['both', caseB], ['b', caseB]].map(([name, caseId]) => ({ personId: id(`person-${name}`), caseId: caseId!, role: 'SUSPECT' as const })) });
    await db.personNameReading.create({ data: { personId: id('person-read'), evidenceFileId: id('file-own'), wording: 'x', label: 'x', role: 'WITNESS' } });
    await db.personEvidenceMention.create({ data: { personId: id('person-own'), evidenceFileId: id('file-own') } });

    await db.phone.createMany({ data: ['own', 'both', 'claimed', 'claimed-both', 'b'].map((name) => ({ id: id(`phone-${name}`), number: id(name) })) });
    await db.phoneDeviceHistory.createMany({ data: ['own', 'both'].map((name) => ({ phoneId: id(`phone-${name}`), imei: '1', firstSeen: at, lastSeen: at, source: 'manual' })) });
    await db.callRecord.createMany({ data: [
      call(caseA, 'phone-own', 'phone-both', 'file-own'), call(caseA, 'phone-both', 'phone-own', 'file-own'),
      // The other case names a file of this one as its source.
      call(caseB, 'phone-both', 'phone-b', 'file-shared'),
    ] });
    await db.ownership.createMany({ data: [
      { personId: id('person-own'), assetType: 'PHONE', phoneId: id('phone-claimed') },
      // Entered by hand for a person of both cases: nobody can say for which.
      { personId: id('person-both'), assetType: 'PHONE', phoneId: id('phone-claimed-both') },
    ] });
    await db.vehicle.create({ data: { id: id('vehicle'), plateNumber: id('plate') } });
    await db.ownership.create({ data: { personId: id('person-own'), assetType: 'VEHICLE', vehicleId: id('vehicle'), sourceEvidenceId: id('file-own') } });
    await db.bankAccount.createMany({ data: ['own', 'both'].map((name) => ({ id: id(`account-${name}`), accountNumber: id(name), bankName: 'x', ifsc: 'x' })) });
    await db.paymentHandle.create({ data: { accountId: id('account-own'), vpa: id('vpa') } });
    await db.transaction.createMany({ data: [caseA, caseB].map((caseId) => ({
      caseId, fromAccountId: caseId === caseA ? id('account-own') : null, toAccountId: id('account-both'), amount: '10.00', rawRowHash: 'r', occurredAt: at,
    })) });
    await db.location.createMany({ data: ['own', 'both'].map((name) => ({ id: id(`location-${name}`), latitude: 1, longitude: 1 })) });
    await db.coOccurrence.create({ data: { caseId: caseA, personAId: id('person-own'), personBId: id('person-both'), locationId: id('location-own'), occurredAt: at } });
    await db.physicalProximity.createMany({ data: [
      { personId: id('person-own'), locationId: id('location-both'), observedAt: at, sourceEvidenceId: id('file-own') },
      { personId: id('person-b'), locationId: id('location-both'), observedAt: at },
    ] });

    await db.caseNarrativeEmbedding.createMany({ data: [piece('piece-case', null), piece('piece-own', id('file-own')), piece('piece-shared', id('file-shared'))] });
    await db.faceEmbedding.createMany({ data: ['own', 'shared'].map((name) => ({ id: id(`face-${name}`), evidenceFileId: id(`file-${name}`), policeStationId: id('station'), boundingBox: {}, detectorConfidence: 1 })) });
    for (const name of ['piece-case', 'piece-own', 'piece-shared', 'piece-left-over']) await vector(`case:${caseA}`, name);
    for (const name of ['face-own', 'face-shared']) await vector('faces:x', name);
    await vector(`case:${caseB}`, 'piece-b');

    await db.chatThread.create({ data: { id: id('thread'), caseId: caseA, userId: id('sup'), checkpointData: {}, messages: { create: [{ role: 'user', content: 'x' }, { role: 'assistant', content: 'y' }] } } });
    await db.userPreference.create({ data: { userId: id('sup'), defaultCaseScope: caseA } });
    await db.outboxEvent.createMany({ data: [{ caseId: caseA }, { evidenceFileId: id('file-own') }, { caseId: caseB }].map((payload) => ({ topic: 'test', payload, status: 'SENT' })) });
    await db.ledgerAnchor.createMany({ data: [caseA, id('file-own'), id('file-b')].map((resourceId) => ({ resourceType: 'x', resourceId, anchorType: 'EVIDENCE_HASH' })) });
    await db.securityAlert.create({ data: { kind: 'x', severity: 'LOW', evidence: { caseId: caseA } } });

    await recordRun(
      { caseId: caseA, topic: 'read', method: 'text-layer', methodVersion: '1', evidenceVersionIds: [id('file-own')], startedAt: at, expectedVersion: 0 },
      { observations: [{ id: id('seen'), evidenceVersionId: id('file-own'), kind: 'invoice_total', rawValue: '1', normalizedValue: '1', unit: 'INR', language: 'hi', place: { kind: 'page', page: 1, rect: [1, 1, 2, 2] } }],
        claims: [{ id: id('said'), kind: 'invoice_total', scope: { issuer: 'S', reference: 'R', revision: '1' }, normalizedValue: '1', unit: 'INR', observationIds: [id('seen')] }] },
    );
  });

  afterAll(async () => {
    // Some of these tables refuse removal. Only a test database lets its owner switch the triggers off for one transaction.
    await db.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL session_replication_role = replica');
      const drop = (table: string, column: string) => tx.$executeRawUnsafe(`DELETE FROM "${table}" WHERE "${column}" LIKE $1`, `${tag}%`);
      for (const [table, column] of [
        ['erasure_step', 'requestId'], ['erasure_request', 'id'], ['claim_observation', 'caseId'], ['claim', 'caseId'], ['observation', 'caseId'], ['check_run_input', 'caseId'],
        ['check_run', 'caseId'], ['evidence_version', 'caseId'], ['chat_message', 'threadId'], ['chat_thread', 'id'], ['user_preference', 'userId'], ['ledger_anchor', 'resourceId'],
        ['vector_record', 'id'], ['face_embedding', 'id'], ['case_narrative_embedding', 'id'], ['physical_proximity', 'personId'], ['co_occurrence', 'caseId'], ['transaction', 'caseId'],
        ['payment_handle', 'accountId'], ['bank_account', 'id'], ['ownership', 'personId'], ['vehicle', 'id'], ['location', 'id'], ['call_record', 'caseId'], ['phone_device_history', 'phoneId'],
        ['phone', 'id'], ['person_evidence_mention', 'personId'], ['person_name_reading', 'personId'], ['person_case', 'personId'], ['person', 'id'], ['evidence_artifact', 'evidenceFileId'],
        ['evidence_page', 'evidenceFileId'], ['stored_copy', 'evidenceFileId'], ['evidence_file', 'id'], ['case', 'id'], ['user', 'id'], ['police_station', 'id'],
      ] as const) await drop(table, column);
      await tx.$executeRawUnsafe(`DELETE FROM "outbox_event" WHERE "payload"::text LIKE $1`, `%${tag}%`);
      await tx.$executeRawUnsafe(`DELETE FROM "security_alert" WHERE "evidence"::text LIKE $1`, `%${tag}%`);
      await tx.$executeRawUnsafe(`DELETE FROM "retention_policy" WHERE "id" = $1`, id('backups'));
    });
    await db.$disconnect();
  });

  let made = 0;
  const newRequest = async (extra: object = {}) => {
    const { id: requestId } = await db.erasureRequest.create({ data: { id: id(`request-${++made}`), caseId: caseA, requesterId: id('asker'), reason: 'x', ...extra } });
    return requestId;
  };
  const approved = { status: 'APPROVED_FULL', supervisorId: id('sup'), adminId: id('adm') } as const;
  const get = (requestId: string) => db.erasureRequest.findUniqueOrThrow({ where: { id: requestId } });
  const hold = (legalHold: boolean) => db.case.update({ where: { id: caseA }, data: { legalHold } });

  /** Every row of every table except those of this procedure. */
  async function everything() {
    const tables = await db.$queryRaw<Array<{ name: string }>>`SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public' AND tablename NOT LIKE 'erasure_%' ORDER BY 1`;
    const rows = [];
    for (const { name } of tables) rows.push([name, ...(await db.$queryRawUnsafe<object[]>(`SELECT count(*)::int AS n, md5(string_agg(t::text, '|' ORDER BY t::text)) AS content FROM "${name}" t`))]);
    return rows;
  }

  describe('the inventory of a case', () => {
    it('counts what is this case\'s alone, and what another case also uses', async () => {
      const inventory = await takeInventory(caseA);
      expect(inventory.places.map(({ place }) => place)).toEqual(PLACES.map((place) => place.id) as string[]);
      const counts = Object.fromEntries(inventory.places.map(({ place, goes, shared, stays }) => [place, [goes, shared, stays]]));
      expect(counts).toMatchObject({
        OutboxEvent: [2, 0, 0], VectorRecord: [4, 2, 0], 'graph-links': [7, 3, 0], 'graph-nodes': [10, 8, 0],
        ThreadSummary: [0, 0, 0], ChatMessage: [2, 0, 0], ChatThread: [1, 0, 0], UserPreference: [1, 0, 0],
        ClaimObservation: [1, 0, 0], Claim: [1, 0, 0], Observation: [1, 0, 0], CheckRunInput: [1, 0, 0], CheckRun: [1, 0, 0], EvidenceVersion: [0, 0, 2],
        EvidencePage: [1, 1, 0], CaseNarrativeEmbedding: [2, 1, 0], FaceEmbedding: [1, 1, 0],
        PersonNameReading: [1, 0, 0], PersonEvidenceMention: [1, 0, 0], PersonCase: [3, 0, 0], CallRecord: [2, 0, 0], Transaction: [1, 0, 0], CoOccurrence: [1, 0, 0],
        PhysicalProximity: [1, 0, 0], Ownership: [2, 1, 0], PhoneDeviceHistory: [1, 1, 0], Phone: [2, 2, 0], PaymentHandle: [1, 0, 0], BankAccount: [1, 1, 0],
        Vehicle: [1, 0, 0], Location: [1, 1, 0], 'files-derived': [1, 1, 0], 'files-copies': [1, 1, 0], 'files-original': [1, 1, 0], StoredCopy: [0, 0, 4], AnnouncedWrite: [0, 0, 1], EvidenceFile: [1, 1, 0], Case: [1, 0, 0],
        LedgerAnchor: [0, 0, 2], SecurityAlert: [0, 0, 1], backups: [0, 0, null], 'copies-handed-out': [0, 0, null],
      });
      // person-own and person-read go; person-both, person-joined and the record joined to it stay.
      expect(counts.Person).toEqual([2, 3, 0]);
      expect(asked.length).toBeGreaterThan(0);
      expect(asked.filter((cypher) => /DELETE|SET|MERGE|CREATE|REMOVE/.test(cypher))).toEqual([]);
    });

    it('is not made when the graph is away', async () => {
      const requestId = await newRequest(approved);
      graphAway = true;
      try {
        expect(await refusal(makeInventory(requestId, id('adm'), 0))).toBe(503);
      } finally {
        graphAway = false;
      }
      expect(await get(requestId)).toMatchObject({ status: 'APPROVED_FULL', inventory: null });
    });
  });

  describe('a rehearsal from the request to the end', () => {
    it('leaves every row of every other table as it was', async () => {
      await db.retentionPolicy.create({ data: { id: id('backups'), category: 'BACKUPS', days: 30, action: 'ERASE' } });
      const before = await everything();
      const { id: requestId } = await requestErasure(caseA, id('asker'), 'Order 1/2026');
      await db.erasureRequest.update({ where: { id: requestId }, data: { id: id('whole') } });
      const whole = id('whole');
      expect(await refusal(approveErasure(whole, { id: id('asker'), role: 'ADMIN' } as never))).toBe(403);
      await Promise.all([approveErasure(whole, supervisor), approveErasure(whole, admin)]);
      expect((await get(whole)).status).toBe('APPROVED_FULL');

      await makeInventory(whole, id('adm'), 0);
      const counted = await get(whole);
      expect(inventoryHash(storedInventory(counted.inventory))).toBe(counted.inventoryHash!);
      expect(storedInventory(counted.inventory).backupDays).toBe(30);

      await rehearse(whole, id('adm'), { expectedFence: counted.fence, outage: ['FILES'] });
      expect((await get(whole)).status).toBe('WAITING');
      await rehearse(whole, id('adm'), { expectedFence: (await get(whole)).fence });
      expect(await get(whole)).toMatchObject({ status: 'RECONCILED', run: 1, leaseUntil: null });
      await finishRehearsal(whole, id('adm'), (await get(whole)).fence, byHand);
      expect(await get(whole)).toMatchObject({ status: 'REHEARSED', finishedById: id('adm') });

      const steps = await db.erasureStep.findMany({ where: { requestId: whole }, orderBy: { position: 'asc' } });
      expect(steps.map(({ place }) => place)).toEqual(PLACES.map((place) => place.id) as string[]);
      expect(new Set(steps.map(({ state }) => state))).toEqual(new Set(['VERIFIED', 'STAYS', 'CHECKED_BY_HAND']));
      expect(steps.filter(({ attempts }) => attempts === 2).map(({ place }) => place)).toEqual(['files-exports']);
      expect(await everything()).toEqual(before);
      expect(JSON.stringify(audited.map(({ metadata }) => metadata))).not.toContain('Order 1/2026');
    }, 60_000);

    it('goes to one of two workers', async () => {
      const requestId = await newRequest(approved);
      await makeInventory(requestId, id('adm'), 0);
      const { fence } = await get(requestId);
      const answers = await Promise.all([1, 2].map(() => refusal(rehearse(requestId, id('adm'), { expectedFence: fence }))));
      expect(answers.filter((one) => one === 'done')).toHaveLength(1);
      expect(answers).toContain(409);
      expect(await get(requestId)).toMatchObject({ status: 'RECONCILED', run: 1 });
      expect(await db.erasureStep.count({ where: { requestId, attempts: { gt: 1 } } })).toBe(0);
    }, 60_000);
  });

  describe('a legal hold', () => {
    it('waits for a step that is being taken, and stops the next', async () => {
      const requestId = await newRequest(approved);
      const request = await get(requestId);
      let held = false;
      let setting: Promise<unknown> = Promise.resolve();
      expect(await goForward(request, 'APPROVED_FULL', { status: 'INVENTORIED', fence: { increment: 1 } }, async () => {
        setting = hold(true).then(() => (held = true));
        await new Promise((resolve) => setTimeout(resolve, 200));
        expect(held).toBe(false);
      })).toBe('DONE');
      await setting;
      try {
        expect(await goForward(await get(requestId), 'INVENTORIED', { status: 'REHEARSING' })).toBe('HELD');
        expect(await get(requestId)).toMatchObject({ status: 'ON_HOLD', supervisorId: id('sup'), adminId: id('adm') });
      } finally {
        await hold(false);
      }
    });
  });

  describe('the database itself', () => {
    it('refuses a request that says it was completed', async () => {
      expect(await said(newRequest({ ...approved, status: 'COMPLETED' }))).toContain('erasure_request_never_completed');
      const requestId = await newRequest(approved);
      expect(await said(db.erasureRequest.update({ where: { id: requestId }, data: { status: 'COMPLETED' } }))).toContain('erasure_request_never_completed');
    });

    it('refuses to go on without two people who did not ask', async () => {
      const states = ['INVENTORIED', 'REHEARSING', 'WAITING', 'RECONCILED', 'REHEARSED'] as const;
      for (const status of states) {
        for (const people of [{ adminId: null }, { supervisorId: id('adm') }, { adminId: id('asker') }, { supervisorId: id('asker') }]) {
          expect(await said(newRequest({ ...approved, ...people, status }))).toContain('erasure_request_two_other_people');
        }
      }
      expect(await said(newRequest({ ...approved, status: 'INVENTORIED' }))).toBe('accepted');
    });

    it('keeps the steps and the request together', async () => {
      const requestId = await newRequest(approved);
      await db.erasureStep.create({ data: { requestId, run: 1, place: 'Case', position: 0, state: 'PLANNED' } });
      expect(await said(db.erasureStep.create({ data: { requestId, run: 1, place: 'Case', position: 0, state: 'PLANNED' } }))).toContain('P2002');
      expect(await said(db.erasureRequest.delete({ where: { id: requestId } }))).toContain('erasure_step_requestId_fkey');
    });
  });
}
