/**
 * Every place that holds data of a case, in the order an erasure would have to follow: what would write again,
 * then copies, then rows before the rows they point to. Nothing in this folder can remove anything from any of them.
 *
 * A new Prisma model has to be named here or in NO_CASE_DATA, or `test/erasure-places.test.ts` fails.
 * How a place is counted stands in `count-places.ts`.
 */
import type { Prisma } from '../../generated/prisma/client.js';

export type Store = 'DATABASE' | 'FILES' | 'GRAPH' | 'VECTORS' | 'OUTSIDE';
/** REMOVE: the rows or objects would go. CLEAR: the row stays as an empty marker. BY_HAND: the server cannot reach it. */
export type Plan = 'REMOVE' | 'CLEAR' | 'STAYS' | 'BY_HAND';

export interface Place {
  id: string;
  store: Store;
  plan: Plan;
  model?: Prisma.ModelName;
  what: string;
  /** What stays and why, or what a person would have to do. */
  note?: string;
  /** What refuses it today: tables whose rows cannot be deleted. */
  blockedBy?: readonly string[];
}

const table = <const Model extends Prisma.ModelName>(model: Model, plan: Plan, what: string, note?: string, blockedBy?: readonly string[]) =>
  ({ id: model, model, store: 'DATABASE' as const, plan, what, note, blockedBy });
const other = <const Id extends string>(id: Id, store: Store, plan: Plan, what: string, note?: string) => ({ id, store, plan, what, note });
/** Rows of a table that refuses deletion, and of tables that point to it. */
const appendOnly = <const Model extends Prisma.ModelName>(model: Model, what: string, ...pointedToBy: string[]) =>
  table(model, 'REMOVE', what, undefined, [model, ...pointedToBy]);

const SHARED = 'A record that another case also uses stays.';
const WHO_HAD_ACCESS = 'Shows who had access and why. Reasons are free text and may name the case.';

