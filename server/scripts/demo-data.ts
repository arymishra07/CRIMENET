/**
 * Static synthetic entities and helpers for CrimeNet Sandbox Demo (Task U8)
 * Kept separate to ensure all script source files remain well under 400 lines.
 */

import {
  syncPersonNode,
  syncCallEdge,
  syncTransactionEdge,
  syncOwnershipEdge,
} from '../src/graph/writer/index.js';
import {
  Role,
  CaseStatus,
  CaseClassification,
  EvidenceSourceType,
  PersonStatus,
  PersonRoleInCase,
  PersonSensitivity,
  OwnedAssetType,
  SourceReliabilityTier,
} from '../src/generated/prisma/enums.js';

export const DEMO_STATIONS = [
  {
    id: 'station-1',
    name: 'Mumbai Central Police Station',
    code: 'MH-01',
    district: 'Mumbai City',
    state: 'Maharashtra',
    dutyOfficerContact: '+912223080101',
  },
  {
    id: 'station-2',
    name: 'Bandra Cyber & Anti-Extortion Cell',
    code: 'MH-02',
    district: 'Mumbai Suburban',
    state: 'Maharashtra',
    dutyOfficerContact: '+912226400202',
  },
];

export const DEMO_USERS = [
  { id: 'user-admin', email: 'admin@crimenet.demo', name: 'Super Admin', role: Role.ADMIN, stationId: 'station-1' },
  { id: 'user-supervisor', email: 'supervisor@crimenet.demo', name: 'ACP Vikram Deshmukh', role: Role.SUPERVISOR, stationId: 'station-1' },
  { id: 'user-inspector1', email: 'inspector1@crimenet.demo', name: 'PI Rajesh Patil', role: Role.INSPECTOR, stationId: 'station-1' },
  { id: 'user-auditor', email: 'auditor@crimenet.demo', name: 'Vigilance Auditor Nair', role: Role.AUDIT_LOGGER, stationId: 'station-1' },
];

export function getDemoCases(baseDate: Date) {
  return [
    {
      id: 'case-demo-1',
      firNumber: 'FIR-2024-MH-4019',
      firYear: 2024,
      policeStationId: 'station-1',
      offenseType: 'Armed Robbery & Syndicate Conspiracy (BNS s.309 / s.111)',
      narrative: 'High-value armed robbery at Bandra Jewelry Mart involving coordinated cell phones and shell bank accounts linked to syndicate operative Rahul Sharma alias "R.S. Bhai". Multiple CDR interactions and hawala transfers observed 48 hours prior to the heist.',
      status: CaseStatus.OPEN,
      classification: CaseClassification.ROUTINE,
      latitude: 19.0596,
      longitude: 72.8295,
      occurredAt: new Date(baseDate.getTime() - 72 * 3600 * 1000),
      registeredAt: new Date(baseDate.getTime() - 48 * 3600 * 1000),
    },
    {
      id: 'case-demo-2',
      firNumber: 'FIR-2024-MH-2088',
      firYear: 2024,
      policeStationId: 'station-2',
      offenseType: 'Inter-state Contraband & Hawala Network',
      narrative: 'Surveillance operation targeting cross-border hawala conduits and encrypted communication networks originating from port terminals.',
      status: CaseStatus.UNDER_INVESTIGATION,
      classification: CaseClassification.SENSITIVE,
      latitude: 18.9500,
      longitude: 72.8400,
      occurredAt: new Date(baseDate.getTime() - 240 * 3600 * 1000),
      registeredAt: new Date(baseDate.getTime() - 216 * 3600 * 1000),
    },
  ];
}

/** Made-up files. The loader stores this text and fingerprints what it stored; nothing is pre-written. */
export const DEMO_EVIDENCE = [
  {
    id: 'ev-fir-4019',
    caseId: 'case-demo-1',
    originalFileName: 'FIR_2024_4019_sample.txt',
    storageKey: 'evidence/case-demo-1/fir_4019.txt',
    sourceType: EvidenceSourceType.FIR,
    uploadedById: 'user-inspector1',
    text: 'FICTIONAL SAMPLE. No real person, account or event.\nFIR 4019/2024: a fictional armed robbery at a jewellery shop.\n',
  },
  {
    id: 'ev-cdr-4019',
    caseId: 'case-demo-1',
    originalFileName: 'CDR_sample.csv.txt',
    storageKey: 'evidence/case-demo-1/cdr_4019.txt',
    sourceType: EvidenceSourceType.CDR,
    uploadedById: 'user-inspector1',
    text: 'FICTIONAL SAMPLE. No real person, account or event.\ncaller,callee,seconds\n+919820123456,+919820987654,240\n',
  },
  {
    id: 'ev-hawala-2088',
    caseId: 'case-demo-2',
    originalFileName: 'Port_Terminal_Ledger_sample.txt',
    storageKey: 'evidence/case-demo-2/hawala_2088.txt',
    sourceType: EvidenceSourceType.BANK_STATEMENT,
    uploadedById: 'user-supervisor',
    text: 'FICTIONAL SAMPLE. No real person, account or event.\nfrom,to,amount\nACC9988776655,ACC1122334455,250000\n',
  },
];

