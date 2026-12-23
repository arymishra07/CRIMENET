/**
 * CrimeNet Sandbox Demo Dataset Loader (Task U8)
 *
 * Provides a flagged CLI to seed the database with synthetic demo data
 * for end-to-end judge walkthroughs and local QA.
 *
 * NEVER run or include in production environments.
 *
 * Usage:
 *   bun run scripts/sandbox-demo.ts --seed
 *   bun run scripts/sandbox-demo.ts --seed --reset
 */

import { createHash } from 'node:crypto';
import prisma from '../src/lib/db.js';
import { audit } from '../src/audit/audit.service.js';
import { uploadStream } from '../src/storage/object-store.js';
import { env } from '../src/env.js';
import { readEnvVar } from '../src/config/raw-env.js';
import {
  CaseAssignmentRole,
  SourceReliabilityTier,
  CallType,
  TransactionMode,
  TransactionDirection,
  AccessRequestStatus,
  AccessItemStatus,
  AccessLevel,
  PurposeCode,
  Urgency,
  AuditAction,
  ActorType,
  Outcome,
  InviteStatus,
  ProcessingStatus,
  EvidenceOrigin,
} from '../src/generated/prisma/enums.js';
import {
  DEMO_STATIONS,
  DEMO_USERS,
  getDemoCases,
  DEMO_EVIDENCE,
  DEMO_PERSONS,
  DEMO_PERSON_CASES,
  DEMO_PHONES,
  DEMO_ACCOUNTS,
  DEMO_OWNERSHIPS,
  getDemoCalls,
  getDemoTransactions,
  cleanDemoEntities,
  syncDemoGraph,
} from './demo-data.js';

// ─── 1. Production Guard ─────────────────────────────────────────────────────
if (
  env.NODE_ENV === 'production' ||
  readEnvVar('CRIMENET_ENV') === 'production'
) {
  console.error('❌ FATAL: Sandbox demo seeding is strictly prohibited in production environments.');
  process.exit(1);
}

// ─── 2. CLI Options ──────────────────────────────────────────────────────────
const args = process.argv.slice(2);
const hasSeedFlag = args.includes('--seed') || args.includes('--load');
const hasResetFlag = args.includes('--reset');

if (!hasSeedFlag) {
  console.log(`
╔════════════════════════════════════════════════════════════════════════╗
║                   CrimeNet Sandbox Demo Loader                         ║
╚════════════════════════════════════════════════════════════════════════╝

Usage:
  bun run scripts/sandbox-demo.ts --seed [options]

Options:
  --seed        Execute synthetic dataset seeding
  --reset       Clean previous demo entities before seeding (fresh demo)
  --help        Show this help message

Examples:
  bun run scripts/sandbox-demo.ts --seed
  bun run scripts/sandbox-demo.ts --seed --reset

Safety Notice:
  This script is exclusively for development and demo sandbox instances.
  Production environments will reject execution.
`);
  process.exit(0);
}

