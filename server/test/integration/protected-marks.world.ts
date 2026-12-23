/**
 * An invented case with one woman whose name must not be seen, and everything the program keeps about her:
 * the papers that name her, her number, account and vehicle, and the other people of the case.
 */
import type { PrismaClient } from '../../src/generated/prisma/client.js';

export const SHE = 'Ruhani Testwala';
/** Her name, her other name, a second record of her, her number, account and plate, however they are written. */
export const NEEDLES = /ruhani|testwala|ruhi\b|90000\s?12345|998877665544|DL01ZZ0001/i;
export const day = new Date('2026-12-05T10:00:00Z');

export type World = ReturnType<typeof world>;

export function world(db: PrismaClient, tag: string) {
  const id = (name: string) => `${tag}-${name}`;
  let minutes = 0;

  async function file(name: string, caseName: string, over: Record<string, unknown> = {}) {
    await db.evidenceFile.create({ data: {
      id: id(name), caseId: id(caseName), originalFileName: `${name}.pdf`, declaredMimeType: 'application/pdf', detectedMimeType: 'application/pdf', sizeBytes: 1,
      sha256Hash: id(name), sha512Hash: id(name), storageKey: id(name), scanStatus: 'CLEAN', processingStatus: 'COMPLETED', uploadedById: id('officer'),
      uploadedAt: new Date(day.getTime() + ++minutes * 60_000), ...over,
    } });
    return id(name);
  }

  /** A person of a case, in each of these roles. */
  async function person(name: string, caseName: string, fullName: string, roles: Array<'SUSPECT' | 'VICTIM' | 'WITNESS' | 'ASSOCIATE'>, over: Record<string, unknown> = {}) {
    await db.person.create({ data: { id: id(name), fullName, nameNormalized: fullName.toLowerCase(), identitySource: 'FIR_INFERRED', ...over } });
    await db.personCase.createMany({ data: roles.map((role) => ({ id: id(`${name}-${caseName}-${role}`), personId: id(name), caseId: id(caseName), role })) });
    return id(name);
  }
  const link = (name: string, caseName: string, role: string) => id(`${name}-${caseName}-${role}`);

  async function newCase(name: string, over: Record<string, unknown> = {}) {
    await db.case.create({ data: {
      id: id(name), firNumber: id(name), firYear: 2026, policeStationId: id('station'), offenseType: 'CHEATING', narrative: 'An invented case.', occurredAt: day, registeredAt: day, ...over,
    } });
    await db.caseAssignment.createMany({ data: [
      { caseId: id(name), userId: id('officer'), role: 'OWNER' as const, grantedById: id('officer') },
      { caseId: id(name), userId: id('analyst'), role: 'VIEWER' as const, grantedById: id('officer') },
    ] });
    return id(name);
  }

  async function people() {
    await db.policeStation.createMany({ data: ['station', 'elsewhere'].map((name) => ({ id: id(name), name: id(name), code: id(name), district: 'd', state: 's' })) });
    await db.user.createMany({ data: [['officer', 'INSPECTOR'], ['head', 'STATION_HEAD'], ['analyst', 'ANALYST'], ['outsider', 'INSPECTOR'], ['second', 'INSPECTOR'], ['auditor', 'AUDIT_LOGGER']]
      .map(([name, role]) => ({ id: id(name!), name: `Test ${name}`, email: `${id(name!)}@example.test`, role: role as never, policeStationId: id(name === 'outsider' ? 'elsewhere' : 'station') })) });
  }

  /** The case `a` with everything in it that names her. */
  async function everything() {
    await newCase('a', { narrative: `${SHE} told the police that money left her account 998877665544.` });
    await newCase('b');
    await person('she', 'a', SHE, ['VICTIM', 'WITNESS'], { aliases: ['Ruhi'], dateOfBirth: new Date('1999-01-01T00:00:00Z') });
    await person('he', 'a', 'Omkar Samplekar', ['SUSPECT']);
    // The same name in a second paper is a second record until an officer joins them.
    await person('she-again', 'a', SHE, ['ASSOCIATE']);
    await db.personCase.create({ data: { id: link('she', 'b', 'WITNESS'), personId: id('she'), caseId: id('b'), role: 'WITNESS' } });

    const paper = await file('paper', 'a', { originalFileName: `Statement of ${SHE}.pdf` });
    const calls = await file('calls', 'a', { originalFileName: 'calls.csv', detectedMimeType: 'text/csv', firStanding: 'SAID_NOT_FIR' });
    await file('fir', 'a', { sourceType: 'FIR', originalFileName: `FIR Ruhani.pdf` });
    await file('picture', 'a', { originalFileName: 'ruhani at home.jpg', detectedMimeType: 'image/jpeg', sourceType: 'PHOTO', firStanding: 'SAID_NOT_FIR' });
    await db.extractedEntity.createMany({ data: [
      { evidenceFileId: paper, label: 'victim', text: SHE, normalized: SHE, start: 0, end: 15, source: 'test' },
      { evidenceFileId: paper, label: 'person', text: 'Omkar Samplekar', normalized: 'Omkar Samplekar', start: 20, end: 35, source: 'test' },
    ] });
    await db.personNameReading.create({ data: { personId: id('she'), evidenceFileId: paper, wording: 'Kumari Ruhani Testwala', label: 'victim', role: 'VICTIM' } });
    await db.personEvidenceMention.createMany({ data: ['she', 'he'].map((name) => ({ personId: id(name), evidenceFileId: paper })) });

    await db.phone.createMany({ data: [
      { id: id('her-phone'), number: '+919000012345' }, { id: id('his-phone'), number: '+919000054321' },
    ] });
    await db.bankAccount.createMany({ data: [
      { id: id('her-account'), accountNumber: '998877665544', bankName: 'Sample Bank', ifsc: `${tag}1`, holderName: SHE.toUpperCase() },
      // An account of somebody else that a statement carries her name on.
      { id: id('his-account'), accountNumber: '111122223333', bankName: 'Sample Bank', ifsc: `${tag}2`, holderName: 'RUHANI TESTWALA' },
    ] });
    await db.vehicle.create({ data: { id: id('her-car'), plateNumber: 'DL01ZZ0001' } });
    await db.ownership.createMany({ data: [
      { personId: id('she'), assetType: 'PHONE', phoneId: id('her-phone'), sourceEvidenceId: paper, confirmed: true },
      { personId: id('she'), assetType: 'BANK_ACCOUNT', bankAccountId: id('her-account'), sourceEvidenceId: paper, confirmed: true },
      { personId: id('she'), assetType: 'VEHICLE', vehicleId: id('her-car'), sourceEvidenceId: paper, confirmed: true },
      { personId: id('he'), assetType: 'PHONE', phoneId: id('his-phone'), sourceEvidenceId: paper, confirmed: true },
      { personId: id('he'), assetType: 'BANK_ACCOUNT', bankAccountId: id('his-account'), sourceEvidenceId: paper, confirmed: true },
    ] });
    await db.callRecord.createMany({ data: [0, 1].map((n) => ({
      caseId: id('a'), callerPhoneId: id('his-phone'), calleePhoneId: id('her-phone'), callType: 'VOICE_MO' as const, rawRowHash: id(`call-${n}`), targetMsisdn: '+919000054321',
      occurredAt: new Date(day.getTime() + n * 3_600_000), durationSeconds: 60, sourceEvidenceId: calls,
    })) });
    await db.transaction.createMany({ data: [
      { caseId: id('a'), fromAccountId: id('her-account'), toAccountId: id('his-account'), amount: 5000, rawRowHash: id('t1'), occurredAt: day, sourceEvidenceId: calls },
      { caseId: id('a'), fromAccountId: id('his-account'), amount: 100, counterpartyRaw: 'UPI/RUHANI TESTWALA/refund', rawRowHash: id('t2'), occurredAt: day, sourceEvidenceId: calls },
    ] });
    await db.location.create({ data: { id: id('place'), name: `House of ${SHE}`, latitude: 1, longitude: 2 } });
    await db.physicalProximity.create({ data: { personId: id('he'), locationId: id('place'), observedAt: day, sourceEvidenceId: paper } });
    await db.caseJournalEntry.create({ data: { caseId: id('a'), userId: id('officer'), kind: 'NOTE', summary: 'Spoke to Ruhani on 90000 12345', refs: [] } });
    await db.entityResolutionCandidate.createMany({ data: [
      { id: id('pair'), caseId: id('a'), sourcePersonId: id('she'), candidatePersonId: id('she-again'), matchMethod: 'FUZZY' as const, confidenceScore: 0.9, explanation: { why: `${SHE} and ${SHE}` } },
    ] });
    const rows = [['she', SHE], ['he', 'Omkar Samplekar']].map(([name, fullName]) => ({ personId: id(name!), fullName, score: 1, communityId: 1, sourceEvidenceIds: [] }));
    await db.analyticsSnapshot.createMany({ data: [
      { caseId: id('a'), kind: 'centrality', graphVersion: 0, payload: rows as never },
      { caseId: id('a'), kind: 'community', graphVersion: 0, payload: rows as never },
      { caseId: id('a'), kind: 'link-prediction', graphVersion: 0, payload: [{ node1Id: id('she'), node1Name: SHE, node2Id: id('he'), node2Name: 'Omkar Samplekar', commonNeighbors: 1, jaccardScore: 1, adamicAdarScore: 1, sourceEvidenceIds: [] }] as never },
    ] });
    await db.faceEmbedding.create({ data: { id: id('face'), evidenceFileId: id('picture'), personId: id('she'), policeStationId: id('station'), status: 'CONFIRMED', boundingBox: {}, detectorConfidence: 1 } });
    await db.chatThread.create({ data: { id: id('chat'), caseId: id('a'), userId: id('officer'), title: `About ${SHE}` } });
    await db.chatMessage.create({ data: { threadId: id('chat'), role: 'assistant', content: `${SHE} was called by 9000054321.` } as never });
    await db.auditLog.create({ data: { actorType: 'USER', action: 'NL_QUERY', outcome: 'SUCCESS', requestId: id('asked'), userId: id('officer'), caseId: id('a'), resourceType: 'case', metadata: { question: `Who called ${SHE}?` } } });
  }
  return { id, file, person, link, newCase, people, everything };
}

/** A graph database in memory: it keeps the nodes the projector and the writers put into it. */
export function rememberingGraph() {
  const nodes = new Map<string, Record<string, unknown>>();
  async function run(cypher: string, params: Record<string, any> = {}) {
    if (/MERGE \(n:\w+ \{id: row\.id\}\) SET n \+= row/.test(cypher)) {
      for (const row of params.batch) nodes.set(row.id, { ...nodes.get(row.id), ...row });
    } else if (/MERGE \(p:Person \{id: \$id\}\)/.test(cypher)) nodes.set(params.id, { ...nodes.get(params.id), ...params });
    return { records: [] };
  }
  return { nodes, driver: { session: () => ({ run, close: async () => {} }), verifyConnectivity: async () => ({}) } };
}
