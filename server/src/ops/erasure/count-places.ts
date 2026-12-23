/** How many rows or objects of one case each place holds. Reads only. The graph is counted in `count-graph.ts`. */
import { env } from '../../env.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { Scope } from './case-scope.js';
import type { PlaceId } from './places.js';

/** Null: the server cannot say. */
export interface Count { goes: number; shared: number; stays: number | null }
type Counter = (scope: Scope) => Promise<Count>;
type FileWhere = Prisma.EvidenceFileWhereInput;

const goes = (count: number, all = count): Count => ({ goes: count, shared: all - count, stays: 0 });
const stays = (count: number | null): Count => ({ goes: 0, shared: 0, stays: count });
const notKnown: Counter = async () => stays(null);

/** Everything of this case goes. */
const all = (count: (scope: Scope) => Promise<number>): Counter => async (scope) => goes(await count(scope));
const kept = (count: (scope: Scope) => Promise<number>): Counter => async (scope) => stays(await count(scope));
/** Counted for this case alone, and again with what another case also uses. */
const split = <Where>(own: (scope: Scope) => Where, every: (scope: Scope) => Where, count: (scope: Scope, where: Where) => Promise<number>): Counter =>
  async (scope) => goes(await count(scope, own(scope)), await count(scope, every(scope)));
const byFile = (count: (scope: Scope, evidenceFile: FileWhere) => Promise<number>): Counter => split((s) => s.ownFiles, (s) => s.files, count);

/** Text pieces of the case itself, and of its files. */
const pieces = ({ caseId, ownFiles }: Scope): Prisma.CaseNarrativeEmbeddingWhereInput => ({ caseId, OR: [{ evidenceFileId: null }, { evidenceFile: ownFiles }] });
const numberFrom = (rows: Array<{ n: number }>): number => rows[0]?.n ?? 0;

const vectorsInDatabase: Counter = async (scope) => {
  const { db, caseId, files, ownFiles } = scope;
  // What is in the namespace of the case, whether or not its piece of text is still on record.
  const text = await db.vectorRecord.count({ where: { namespace: `case:${caseId}` } });
  const keptPieces = await db.caseNarrativeEmbedding.findMany({ where: { caseId, NOT: pieces(scope) }, select: { id: true } });
  const keptText = await countIn(keptPieces, (id) => db.vectorRecord.count({ where: { namespace: `case:${caseId}`, id } }));
  const faces = (evidenceFile: FileWhere) => db.faceEmbedding.findMany({ where: { evidenceFile }, select: { id: true } });
  const inFaceIndex = (id: { in: string[] }) => db.vectorRecord.count({ where: { namespace: { startsWith: 'faces:' }, id } });
  const everyFace = await countIn(await faces(files), inFaceIndex);
  const ownFaces = await countIn(await faces(ownFiles), inFaceIndex);
  return goes(text - keptText + ownFaces, text + everyFace);
};

/** Postgres takes about 32,000 values in one statement. */
async function countIn(rows: Array<{ id: string }>, count: (id: { in: string[] }) => Promise<number>): Promise<number> {
  let sum = 0;
  for (let from = 0; from < rows.length; from += 10_000) sum += await count({ in: rows.slice(from, from + 10_000).map(({ id }) => id) });
  return sum;
}

const vectorsElsewhere: Counter = async (scope) => {
  if (env.VECTOR_STORE !== 'pinecone') return goes(0);
  const sent = { pineconeSyncedAt: { not: null } };
  const { db, caseId, files, ownFiles } = scope;
  const own = (await db.caseNarrativeEmbedding.count({ where: { ...pieces(scope), ...sent } })) + (await db.faceEmbedding.count({ where: { evidenceFile: ownFiles, ...sent } }));
  const every = (await db.caseNarrativeEmbedding.count({ where: { caseId, ...sent } })) + (await db.faceEmbedding.count({ where: { evidenceFile: files, ...sent } }));
  return goes(own, every);
};

/** The table of copies also knows files that are not evidence yet, so it has no link to the file. */
const copiesOf = (where: Prisma.StoredCopyWhereInput) => async ({ db }: Scope, files: FileWhere): Promise<number> =>
  countIn(await db.evidenceFile.findMany({ where: files, select: { id: true } }), (evidenceFileId) => db.storedCopy.count({ where: { ...where, evidenceFileId } }));

export type CountedInGraph = 'graph-links' | 'graph-nodes';