// ─── 3. Seed Implementation ──────────────────────────────────────────────────
async function runSandboxSeed() {
  console.log('🚀 Initializing CrimeNet Sandbox Demo Seeder...');
  const baseDate = new Date();

  if (hasResetFlag) {
    console.log('🧹 --reset specified: cleaning previous demo entities...');
    const errors = await cleanDemoEntities(prisma);
    if (errors.length > 0) throw new Error(`Clean-up failed: ${errors.join('; ')}`);
    console.log('✨ Cleanup complete.');
  }

  // A. Stations
  console.log('🏢 Creating Police Stations...');
  for (const st of DEMO_STATIONS) {
    await prisma.policeStation.upsert({
      where: { id: st.id },
      update: {},
      create: st,
    });
  }

  // B. Users & Invited Users
  console.log('👥 Provisioning Demo Users...');
  for (const u of DEMO_USERS) {
    await prisma.user.upsert({
      where: { email: u.email },
      update: { role: u.role, policeStationId: u.stationId, emailVerified: true },
      create: {
        id: u.id,
        email: u.email,
        name: u.name,
        role: u.role,
        policeStationId: u.stationId,
        emailVerified: true,
      },
    });

    await prisma.invitedUser.upsert({
      where: { email: u.email },
      update: { role: u.role, status: InviteStatus.ACTIVE },
      create: {
        email: u.email,
        role: u.role,
        policeStationId: u.stationId,
        status: InviteStatus.ACTIVE,
        invitedById: 'user-admin',
        expiresAt: new Date(baseDate.getTime() + 365 * 24 * 60 * 60 * 1000),
      },
    });
  }

  // C. Cases
  console.log('📁 Creating Demo Cases (FIR-2024-MH-4019 and FIR-2024-MH-2088)...');
  const demoCases = getDemoCases(baseDate);
  for (const c of demoCases) {
    await prisma.case.upsert({
      where: { id: c.id },
      update: {},
      create: c,
    });
  }

  // D. Case Assignments
  console.log('🔑 Setting Case Assignments...');
  await prisma.caseAssignment.upsert({
    where: { caseId_userId: { caseId: 'case-demo-1', userId: 'user-inspector1' } },
    update: { role: CaseAssignmentRole.OWNER },
    create: { caseId: 'case-demo-1', userId: 'user-inspector1', role: CaseAssignmentRole.OWNER, grantedById: 'user-admin' },
  });

  await prisma.caseAssignment.upsert({
    where: { caseId_userId: { caseId: 'case-demo-1', userId: 'user-supervisor' } },
    update: { role: CaseAssignmentRole.CO_INVESTIGATOR },
    create: { caseId: 'case-demo-1', userId: 'user-supervisor', role: CaseAssignmentRole.CO_INVESTIGATOR, grantedById: 'user-admin' },
  });

  await prisma.caseAssignment.upsert({
    where: { caseId_userId: { caseId: 'case-demo-2', userId: 'user-supervisor' } },
    update: { role: CaseAssignmentRole.OWNER },
    create: { caseId: 'case-demo-2', userId: 'user-supervisor', role: CaseAssignmentRole.OWNER, grantedById: 'user-admin' },
  });

  // E. Evidence Files
  console.log('📄 Creating Seeded Evidence Files...');
  for (const { text, ...file } of DEMO_EVIDENCE) {
    const body = Buffer.from(text, 'utf8');
    await uploadStream(file.storageKey, body, 'text/plain');
    const data = {
      ...file,
      declaredMimeType: 'text/plain',
      detectedMimeType: 'text/plain',
      sizeBytes: BigInt(body.length),
      sha256Hash: createHash('sha256').update(body).digest('hex'),
      sha512Hash: createHash('sha512').update(body).digest('hex'),
      processingStatus: ProcessingStatus.UPLOADED, // stored, but nothing has read it
      origin: EvidenceOrigin.UPLOAD,
    };
    await prisma.evidenceFile.upsert({ where: { id: file.id }, update: data, create: data });
  }

  // F. Entities (Persons, Phones, Accounts, Ownerships)
  console.log('👤 Provisioning Entities & Graph Nodes...');
  for (const p of DEMO_PERSONS) {
    await prisma.person.upsert({ where: { id: p.id }, update: {}, create: p });
  }

  for (const pc of DEMO_PERSON_CASES) {
    await prisma.personCase.upsert({
      where: { personId_caseId_role: { personId: pc.personId, caseId: pc.caseId, role: pc.role } },
      update: {},
      create: pc,
    });
  }

  for (const ph of DEMO_PHONES) {
    await prisma.phone.upsert({ where: { id: ph.id }, update: {}, create: ph });
  }

  for (const acc of DEMO_ACCOUNTS) {
    await prisma.bankAccount.upsert({
      where: { id: acc.id },
      update: {},
      create: acc,
    });
  }

  for (const own of DEMO_OWNERSHIPS) {
    await prisma.ownership.upsert({
      where: { id: own.id },
      update: {},
      create: {
        id: own.id,
        personId: own.personId,
        assetType: own.assetType,
        phoneId: own.phoneId ?? null,
        bankAccountId: own.bankAccountId ?? null,
        confirmed: own.confirmed,
        reliability: own.reliability,
      },
    });
  }

  // G. Call Records (CDR)
  console.log('📞 Seeding Call Records & CDR Data...');
  const calls = getDemoCalls(baseDate);
  for (const c of calls) {
    const occurredAt = new Date(baseDate.getTime() + c.offsetHours * 3600 * 1000);
    await prisma.callRecord.upsert({
      where: { id: c.id },
      update: {},
      create: {
        id: c.id,
        caseId: 'case-demo-1',
        callerPhoneId: c.callerId,
        calleePhoneId: c.calleeId,
        occurredAt,
        durationSeconds: c.dur,
        callType: CallType.VOICE_MO,
        rawRowHash: c.hash,
        reliability: SourceReliabilityTier.CORROBORATED,
        confidenceScore: 0.95,
        sourceEvidenceId: 'ev-cdr-4019',
      },
    });
  }

  // H. Transactions
  console.log('💳 Seeding Financial Transactions...');
  const transactions = getDemoTransactions(baseDate);
  for (const t of transactions) {
    const occurredAt = new Date(baseDate.getTime() + t.offsetHours * 3600 * 1000);
    await prisma.transaction.upsert({
      where: { id: t.id },
      update: {},
      create: {
        id: t.id,
        caseId: 'case-demo-1',
        fromAccountId: t.fromId,
        toAccountId: t.toId,
        amount: t.amount,
        mode: TransactionMode.IMPS,
        direction: TransactionDirection.DEBIT,
        rawRowHash: t.hash,
        occurredAt,
        reliability: SourceReliabilityTier.HIGH,
        confidenceScore: 0.98,
        sourceEvidenceId: 'ev-fir-4019',
      },
    });
  }

  // I. Entity Resolution Candidate
  console.log('🔍 Creating Entity Resolution Candidate (Same Face / Dual Identity)...');
  await prisma.entityResolutionCandidate.upsert({
    where: { id: 'er-candidate-rahul-bhai' },
    update: {},
    create: {
      id: 'er-candidate-rahul-bhai',
      entityType: 'PERSON',
      sourcePersonId: 'p-alias-bhai',
      candidatePersonId: 'p-rahul',
      matchMethod: 'FACE_EMBEDDING',
      confidenceScore: 0.96,
      status: 'PENDING',
      caseId: 'case-demo-1',
    },
  });

  // J. Cross-Scope Access Request
  console.log('🔐 Setting up Cross-Scope Access Request for Walkthrough...');
  const accessReq = await prisma.accessRequest.upsert({
    where: { id: 'req-demo-hawala' },
    update: {},
    create: {
      id: 'req-demo-hawala',
      requesterId: 'user-inspector1',
      linkedCaseId: 'case-demo-1',
      purposeCode: PurposeCode.ACTIVE_INVESTIGATION,
      justification: 'Cross-referencing hawala conduit accounts identified in CDR dump with Port terminal surveillance intercepts.',
      urgency: Urgency.ROUTINE,
      status: AccessRequestStatus.PENDING,
      slaDueAt: new Date(baseDate.getTime() + 48 * 3600 * 1000),
    },
  });

  await prisma.accessRequestItem.upsert({
    where: { requestId_evidenceFileId: { requestId: accessReq.id, evidenceFileId: 'ev-hawala-2088' } },
    update: {},
    create: {
      requestId: accessReq.id,
      evidenceFileId: 'ev-hawala-2088',
      requestedLevel: AccessLevel.VIEW,
      status: AccessItemStatus.PENDING,
    },
  });

  // K. Audit log: through the service, so the hash chain stays intact.
  console.log('🛡️ Recording the load in the audit log...');
  await audit.record({
    actorType: ActorType.SYSTEM,
    action: AuditAction.EVIDENCE_UPLOAD,
    outcome: Outcome.SUCCESS,
    caseId: 'case-demo-1',
    resourceType: 'evidence_file',
    resourceId: 'ev-fir-4019',
    metadata: { loadedBy: 'sandbox-demo' },
  });

  // L. Neo4j Graph Sync (Best Effort)
  console.log('🕸️ Syncing nodes and edges to Neo4j...');
  try {
    await syncDemoGraph(baseDate);
    console.log('✅ Graph sync succeeded.');
  } catch (err: any) {
    console.warn('⚠️ Neo4j sync bypassed (Neo4j may not be running):', err?.message || err);
  }

  console.log('\n🎉 Sandbox demo dataset loaded successfully!');
  console.log('Available Accounts:');
  console.log('  - inspector1@crimenet.demo (Investigating Officer, assigned to FIR-2024-MH-4019)');
  console.log('  - supervisor@crimenet.demo (ACP Approver, dual control)');
  console.log('  - admin@crimenet.demo      (System Admin)');
  console.log('  - auditor@crimenet.demo    (Vigilance Auditor)');
  console.log('Target Case ID: case-demo-1 (FIR-2024-MH-4019)\n');
}

runSandboxSeed()
  .catch((err) => {
    console.error('❌ Seeding failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
    process.exit(0); // the graph driver would otherwise keep the script running
  });