export const PLACES = [
  // What would write again
  table('OutboxEvent', 'REMOVE', 'Jobs waiting for or sent to the job service', 'They carry ids, file names and proposed changes. Jobs that name only a person or an access request are not found by case.'),

  // Copies made for searching
  table('VectorRecord', 'REMOVE', 'Search vectors in the database'),
  other('vectors-external', 'VECTORS', 'REMOVE', 'Search vectors in Pinecone', 'Counted from what the database says was sent. The index itself was not asked.'),
  other('graph-links', 'GRAPH', 'REMOVE', 'Links in the graph', SHARED),
  other('graph-nodes', 'GRAPH', 'REMOVE', 'Case, files, people, numbers, accounts, vehicles and places in the graph', 'The normal update of the graph never takes a file out, so this needs its own step.'),
  table('AnalyticsSnapshot', 'REMOVE', 'Stored results of graph calculations'),

  // Chat and memory
  table('ThreadSummary', 'REMOVE', 'Chat summaries'),
  table('ChatMessage', 'REMOVE', 'Chat messages'),
  table('ChatThread', 'REMOVE', 'Chats, with the saved state of the model and a waiting change'),
  table('CaseFact', 'REMOVE', 'Facts and notes kept for the chat'),
  table('CaseJournalEntry', 'REMOVE', 'Case journal'),
  table('UserPreference', 'CLEAR', 'An officer\'s default case', 'Only the case is taken out of the setting.'),

  // Claims and their provenance: these eleven tables refuse deletion
  appendOnly('SecondReview', 'Answers of second officers to corrections and decisions'),
  appendOnly('ReviewEvent', 'Officers\' decisions on claims, findings and links', 'SecondReview'),
  appendOnly('FindingSource', 'Sources of findings'),
  appendOnly('Finding', 'Findings', 'FindingSource', 'ReviewEvent'),
  appendOnly('ClaimObservation', 'Links from claims to readings'),
  appendOnly('Claim', 'Claims', 'ClaimObservation', 'FindingSource', 'ReviewEvent'),
  appendOnly('Observation', 'Values read from files', 'ClaimObservation', 'FindingSource'),
  appendOnly('SourceRelationship', 'Links between files', 'ReviewEvent'),
  appendOnly('CheckRunInput', 'Files given to a check', 'Observation'),
  appendOnly('CheckRun', 'Checks that were run', 'CheckRunInput', 'Observation', 'Claim', 'Finding', 'SourceRelationship', 'SecondReview'),
  table('EvidenceVersion', 'STAYS', 'Version numbers and fingerprints of files', 'Holds ids, numbers and the SHA-256 only. The table refuses deletion. Every earlier version of a document is a file of its own and is counted under the files.'),

  // Recordings
  table('MediaLinkReview', 'REMOVE', 'Decisions on pictures that look like a frame'),
  table('MediaFrameLink', 'REMOVE', 'Pictures that look like a frame of a recording'),
  table('MediaFrame', 'REMOVE', 'Fingerprints of video frames'),
  table('MediaClockCorrection', 'REMOVE', 'Officers\' statements about recording times'),
  table('MediaReading', 'REMOVE', 'What was read from recordings'),

  // The time before upload, and which file is the FIR: these five tables refuse deletion
  appendOnly('TimeExplanation', 'Officers\' explanations of the time before upload'),
  appendOnly('CollectionStatement', 'Officers\' statements about how files were collected'),
  appendOnly('FileTimeReading', 'Times found inside files'),
  appendOnly('CaseFirChoice', 'Which file is the FIR of the case'),
  appendOnly('FirAnswer', 'Officers\' answers on whether a file is an FIR'),

  // Written or handed in by the designations of D-121: these two tables refuse deletion
  appendOnly('ExpertOpinion', 'Opinions of forensic experts on files'),
  appendOnly('UploadReceipt', 'Receipts of files handed in by accounts that may only upload'),

  // What was read from the files
  table('SecondReading', 'REMOVE', 'What the second reader outside the network said about files', 'What it was sent is under the outside model services. The spending of a month is counted from these rows.'),
  table('EvidencePage', 'REMOVE', 'Words and layout of each page, with the comparison of text and picture', SHARED),
  table('EvidencePageReading', 'REMOVE', 'Pages of files that are still being read', SHARED),
  table('ExtractedEntity', 'REMOVE', 'Names and numbers found in files', SHARED),
  table('ExtractedRelation', 'REMOVE', 'Relations found in files', SHARED),
  table('EvidenceStageLog', 'REMOVE', 'Processing steps of files', SHARED),
  table('CaseNarrativeEmbedding', 'REMOVE', 'Pieces of text prepared for searching', SHARED),
  table('RejectedFacePair', 'REMOVE', 'Faces an officer said are not a person'),
  table('FaceEmbedding', 'REMOVE', 'Faces found in pictures', SHARED),
  table('FaceCluster', 'REMOVE', 'Groups of similar faces'),

  // Records and links between people and things
  table('PersonNameReading', 'REMOVE', 'Names as written in files', SHARED),
  table('PersonEvidenceMention', 'REMOVE', 'Which file names which person', SHARED),
  table('PersonUnmaskLog', 'REMOVE', 'Who opened a protected name', 'The audit log keeps an entry with officer, time and reason.'),
  appendOnly('PersonProtectionMark', 'Who marked a person as protected, or took it back, and why'),
  table('PersonCase', 'REMOVE', 'People\'s parts in the case'),
  table('EntityResolutionCandidate', 'REMOVE', 'Proposed identity matches', SHARED),
  table('PersonMerge', 'REMOVE', 'Joined person records, with a copy of the earlier record', SHARED),
  table('CallRecord', 'REMOVE', 'Calls'),
  table('Transaction', 'REMOVE', 'Bank transfers'),
  table('CoOccurrence', 'REMOVE', 'People seen together'),
  table('PhysicalProximity', 'REMOVE', 'People seen at a place', SHARED),
  table('FamilyOrAssociate', 'REMOVE', 'Family and associates', SHARED),
  table('Ownership', 'REMOVE', 'Who uses which phone, account or vehicle', SHARED),
  table('PhoneDeviceHistory', 'REMOVE', 'Devices of a phone number', `${SHARED} Rows of a shared number join several files and cannot be split.`),
  table('Phone', 'REMOVE', 'Phone numbers', SHARED),
  table('PaymentHandle', 'REMOVE', 'UPI addresses', SHARED),
  table('BankAccount', 'REMOVE', 'Bank accounts', SHARED),
  table('Vehicle', 'REMOVE', 'Vehicles', SHARED),
  table('Location', 'REMOVE', 'Places', SHARED),
  table('Person', 'REMOVE', 'People', SHARED, ['PersonProtectionMark']),
  table('OffenceSectionOnCase', 'REMOVE', 'Offence sections of the case'),
  table('ViewerToken', 'REMOVE', 'Passes to view a page, valid for a minute', SHARED),

  // Recordings that arrived in parts
  table('RecordingUploadPart', 'REMOVE', 'Fingerprints of the parts of large recordings'),
  table('RecordingUpload', 'REMOVE', 'Uploads of large recordings, with file names', 'An unfinished one has parts in the file store. Cancel it first, or wait until its time is over.'),

  // Stored objects, then the rows that hold their names
  other('files-exports', 'FILES', 'REMOVE', 'Export packages in the file store'),
  other('files-derived', 'FILES', 'REMOVE', 'Texts, tables, pictures and overviews made from files', SHARED),
  other('files-copies', 'FILES', 'REMOVE', 'Files still in quarantine, and working copies', 'A working copy is made again from the original when something reads the file, so it has to go before the original does.'),
  other('files-original', 'FILES', 'REMOVE', 'Original files, every version', 'A file that another case relies on stays. The same file uploaded to another case is a separate copy there and stays too.'),
  other('files-older-objects', 'OUTSIDE', 'BY_HAND', 'Older object versions, locked objects and broken uploads in the file store', 'The bucket was not listed. If it keeps versions or locks objects, they outlive a normal removal.'),
  table('EvidenceArtifact', 'REMOVE', 'List of the objects made from files', SHARED),
  table('EvidenceFile', 'CLEAR', 'File records', 'The row stays with its id and SHA-256, so that the ledger, the receipts and the access records still point to something. Name, storage name and results would be taken out. Version, receipt and access rows refuse its removal.'),
  table('FirIntake', 'CLEAR', 'Receipts of an FIR given before the case was registered', 'The row stays with its id and SHA-256, because the table refuses deletion. The file name would be taken out. An FIR that never got a case belongs to none; its own time limit takes its file away.'),
  table('Case', 'CLEAR', 'The case record', 'The row stays with its id only. FIR number, narrative, place and times would be taken out.'),

  // What stays
  table('CaseAssignment', 'STAYS', 'Officers of the case', WHO_HAD_ACCESS),
  table('BreakGlassGrant', 'STAYS', 'Emergency access and its review', WHO_HAD_ACCESS),
  table('AccessRequest', 'STAYS', 'Requests for access', WHO_HAD_ACCESS),
  table('AccessRequestItem', 'STAYS', 'Files in requests for access', WHO_HAD_ACCESS),
  table('ApprovalStep', 'STAYS', 'Decisions on requests for access', WHO_HAD_ACCESS),
  table('AccessGrant', 'STAYS', 'Granted access', WHO_HAD_ACCESS),
  table('DownloadReceipt', 'STAYS', 'Receipts of handed-out copies', 'Shows who holds a copy. Holds ids and the fingerprint of the copy.'),
  table('CaseExport', 'STAYS', 'List of exports', 'Shows who exported the case, who approved it and why, with the fingerprint and signature. Reasons are free text and may name the case. The package itself is counted under the file store.'),
  table('PackageRelease', 'STAYS', 'Packages released to public prosecutors', 'Shows which prosecutor could open which package, until when and why. Reasons are free text and may name the case.'),
  table('WarrantRequest', 'STAYS', 'Requests for warrants', 'The legal basis for what was done. It is free text and may name people.'),
  table('WarrantAccess', 'STAYS', 'Granted warrants', 'The legal basis for what was done.'),
  table('LedgerAnchor', 'STAYS', 'References to ledger entries', 'Holds ids only.'),
  table('SecurityAlert', 'STAYS', 'Security alerts that name the case', 'About officers. Holds ids only.'),
  table('StoredFileCheck', 'STAYS', 'Checks of the stored files', 'Holds ids, sizes, times and a fingerprint only.'),
  table('StoredCopy', 'STAYS', 'Where each file lies in the file store, and when it was last compared', 'Holds ids, storage names, sizes, times and fingerprints only.'),
  table('AnnouncedWrite', 'STAYS', 'What the application wrote to or removed from the file store', 'Holds storage names and times only. Without it, its own writes would look like those of somebody else.'),
  table('OutsideChange', 'STAYS', 'Changes made outside the application', 'Shows that a file or a row was changed without the application, and who looked at it. Notes are free text and may name the case.'),
  table('DirectRowChange', 'STAYS', 'Rows that were changed directly in the database', 'Holds ids, names of columns, accounts and fingerprints, no text of the case. The table refuses deletion.'),
  table('DirectRecord', 'STAYS', 'Records of direct access to the file store and the database', 'Holds storage names, ids, accounts and fingerprints, no text of the case. The table refuses deletion, and each record is chained to the one before.'),
  table('AuditLog', 'STAYS', 'Audit log entries that name the case', 'The database refuses to change or delete an entry, and each one is chained to the one before. Reasons in it are free text. Entries about a person or an account may not name the case.'),
  table('CrimeZoneScore', 'STAYS', 'Scores of map areas', 'No single case can be read from them. They would have to be worked out again.'),
  table('CellTower', 'STAYS', 'Cell towers', 'One list for every case.'),
  table('ErasureRequest', 'STAYS', 'Erasure requests', 'The record of this procedure. The reason is free text.'),
  table('ErasureStep', 'STAYS', 'Steps of rehearsals', 'Holds counts only.'),
  other('ledger', 'OUTSIDE', 'STAYS', 'Hashes in the ledger', 'The chain breaks if an entry is taken out. It holds SHA-256 hashes and ids, no file and no text. A hash can still show that somebody has the same file.'),
  other('backups', 'OUTSIDE', 'STAYS', 'Backups', 'They hold everything until they expire. A restore would bring the data back, so an erasure would have to be repeated after one.'),

  // Free text or systems the server cannot search by case
  table('PreliminaryInquiry', 'BY_HAND', 'Reasons for searches across cases', 'Free text without a link to a case. Somebody has to read them.'),
  table('InsiderCase', 'BY_HAND', 'Inquiries about officers', 'Free text without a link to a case. Somebody has to read them.'),
  table('SavedPlaybook', 'BY_HAND', 'Saved lists of steps', 'Free content without a link to a case. Somebody has to read them.'),
  other('job-history', 'OUTSIDE', 'BY_HAND', 'History of the job service', 'Inngest keeps the jobs it was sent, with ids and file names, for a time set there.'),
  other('server-memory', 'OUTSIDE', 'BY_HAND', 'Memory and temporary folders of running services', 'Open chats stay in memory until the server is restarted.'),
  other('logs', 'OUTSIDE', 'BY_HAND', 'Server logs and error reports', 'They should hold ids only. How long they are kept is set where they are collected.'),
  other('copies-handed-out', 'OUTSIDE', 'BY_HAND', 'Downloads, exports and prints outside the system', 'The receipts and the export list show who has one. Nobody can call them back from here.'),
  other('outside-models', 'OUTSIDE', 'BY_HAND', 'Text sent to outside model services', 'Only if the setting for outgoing data ever allowed it. The provider would have to be asked.'),
] as const satisfies readonly Place[];

export type PlaceId = (typeof PLACES)[number]['id'];

/** Accounts, settings and reference lists. */
export const NO_CASE_DATA: readonly Prisma.ModelName[] = [
  'User', 'Session', 'Account', 'Verification', 'TwoFactor', 'Passkey', 'InvitedUser', 'RegisteredDevice', 'PoliceStation',
  'RecertificationCampaign', 'OffenceSection', 'ImportProfile', 'RetentionPolicy', 'DirectAccount', 'DirectWatch', 'SecondReaderApproval',
  // About accounts: who was blocked in an emergency, by whom and why
  'EmergencyBlock',
  // About officers, by number or by the id of an audit entry
  'DownloadBudget', 'ActivityCounter', 'UserRiskScore', 'ConflictDeclaration', 'RandomReview', 'InsiderRestriction',
  // Used browser checks and tries to sign in, kept for minutes and without a name
  'UsedBrowserCheck', 'SignInCount',
  // Made-up decoys
  'TripwireRecord', 'TripwireHit',
];