/** The compiler asks for an entry here for every place in the list. */
export const COUNTERS: { [Id in Exclude<PlaceId, CountedInGraph>]: Counter } = {
  OutboxEvent: all(async ({ db, caseId }) => numberFrom(await db.$queryRaw`
    SELECT count(*)::int AS n FROM "outbox_event" o
    WHERE o."payload"->>'caseId' = ${caseId}
       OR EXISTS (SELECT 1 FROM "evidence_file" f WHERE f."caseId" = ${caseId} AND f."id" IN (o."payload"->>'evidenceFileId', o."payload"->>'resourceId'))`)),
  VectorRecord: vectorsInDatabase,
  'vectors-external': vectorsElsewhere,
  AnalyticsSnapshot: all(({ db, caseId }) => db.analyticsSnapshot.count({ where: { caseId } })),

  ThreadSummary: all(({ db, caseId }) => db.threadSummary.count({ where: { thread: { caseId } } })),
  ChatMessage: all(({ db, caseId }) => db.chatMessage.count({ where: { thread: { caseId } } })),
  ChatThread: all(({ db, caseId }) => db.chatThread.count({ where: { caseId } })),
  CaseFact: all(({ db, caseId }) => db.caseFact.count({ where: { caseId } })),
  CaseJournalEntry: all(({ db, caseId }) => db.caseJournalEntry.count({ where: { caseId } })),
  UserPreference: all(({ db, caseId }) => db.userPreference.count({ where: { defaultCaseScope: caseId } })),

  SecondReview: all(({ db, caseId }) => db.secondReview.count({ where: { caseId } })),
  ReviewEvent: all(({ db, caseId }) => db.reviewEvent.count({ where: { caseId } })),
  FindingSource: all(({ db, caseId }) => db.findingSource.count({ where: { caseId } })),
  Finding: all(({ db, caseId }) => db.finding.count({ where: { caseId } })),
  ClaimObservation: all(({ db, caseId }) => db.claimObservation.count({ where: { caseId } })),
  Claim: all(({ db, caseId }) => db.claim.count({ where: { caseId } })),
  Observation: all(({ db, caseId }) => db.observation.count({ where: { caseId } })),
  SourceRelationship: all(({ db, caseId }) => db.sourceRelationship.count({ where: { caseId } })),
  CheckRunInput: all(({ db, caseId }) => db.checkRunInput.count({ where: { caseId } })),
  CheckRun: all(({ db, caseId }) => db.checkRun.count({ where: { caseId } })),
  EvidenceVersion: kept(({ db, caseId }) => db.evidenceVersion.count({ where: { caseId } })),

  MediaLinkReview: all(({ db, caseId }) => db.mediaLinkReview.count({ where: { link: { caseId } } })),
  MediaFrameLink: all(({ db, caseId }) => db.mediaFrameLink.count({ where: { caseId } })),
  MediaFrame: all(({ db, caseId }) => db.mediaFrame.count({ where: { reading: { caseId } } })),
  MediaClockCorrection: all(({ db, caseId }) => db.mediaClockCorrection.count({ where: { caseId } })),
  MediaReading: all(({ db, caseId }) => db.mediaReading.count({ where: { caseId } })),

  TimeExplanation: all(({ db, caseId }) => db.timeExplanation.count({ where: { caseId } })),
  CollectionStatement: all(({ db, caseId }) => db.collectionStatement.count({ where: { caseId } })),
  FileTimeReading: all(({ db, caseId }) => db.fileTimeReading.count({ where: { caseId } })),
  CaseFirChoice: all(({ db, caseId }) => db.caseFirChoice.count({ where: { caseId } })),
  FirAnswer: all(({ db, caseId }) => db.firAnswer.count({ where: { caseId } })),

  SecondReading: all(({ db, caseId }) => db.secondReading.count({ where: { caseId } })),
  ExpertOpinion: all(({ db, caseId }) => db.expertOpinion.count({ where: { caseId } })),
  UploadReceipt: all(({ db, caseId }) => db.uploadReceipt.count({ where: { caseId } })),

  EvidencePage: byFile(({ db }, evidenceFile) => db.evidencePage.count({ where: { evidenceFile } })),
  EvidencePageReading: byFile(({ db }, evidenceFile) => db.evidencePageReading.count({ where: { evidenceFile } })),
  ExtractedEntity: byFile(({ db }, evidenceFile) => db.extractedEntity.count({ where: { evidenceFile } })),
  ExtractedRelation: byFile(({ db }, evidenceFile) => db.extractedRelation.count({ where: { evidenceFile } })),
  EvidenceStageLog: byFile(({ db }, evidenceFile) => db.evidenceStageLog.count({ where: { evidenceFile } })),
  CaseNarrativeEmbedding: split(pieces, ({ caseId }) => ({ caseId }), ({ db }, where) => db.caseNarrativeEmbedding.count({ where })),
  RejectedFacePair: split(
    ({ ownFiles, ownPeople }) => ({ OR: [{ face: { evidenceFile: ownFiles } }, { person: ownPeople }] }),
    ({ files, people }) => ({ OR: [{ face: { evidenceFile: files } }, { person: people }] }),
    ({ db }, where: Prisma.RejectedFacePairWhereInput) => db.rejectedFacePair.count({ where }),
  ),
  FaceEmbedding: byFile(({ db }, evidenceFile) => db.faceEmbedding.count({ where: { evidenceFile } })),
  FaceCluster: all(({ db, caseId }) => db.faceCluster.count({ where: { caseId } })),

  PersonNameReading: byFile(({ db }, evidenceFile) => db.personNameReading.count({ where: { evidenceFile } })),
  PersonEvidenceMention: byFile(({ db }, evidenceFile) => db.personEvidenceMention.count({ where: { evidenceFile } })),
  PersonUnmaskLog: all(({ db, caseId }) => db.personUnmaskLog.count({ where: { personCase: { caseId } } })),
  PersonProtectionMark: all(({ db, caseId }) => db.personProtectionMark.count({ where: { caseId } })),
  PersonCase: all(({ db, caseId }) => db.personCase.count({ where: { caseId } })),
  EntityResolutionCandidate: split(
    ({ caseId, ownPeople }) => ({ OR: [{ caseId }, { sourcePerson: ownPeople }, { candidatePerson: ownPeople }] }),
    ({ caseId, people }) => ({ OR: [{ caseId }, { sourcePerson: people }, { candidatePerson: people }] }),
    ({ db }, where: Prisma.EntityResolutionCandidateWhereInput) => db.entityResolutionCandidate.count({ where }),
  ),
  PersonMerge: split(
    ({ ownPeople }) => ({ OR: [{ sourcePerson: ownPeople }, { targetPerson: ownPeople }] }),
    ({ people }) => ({ OR: [{ sourcePerson: people }, { targetPerson: people }] }),
    ({ db }, where: Prisma.PersonMergeWhereInput) => db.personMerge.count({ where }),
  ),
  CallRecord: all(({ db, caseId }) => db.callRecord.count({ where: { caseId } })),
  Transaction: all(({ db, caseId }) => db.transaction.count({ where: { caseId } })),
  CoOccurrence: all(({ db, caseId }) => db.coOccurrence.count({ where: { caseId } })),
  PhysicalProximity: byFile(({ db }, sourceEvidence) => db.physicalProximity.count({ where: { sourceEvidence } })),
  FamilyOrAssociate: split(
    ({ ownPeople, ownFiles }) => ({ OR: [{ personA: ownPeople }, { personB: ownPeople }, { sourceEvidence: ownFiles }] }),
    ({ people, files }) => ({ OR: [{ personA: people }, { personB: people }, { sourceEvidence: files }] }),
    ({ db }, where: Prisma.FamilyOrAssociateWhereInput) => db.familyOrAssociate.count({ where }),
  ),
  Ownership: split((s) => s.ownOwnerships, (s) => s.ownerships, ({ db }, where) => db.ownership.count({ where })),
  PhoneDeviceHistory: split((s) => s.ownPhones, (s) => s.phones, ({ db }, phone) => db.phoneDeviceHistory.count({ where: { phone } })),
  Phone: split((s) => s.ownPhones, (s) => s.phones, ({ db }, where) => db.phone.count({ where })),
  PaymentHandle: split((s) => s.ownAccounts, (s) => s.accounts, ({ db }, account) => db.paymentHandle.count({ where: { account } })),
  BankAccount: split((s) => s.ownAccounts, (s) => s.accounts, ({ db }, where) => db.bankAccount.count({ where })),
  Vehicle: split((s) => s.ownVehicles, (s) => s.vehicles, ({ db }, where) => db.vehicle.count({ where })),
  Location: split((s) => s.ownLocations, (s) => s.locations, ({ db }, where) => db.location.count({ where })),
  Person: split((s) => s.ownPeople, (s) => s.people, ({ db }, where) => db.person.count({ where })),
  OffenceSectionOnCase: all(({ db, caseId }) => db.offenceSectionOnCase.count({ where: { caseId } })),
  RecordingUploadPart: all(({ db, caseId }) => db.recordingUploadPart.count({ where: { upload: { caseId } } })),
  RecordingUpload: all(({ db, caseId }) => db.recordingUpload.count({ where: { caseId } })),
  ViewerToken: byFile(({ db }, evidenceFile) => db.viewerToken.count({ where: { evidenceFile } })),

  'files-exports': all(({ db, caseId }) => db.caseExport.count({ where: { caseId, storageKey: { not: null } } })),
  'files-derived': byFile(({ db }, evidenceFile) => db.evidenceArtifact.count({ where: { evidenceFile } })),
  'files-copies': byFile(copiesOf({ place: { not: 'ORIGINAL' }, state: { not: 'REMOVED' } })),
  'files-original': byFile(({ db }, where) => db.evidenceFile.count({ where })),
  'files-older-objects': notKnown,
  EvidenceArtifact: byFile(({ db }, evidenceFile) => db.evidenceArtifact.count({ where: { evidenceFile } })),
  EvidenceFile: byFile(({ db }, where) => db.evidenceFile.count({ where })),
  FirIntake: all(({ db, caseId }) => db.firIntake.count({ where: { caseId } })),
  Case: all(({ db, caseId }) => db.case.count({ where: { id: caseId } })),

  CaseAssignment: kept(({ db, caseId }) => db.caseAssignment.count({ where: { caseId } })),
  BreakGlassGrant: kept(({ db, caseId }) => db.breakGlassGrant.count({ where: { caseId } })),
  AccessRequest: kept(({ db, caseId, files }) => db.accessRequest.count({ where: { OR: [{ linkedCaseId: caseId }, { items: { some: { evidenceFile: files } } }] } })),
  AccessRequestItem: kept(({ db, files }) => db.accessRequestItem.count({ where: { evidenceFile: files } })),
  ApprovalStep: kept(({ db, files }) => db.approvalStep.count({ where: { request: { items: { some: { evidenceFile: files } } } } })),
  AccessGrant: kept(({ db, caseId, files }) => db.accessGrant.count({ where: { OR: [{ caseId }, { evidenceFile: files }] } })),
  DownloadReceipt: kept(({ db, files }) => db.downloadReceipt.count({ where: { evidenceFile: files } })),
  CaseExport: kept(({ db, caseId }) => db.caseExport.count({ where: { caseId } })),
  PackageRelease: kept(({ db, caseId }) => db.packageRelease.count({ where: { caseId } })),
  WarrantRequest: kept(({ db, caseId, files }) => db.warrantRequest.count({ where: { OR: [{ caseId }, { orderEvidenceFile: files }] } })),
  WarrantAccess: kept(({ db, caseId }) => db.warrantAccess.count({ where: { caseId } })),
  LedgerAnchor: kept(async ({ db, caseId }) => numberFrom(await db.$queryRaw`
    SELECT count(*)::int AS n FROM "ledger_anchor" a
    WHERE a."resourceId" = ${caseId}
       OR EXISTS (SELECT 1 FROM "evidence_file" f WHERE f."id" = a."resourceId" AND f."caseId" = ${caseId})
       OR EXISTS (SELECT 1 FROM "evidence_artifact" d JOIN "evidence_file" f ON f."id" = d."evidenceFileId" WHERE d."id" = a."resourceId" AND f."caseId" = ${caseId})
       OR EXISTS (SELECT 1 FROM "case_export" e WHERE e."id" = a."resourceId" AND e."caseId" = ${caseId})
       OR EXISTS (SELECT 1 FROM "warrant_request" w WHERE w."id" = a."resourceId" AND w."caseId" = ${caseId})`)),
  StoredFileCheck: kept(({ db, files }) => db.storedFileCheck.count({ where: { evidenceFile: files } })),
  StoredCopy: kept((scope) => copiesOf({})(scope, scope.files)),
  AnnouncedWrite: kept(async ({ db, caseId }) => numberFrom(await db.$queryRaw`
    SELECT count(*)::int AS n FROM "announced_write" w
    WHERE split_part(w."storageKey", '/', 2) = ${caseId}
       OR split_part(w."storageKey", '/', 2) IN (SELECT f."id" FROM "evidence_file" f WHERE f."caseId" = ${caseId})`)),
  OutsideChange: kept(({ db, caseId }) => db.outsideChange.count({ where: { caseId } })),
  DirectRowChange: kept(({ db, caseId }) => db.directRowChange.count({ where: { caseId } })),
  DirectRecord: kept(({ db, caseId }) => db.directRecord.count({ where: { detail: { path: ['caseId'], equals: caseId } } })),
  SecurityAlert: kept(({ db, caseId }) => db.securityAlert.count({ where: { evidence: { path: ['caseId'], equals: caseId } } })),
  AuditLog: kept(({ db, caseId }) => db.auditLog.count({ where: { OR: [{ caseId }, { resourceType: 'case', resourceId: caseId }] } })),
  CrimeZoneScore: notKnown,
  CellTower: notKnown,
  ErasureRequest: kept(({ db, caseId }) => db.erasureRequest.count({ where: { caseId } })),
  ErasureStep: kept(async ({ db, caseId }) => db.erasureStep.count({ where: { request: { caseId } } })),
  ledger: notKnown,
  backups: notKnown,

  PreliminaryInquiry: notKnown,
  InsiderCase: notKnown,
  SavedPlaybook: notKnown,
  'job-history': notKnown,
  'server-memory': notKnown,
  logs: notKnown,
  'copies-handed-out': notKnown,
  'outside-models': notKnown,
};