export const DEMO_PERSONS = [
  { id: 'p-rahul', fullName: 'Rahul Sharma', aliases: ['R.S. Bhai', 'Chhota Rahul'], status: PersonStatus.IDENTIFIED },
  { id: 'p-vikram', fullName: 'Vikram Malhotra', aliases: ['Vicky'], status: PersonStatus.IDENTIFIED },
  { id: 'p-amitabh', fullName: 'Amitabh Sen', aliases: ['Munna'], status: PersonStatus.IDENTIFIED },
  { id: 'p-alias-bhai', fullName: 'R. S. alias Bhai', aliases: [], status: PersonStatus.UNIDENTIFIED },
];

export const DEMO_PERSON_CASES = [
  { personId: 'p-rahul', caseId: 'case-demo-1', role: PersonRoleInCase.SUSPECT, sensitivity: PersonSensitivity.NONE },
  { personId: 'p-vikram', caseId: 'case-demo-1', role: PersonRoleInCase.ASSOCIATE, sensitivity: PersonSensitivity.NONE },
  { personId: 'p-amitabh', caseId: 'case-demo-1', role: PersonRoleInCase.WITNESS, sensitivity: PersonSensitivity.NONE },
];

export const DEMO_PHONES = [
  { id: 'phone-rahul', number: '+919820123456', carrier: 'Jio 5G' },
  { id: 'phone-vikram', number: '+919820987654', carrier: 'Airtel' },
  { id: 'phone-amitabh', number: '+919820555111', carrier: 'Vodafone Idea' },
];

export const DEMO_ACCOUNTS = [
  { id: 'acc-rahul', accountNumber: 'ACC9988776655', ifsc: 'HDFC0001234', bankName: 'HDFC Bank', holderName: 'Rahul Sharma' },
  { id: 'acc-vikram', accountNumber: 'ACC1122334455', ifsc: 'ICIC0005678', bankName: 'ICICI Bank', holderName: 'Vikram Malhotra' },
];

export const DEMO_OWNERSHIPS = [
  { id: 'own-rahul-phone', personId: 'p-rahul', assetType: OwnedAssetType.PHONE, phoneId: 'phone-rahul', confirmed: true, reliability: SourceReliabilityTier.HIGH },
  { id: 'own-rahul-acc', personId: 'p-rahul', assetType: OwnedAssetType.BANK_ACCOUNT, bankAccountId: 'acc-rahul', confirmed: true, reliability: SourceReliabilityTier.HIGH },
  { id: 'own-vikram-phone', personId: 'p-vikram', assetType: OwnedAssetType.PHONE, phoneId: 'phone-vikram', confirmed: true, reliability: SourceReliabilityTier.HIGH },
  { id: 'own-vikram-acc', personId: 'p-vikram', assetType: OwnedAssetType.BANK_ACCOUNT, bankAccountId: 'acc-vikram', confirmed: true, reliability: SourceReliabilityTier.HIGH },
];

export function getDemoCalls(baseDate: Date) {
  return [
    { id: 'call-1', callerId: 'phone-rahul', calleeId: 'phone-vikram', offsetHours: -50, dur: 240, hash: 'h-call-1' },
    { id: 'call-2', callerId: 'phone-vikram', calleeId: 'phone-rahul', offsetHours: -49, dur: 180, hash: 'h-call-2' },
    { id: 'call-3', callerId: 'phone-rahul', calleeId: 'phone-amitabh', offsetHours: -48, dur: 95, hash: 'h-call-3' },
    { id: 'call-4', callerId: 'phone-vikram', calleeId: 'phone-amitabh', offsetHours: -47, dur: 310, hash: 'h-call-4' },
    { id: 'call-5', callerId: 'phone-rahul', calleeId: 'phone-vikram', offsetHours: -26, dur: 420, hash: 'h-call-5' },
  ];
}

export function getDemoTransactions(baseDate: Date) {
  return [
    { id: 'tx-1', fromId: 'acc-rahul', toId: 'acc-vikram', amount: 250000, offsetHours: -55, hash: 'tx-hash-01' },
    { id: 'tx-2', fromId: 'acc-rahul', toId: 'acc-vikram', amount: 125000, offsetHours: -30, hash: 'tx-hash-02' },
  ];
}

/** Returns what could not be removed, so the loader never reports a clean-up that did not happen. */
export async function cleanDemoEntities(prismaClient: any): Promise<string[]> {
  const errors: string[] = [];
  const failed = (err: unknown) => void errors.push(err instanceof Error ? err.message : String(err));
  await prismaClient.accessRequestItem.deleteMany({
    where: { request: { linkedCaseId: { in: ['case-demo-1', 'case-demo-2'] } } },
  }).catch(failed);
  await prismaClient.accessRequest.deleteMany({
    where: { linkedCaseId: { in: ['case-demo-1', 'case-demo-2'] } },
  }).catch(failed);
  await prismaClient.entityResolutionCandidate.deleteMany({
    where: { sourcePersonId: 'p-alias-bhai' },
  }).catch(failed);
  await prismaClient.callRecord.deleteMany({
    where: { caseId: { in: ['case-demo-1', 'case-demo-2'] } },
  }).catch(failed);
  await prismaClient.transaction.deleteMany({
    where: { caseId: { in: ['case-demo-1', 'case-demo-2'] } },
  }).catch(failed);
  await prismaClient.ownership.deleteMany({
    where: { personId: { in: ['p-rahul', 'p-vikram', 'p-amitabh', 'p-alias-bhai'] } },
  }).catch(failed);
  await prismaClient.personCase.deleteMany({
    where: { caseId: { in: ['case-demo-1', 'case-demo-2'] } },
  }).catch(failed);
  await prismaClient.evidencePage.deleteMany({
    where: { evidenceFile: { caseId: { in: ['case-demo-1', 'case-demo-2'] } } },
  }).catch(failed);
  await prismaClient.evidenceFile.deleteMany({
    where: { caseId: { in: ['case-demo-1', 'case-demo-2'] } },
  }).catch(failed);
  await prismaClient.caseAssignment.deleteMany({
    where: { caseId: { in: ['case-demo-1', 'case-demo-2'] } },
  }).catch(failed);
  await prismaClient.case.deleteMany({
    where: { id: { in: ['case-demo-1', 'case-demo-2'] } },
  }).catch(failed);
  return errors;
}

export async function syncDemoGraph(baseDate: Date): Promise<void> {
  for (const p of DEMO_PERSONS) {
    if (p.id !== 'p-alias-bhai') {
      await syncPersonNode({ id: p.id, fullName: p.fullName, aliases: p.aliases, status: p.status, isMinor: false, updatedAt: baseDate });
    }
  }

  await syncOwnershipEdge({ id: 'own-1', personId: 'p-rahul', assetType: 'PHONE', assetId: 'phone-rahul', assetLabel: 'Phone', createdAt: baseDate });
  await syncOwnershipEdge({ id: 'own-2', personId: 'p-rahul', assetType: 'BANK_ACCOUNT', assetId: 'acc-rahul', assetLabel: 'BankAccount', createdAt: baseDate });
  await syncOwnershipEdge({ id: 'own-3', personId: 'p-vikram', assetType: 'PHONE', assetId: 'phone-vikram', assetLabel: 'Phone', createdAt: baseDate });
  await syncOwnershipEdge({ id: 'own-4', personId: 'p-vikram', assetType: 'BANK_ACCOUNT', assetId: 'acc-vikram', assetLabel: 'BankAccount', createdAt: baseDate });

  await syncCallEdge({
    id: 'call-edge-1',
    caseId: 'case-demo-1',
    callerPhoneId: 'phone-rahul',
    callerPhoneNumber: '+919820123456',
    calleePhoneId: 'phone-vikram',
    calleePhoneNumber: '+919820987654',
    occurredAt: new Date(baseDate.getTime() - 50 * 3600 * 1000),
    durationSeconds: 240,
    confidenceScore: 0.95,
    sourceEvidenceId: 'ev-cdr-4019',
  });

  await syncTransactionEdge({
    id: 'tx-edge-1',
    caseId: 'case-demo-1',
    fromAccountId: 'acc-rahul',
    fromAccountNumber: 'ACC9988776655',
    toAccountId: 'acc-vikram',
    toAccountNumber: 'ACC1122334455',
    amount: 250000,
    occurredAt: new Date(baseDate.getTime() - 55 * 3600 * 1000),
    confidenceScore: 0.98,
    sourceEvidenceId: 'ev-fir-4019',
  });
}
