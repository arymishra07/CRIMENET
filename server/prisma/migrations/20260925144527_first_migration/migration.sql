-- CreateEnum
CREATE TYPE "AccessLevel" AS ENUM ('VIEW', 'DOWNLOAD');

-- CreateEnum
CREATE TYPE "AccessRequestStatus" AS ENUM ('PENDING', 'IN_REVIEW', 'APPROVED', 'PARTIALLY_APPROVED', 'DENIED', 'WITHDRAWN', 'EXPIRED');

-- CreateEnum
CREATE TYPE "AccessItemStatus" AS ENUM ('PENDING', 'APPROVED', 'APPROVED_AS_VIEW', 'DENIED', 'INFO_REQUESTED');

-- CreateEnum
CREATE TYPE "Urgency" AS ENUM ('ROUTINE', 'URGENT');

-- CreateEnum
CREATE TYPE "PurposeCode" AS ENUM ('ACTIVE_INVESTIGATION', 'INTELLIGENCE_GATHERING', 'COURT_PROCEEDINGS', 'INTER_AGENCY_SHARING', 'SUPERVISORY_REVIEW', 'AUDIT');

-- CreateEnum
CREATE TYPE "AuditAction" AS ENUM ('READ', 'WRITE', 'ERASE', 'FACE_MATCH_QUERY', 'FACE_MATCH_CONFIRM', 'FACE_MATCH_REJECT', 'CASE_EXPORT', 'GRAPH_QUERY', 'NL_QUERY', 'LOGIN', 'LOGOUT', 'LOGIN_FAILED', 'WARRANT_ESCALATION', 'GRAPH_WRITE', 'BREAK_GLASS', 'INVITE_CREATE', 'INVITE_REVOKE', 'INVITE_RESEND', 'MFA_VERIFY', 'MFA_FAILED', 'CASE_CREATE', 'CASE_UPDATE', 'CASE_DELETE', 'EVIDENCE_UPLOAD', 'EVIDENCE_DOWNLOAD', 'EVIDENCE_VIEW', 'EVIDENCE_VERIFY', 'EVIDENCE_DELETE', 'FACE_SEARCH', 'ER_MERGE', 'ER_SPLIT', 'RAG_QUERY', 'SEARCH', 'EXPORT', 'WARRANT_APPROVE', 'WARRANT_REJECT', 'USER_CREATE', 'USER_UPDATE', 'USER_BAN', 'PERMISSION_DENIED', 'SYSTEM_TASK', 'CDR_QUERY', 'TOWER_DUMP', 'UNMASK_PERSON', 'MONEY_TRAIL_QUERY', 'OFFENCE_LINK', 'ACCESS_REQUESTED', 'ACCESS_DECIDED', 'ACCESS_GRANT_USED', 'ACCESS_GRANT_REVOKED', 'CROSS_SCOPE_SEARCH', 'PRELIMINARY_INQUIRY', 'ACCESS_BREAK_GLASS', 'VIEWER_TOKEN_ISSUED', 'EVIDENCE_VIEW_TILE', 'WATERMARK_EMBED', 'DOWNLOAD_RECEIPT', 'DOWNLOAD_BUDGET_EXCEEDED', 'TRIPWIRE_HIT', 'NETWORK_FENCE_DENIED', 'VOLUME_ALERT', 'TRIPWIRE_CREATE', 'TRIPWIRE_ROTATE');

-- CreateEnum
CREATE TYPE "ActorType" AS ENUM ('USER', 'SYSTEM', 'SERVICE');

-- CreateEnum
CREATE TYPE "Outcome" AS ENUM ('SUCCESS', 'DENIED', 'ERROR');

-- CreateEnum
CREATE TYPE "AlertStatus" AS ENUM ('OPEN', 'ACK', 'CLOSED');

-- CreateEnum
CREATE TYPE "Role" AS ENUM ('INSPECTOR', 'SUPERVISOR', 'ANALYST', 'FORENSIC_EXPERT', 'ADMIN', 'AUDIT_LOGGER');

-- CreateEnum
CREATE TYPE "CaseAssignmentRole" AS ENUM ('OWNER', 'CO_INVESTIGATOR', 'VIEWER');

-- CreateEnum
CREATE TYPE "InviteStatus" AS ENUM ('PENDING', 'ACTIVE', 'REVOKED');

-- CreateEnum
CREATE TYPE "CaseStatus" AS ENUM ('OPEN', 'UNDER_INVESTIGATION', 'CLOSED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "CaseClassification" AS ENUM ('ROUTINE', 'SENSITIVE', 'RESTRICTED');

-- CreateEnum
CREATE TYPE "PersonRoleInCase" AS ENUM ('SUSPECT', 'VICTIM', 'WITNESS', 'ASSOCIATE');

-- CreateEnum
CREATE TYPE "PersonSensitivity" AS ENUM ('NONE', 'VICTIM_SEXUAL_OFFENCE', 'CHILD_IN_CONFLICT', 'CHILD_VICTIM_WITNESS');

-- CreateEnum
CREATE TYPE "BudgetPeriod" AS ENUM ('DAY', 'WEEK');

-- CreateEnum
CREATE TYPE "TripwireResourceType" AS ENUM ('CASE', 'PERSON', 'PHONE', 'BANK_ACCOUNT', 'VEHICLE', 'EVIDENCE_FILE');

-- CreateEnum
CREATE TYPE "ActivityWindowType" AS ENUM ('HOUR', 'DAY');

-- CreateEnum
CREATE TYPE "SourceReliabilityTier" AS ENUM ('UNVERIFIED', 'LOW', 'MEDIUM', 'HIGH', 'CORROBORATED');

-- CreateEnum
CREATE TYPE "CallType" AS ENUM ('VOICE_MO', 'VOICE_MT', 'SMS_MO', 'SMS_MT', 'DATA', 'OTHER');

-- CreateEnum
CREATE TYPE "TransactionMode" AS ENUM ('UPI', 'IMPS', 'NEFT', 'RTGS', 'ATM', 'CHEQUE', 'CARD', 'OTHER');

-- CreateEnum
CREATE TYPE "TransactionDirection" AS ENUM ('CREDIT', 'DEBIT');

-- CreateEnum
CREATE TYPE "AssociationType" AS ENUM ('FAMILY', 'ASSOCIATE', 'KNOWN_CRIMINAL_LINK');

-- CreateEnum
CREATE TYPE "OwnedAssetType" AS ENUM ('PHONE', 'VEHICLE', 'BANK_ACCOUNT');

-- CreateEnum
CREATE TYPE "PersonStatus" AS ENUM ('IDENTIFIED', 'UNIDENTIFIED');

-- CreateEnum
CREATE TYPE "IdentitySource" AS ENUM ('CONFIRMED', 'FIR_INFERRED', 'MANUAL');

-- CreateEnum
CREATE TYPE "EvidenceSourceType" AS ENUM ('FIR', 'CDR', 'BANK_STATEMENT', 'SURVEILLANCE', 'SOCIAL_MEDIA', 'CRIMINAL_DB', 'PHOTO');

-- CreateEnum
CREATE TYPE "EvidenceOrigin" AS ENUM ('UPLOAD', 'CHAT', 'BULK');

-- CreateEnum
CREATE TYPE "ProcessingStatus" AS ENUM ('UPLOADED', 'SCANNING', 'QUEUED', 'PROCESSING', 'COMPLETED', 'FAILED', 'NEEDS_REVIEW', 'QUARANTINED');

-- CreateEnum
CREATE TYPE "RiskBand" AS ENUM ('GREEN', 'AMBER', 'RED');

-- CreateEnum
CREATE TYPE "ImportFileType" AS ENUM ('CDR', 'BANK_STATEMENT');

-- CreateEnum
CREATE TYPE "ConflictKind" AS ENUM ('RELATIVE', 'ASSOCIATE', 'FORMER_COLLEAGUE', 'OTHER');

-- CreateEnum
CREATE TYPE "RandomReviewVerdict" AS ENUM ('LEGITIMATE', 'QUESTIONABLE', 'ESCALATE');

-- CreateEnum
CREATE TYPE "InsiderCaseStatus" AS ENUM ('OPEN', 'CLOSED');

-- CreateEnum
CREATE TYPE "InsiderRestrictionType" AS ENUM ('EXPORT_FREEZE', 'VIEWER_ONLY', 'ACCOUNT_SUSPENSION');

-- CreateEnum
CREATE TYPE "InsiderRestrictionStatus" AS ENUM ('PENDING', 'ACTIVE', 'EXPIRED', 'REVOKED');

-- CreateEnum
CREATE TYPE "WarrantResource" AS ENUM ('FACE_SEARCH_CROSS_STATION', 'BULK_FINANCIAL_ACCESS', 'CROSS_STATION_ENTITY_RESOLUTION', 'CROSS_CASE_ER', 'TOWER_DUMP', 'SENSITIVE_PERSON_PROFILE', 'EXPORT_CASE_DATA');

-- CreateEnum
CREATE TYPE "WarrantStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'REVOKED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "ChatThreadStatus" AS ENUM ('ACTIVE', 'RESOLVED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "JournalEntryKind" AS ENUM ('QUERY', 'FINDING', 'DECISION', 'NOTE', 'EXPORT');

-- CreateEnum
CREATE TYPE "FactKind" AS ENUM ('FACT', 'HYPOTHESIS', 'DECISION', 'TODO');

-- CreateEnum
CREATE TYPE "FactSourceType" AS ENUM ('EVIDENCE', 'USER', 'AGENT_INFERENCE');

-- CreateEnum
CREATE TYPE "FactStatus" AS ENUM ('PROPOSED', 'CONFIRMED', 'REJECTED', 'SUPERSEDED');

-- CreateEnum
CREATE TYPE "OffenceAct" AS ENUM ('BNS', 'BNSS', 'IPC', 'SPECIAL');

-- CreateEnum
CREATE TYPE "RetentionAction" AS ENUM ('SOFT_DELETE', 'ERASE', 'ARCHIVE');

-- CreateEnum
CREATE TYPE "ErasureStatus" AS ENUM ('PENDING', 'APPROVED_PARTIAL', 'APPROVED_FULL', 'REJECTED', 'COMPLETED', 'FAILED');

-- CreateEnum
CREATE TYPE "RecertificationStatus" AS ENUM ('PENDING', 'COMPLETED');

-- CreateEnum
CREATE TYPE "ResolutionEntityType" AS ENUM ('PERSON');

-- CreateEnum
CREATE TYPE "ResolutionMatchMethod" AS ENUM ('FUZZY', 'PHONETIC', 'SECONDARY_SIGNAL', 'FACE_EMBEDDING');

-- CreateEnum
CREATE TYPE "ResolutionTier" AS ENUM ('HIGH', 'MEDIUM', 'LOW');

-- CreateEnum
CREATE TYPE "ResolutionStatus" AS ENUM ('PENDING', 'CONFIRMED', 'REJECTED');

-- CreateEnum
CREATE TYPE "FaceMatchStatus" AS ENUM ('PENDING', 'CONFIRMED', 'REJECTED');

-- CreateEnum
CREATE TYPE "FaceSourceKind" AS ENUM ('PHOTO', 'VIDEO_FRAME', 'DOC_EMBEDDED');

-- CreateEnum
CREATE TYPE "FaceDecisionReason" AS ENUM ('VISUAL_MATCH', 'VISUAL_MISMATCH', 'OTHER_BIOMETRIC', 'CONTEXTUAL', 'POOR_QUALITY');

-- CreateTable
CREATE TABLE "preliminary_inquiry" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "supervisorId" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "searchBudgetUsed" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "preliminary_inquiry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "access_request" (
    "id" TEXT NOT NULL,
    "requesterId" TEXT NOT NULL,
    "linkedCaseId" TEXT NOT NULL,
    "purposeCode" "PurposeCode" NOT NULL,
    "justification" TEXT NOT NULL,
    "urgency" "Urgency" NOT NULL DEFAULT 'ROUTINE',
    "status" "AccessRequestStatus" NOT NULL DEFAULT 'PENDING',
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "slaDueAt" TIMESTAMP(3) NOT NULL,
    "decidedAt" TIMESTAMP(3),
    "ledgerAnchorId" TEXT,

    CONSTRAINT "access_request_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "access_request_item" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "evidenceFileId" TEXT NOT NULL,
    "requestedLevel" "AccessLevel" NOT NULL,
    "status" "AccessItemStatus" NOT NULL DEFAULT 'PENDING',
    "decidedById" TEXT,
    "decisionReason" TEXT,
    "decidedAt" TIMESTAMP(3),

    CONSTRAINT "access_request_item_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approval_step" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "approverId" TEXT NOT NULL,
    "decision" TEXT,
    "at" TIMESTAMP(3),
    "mfaVerifiedAt" TIMESTAMP(3),
    "note" TEXT,

    CONSTRAINT "approval_step_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "access_grant" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "evidenceFileId" TEXT,
    "caseId" TEXT,
    "level" "AccessLevel" NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "revokedById" TEXT,
    "maxViews" INTEGER NOT NULL DEFAULT 100,
    "maxDownloads" INTEGER NOT NULL DEFAULT 5,
    "viewCount" INTEGER NOT NULL DEFAULT 0,
    "downloadCount" INTEGER NOT NULL DEFAULT 0,
    "watermarkProfile" TEXT,
    "requestItemId" TEXT,

    CONSTRAINT "access_grant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_log" (
    "id" TEXT NOT NULL,
    "seq" BIGSERIAL NOT NULL,
    "actorType" "ActorType" NOT NULL,
    "userId" TEXT,
    "action" "AuditAction" NOT NULL,
    "outcome" "Outcome" NOT NULL,
    "requestId" TEXT NOT NULL,
    "sessionId" TEXT,
    "userAgent" TEXT,
    "caseId" TEXT,
    "purpose" TEXT,
    "resourceType" TEXT NOT NULL,
    "resourceId" TEXT,
    "metadata" JSONB,
    "before" JSONB,
    "after" JSONB,
    "ipAddress" TEXT,
    "prevHash" TEXT,
    "entryHash" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_log_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "case_export" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "exportedById" TEXT NOT NULL,
    "filters" JSONB,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "storageKey" TEXT,
    "manifestHash" TEXT,
    "ed25519Signature" TEXT,
    "signingKeyFingerprint" TEXT,
    "ledgerAnchorId" TEXT,
    "ledgerTxId" TEXT,
    "errorMessage" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "case_export_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "security_alert" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "severity" TEXT NOT NULL,
    "evidence" JSONB NOT NULL,
    "status" "AlertStatus" NOT NULL DEFAULT 'OPEN',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ackById" TEXT,

    CONSTRAINT "security_alert_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "emailVerified" BOOLEAN NOT NULL DEFAULT false,
    "image" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "role" "Role",
    "policeStationId" TEXT,
    "banned" BOOLEAN NOT NULL DEFAULT false,
    "banReason" TEXT,
    "banExpires" TIMESTAMP(3),
    "monitoringNoticeAckAt" TIMESTAMP(3),

    CONSTRAINT "user_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "session" (
    "id" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "ipAddress" TEXT,
    "userAgent" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "account" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "providerId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "issuer" TEXT,
    "accessToken" TEXT,
    "refreshToken" TEXT,
    "idToken" TEXT,
    "accessTokenExpiresAt" TIMESTAMP(3),
    "refreshTokenExpiresAt" TIMESTAMP(3),
    "scope" TEXT,
    "password" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "account_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "verification" (
    "id" TEXT NOT NULL,
    "identifier" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "verification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invited_user" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "role" "Role" NOT NULL,
    "policeStationId" TEXT,
    "status" "InviteStatus" NOT NULL DEFAULT 'PENDING',
    "invitedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "activatedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "invited_user_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "case_assignment" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" "CaseAssignmentRole" NOT NULL,
    "grantedById" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "case_assignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "break_glass_grant" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "notifiedSupervisorId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "break_glass_grant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "twoFactor" (
    "id" TEXT NOT NULL,
    "secret" TEXT NOT NULL,
    "backupCodes" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "verified" BOOLEAN DEFAULT true,
    "failedVerificationCount" INTEGER DEFAULT 0,
    "lockedUntil" TIMESTAMP(3),

    CONSTRAINT "twoFactor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "passkey" (
    "id" TEXT NOT NULL,
    "name" TEXT,
    "publicKey" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "webauthnUserID" TEXT NOT NULL,
    "counter" INTEGER NOT NULL,
    "deviceType" TEXT NOT NULL,
    "backedUp" BOOLEAN NOT NULL,
    "transports" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "passkey_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "case" (
    "id" TEXT NOT NULL,
    "firNumber" TEXT NOT NULL,
    "firYear" INTEGER NOT NULL,
    "policeStationId" TEXT NOT NULL,
    "offenseType" TEXT NOT NULL,
    "offenceSectionId" TEXT,
    "narrative" TEXT NOT NULL,
    "status" "CaseStatus" NOT NULL DEFAULT 'OPEN',
    "classification" "CaseClassification" NOT NULL DEFAULT 'ROUTINE',
    "legalHold" BOOLEAN NOT NULL DEFAULT false,
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "registeredAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "graphVersion" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "case_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "analytics_snapshot" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "graphVersion" INTEGER NOT NULL,
    "payload" JSONB NOT NULL,
    "computedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "analytics_snapshot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "person_case" (
    "id" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "role" "PersonRoleInCase" NOT NULL,
    "sensitivity" "PersonSensitivity" NOT NULL DEFAULT 'NONE',
    "addedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "person_case_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "person_unmask_log" (
    "id" TEXT NOT NULL,
    "personCaseId" TEXT NOT NULL,
    "unmaskedById" TEXT NOT NULL,
    "unmaskReason" TEXT NOT NULL,
    "authorisation" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "person_unmask_log_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "viewer_token" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "evidenceFileId" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "ipHash" TEXT NOT NULL,
    "userAgent" TEXT NOT NULL,
    "totalPages" INTEGER NOT NULL DEFAULT 1,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "viewer_token_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "download_receipt" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "evidenceFileId" TEXT NOT NULL,
    "grantId" TEXT,
    "deliveredSha256" TEXT NOT NULL,
    "watermarkId" TEXT NOT NULL,
    "sizeBytes" BIGINT NOT NULL,
    "ledgerAnchorId" TEXT,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "download_receipt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "download_budget" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "period" "BudgetPeriod" NOT NULL,
    "windowStart" TIMESTAMP(3) NOT NULL,
    "filesCount" INTEGER NOT NULL DEFAULT 0,
    "bytesCount" BIGINT NOT NULL DEFAULT 0,
    "alertRaised" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "download_budget_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tripwire_record" (
    "id" TEXT NOT NULL,
    "resourceType" "TripwireResourceType" NOT NULL,
    "resourceId" TEXT NOT NULL,
    "templateName" TEXT NOT NULL,
    "stationId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "rotateAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tripwire_record_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tripwire_hit" (
    "id" TEXT NOT NULL,
    "tripwireId" TEXT NOT NULL,
    "hitByUserId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "alertId" TEXT,
    "hitAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tripwire_hit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "activity_counter" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "windowType" "ActivityWindowType" NOT NULL,
    "windowStart" TIMESTAMP(3) NOT NULL,
    "searches" INTEGER NOT NULL DEFAULT 0,
    "views" INTEGER NOT NULL DEFAULT 0,
    "downloads" INTEGER NOT NULL DEFAULT 0,
    "distinctEntities" INTEGER NOT NULL DEFAULT 0,
    "sequentialHits" INTEGER NOT NULL DEFAULT 0,
    "outsideCaseHits" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "activity_counter_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "registered_device" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "credentialId" TEXT NOT NULL,
    "deviceName" TEXT NOT NULL,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "registeredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "registered_device_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "call_record" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "callerPhoneId" TEXT NOT NULL,
    "calleePhoneId" TEXT NOT NULL,
    "callType" "CallType" NOT NULL DEFAULT 'OTHER',
    "direction" TEXT,
    "targetMsisdn" TEXT,
    "imei" TEXT,
    "imsi" TEXT,
    "firstCellId" TEXT,
    "lastCellId" TEXT,
    "lac" TEXT,
    "roamingCircle" TEXT,
    "firstCellTowerId" TEXT,
    "lastCellTowerId" TEXT,
    "rawRowHash" TEXT NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "durationSeconds" INTEGER,
    "sourceEvidenceId" TEXT,
    "reliability" "SourceReliabilityTier" NOT NULL DEFAULT 'UNVERIFIED',
    "confidenceScore" DOUBLE PRECISION NOT NULL DEFAULT 1.0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "call_record_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transaction" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "fromAccountId" TEXT,
    "toAccountId" TEXT,
    "amount" DECIMAL(14,2) NOT NULL,
    "mode" "TransactionMode" NOT NULL DEFAULT 'OTHER',
    "direction" "TransactionDirection" NOT NULL DEFAULT 'DEBIT',
    "referenceNo" TEXT,
    "narration" TEXT,
    "balanceAfter" DECIMAL(14,2),
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "counterpartyRaw" TEXT,
    "rawRowHash" TEXT NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "sourceEvidenceId" TEXT,
    "reliability" "SourceReliabilityTier" NOT NULL DEFAULT 'UNVERIFIED',
    "confidenceScore" DOUBLE PRECISION NOT NULL DEFAULT 1.0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "transaction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "co_occurrence" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "personAId" TEXT NOT NULL,
    "personBId" TEXT NOT NULL,
    "locationId" TEXT,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "sourceEvidenceId" TEXT,
    "reliability" "SourceReliabilityTier" NOT NULL DEFAULT 'UNVERIFIED',
    "confidenceScore" DOUBLE PRECISION NOT NULL DEFAULT 1.0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "co_occurrence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "family_or_associate" (
    "id" TEXT NOT NULL,
    "personAId" TEXT NOT NULL,
    "personBId" TEXT NOT NULL,
    "associationType" "AssociationType" NOT NULL,
    "sourceEvidenceId" TEXT,
    "reliability" "SourceReliabilityTier" NOT NULL DEFAULT 'UNVERIFIED',
    "confidenceScore" DOUBLE PRECISION NOT NULL DEFAULT 1.0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "family_or_associate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ownership" (
    "id" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
    "assetType" "OwnedAssetType" NOT NULL,
    "phoneId" TEXT,
    "vehicleId" TEXT,
    "bankAccountId" TEXT,
    "sourceEvidenceId" TEXT,
    "reliability" "SourceReliabilityTier" NOT NULL DEFAULT 'UNVERIFIED',
    "confidenceScore" DOUBLE PRECISION NOT NULL DEFAULT 1.0,
    "confirmed" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ownership_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "physical_proximity" (
    "id" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
    "locationId" TEXT NOT NULL,
    "observedAt" TIMESTAMP(3) NOT NULL,
    "sourceEvidenceId" TEXT,
    "reliability" "SourceReliabilityTier" NOT NULL DEFAULT 'UNVERIFIED',
    "confidenceScore" DOUBLE PRECISION NOT NULL DEFAULT 1.0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "physical_proximity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "person" (
    "id" TEXT NOT NULL,
    "fullName" TEXT,
    "aliases" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "dateOfBirth" TIMESTAMP(3),
    "gender" TEXT,
    "isMinor" BOOLEAN NOT NULL DEFAULT false,
    "status" "PersonStatus" NOT NULL DEFAULT 'UNIDENTIFIED',
    "identitySource" "IdentitySource",
    "photoR2Key" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "nameNormalized" TEXT,
    "phoneticKeyLat" TEXT,
    "phoneticKeyIndic" TEXT,
    "mergedIntoId" TEXT,

    CONSTRAINT "person_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "phone" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "carrier" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "phone_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "phone_device_history" (
    "id" TEXT NOT NULL,
    "phoneId" TEXT NOT NULL,
    "imei" TEXT NOT NULL,
    "imsi" TEXT,
    "firstSeen" TIMESTAMP(3) NOT NULL,
    "lastSeen" TIMESTAMP(3) NOT NULL,
    "source" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "phone_device_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cell_tower" (
    "id" TEXT NOT NULL,
    "cellId" TEXT NOT NULL,
    "lac" TEXT NOT NULL,
    "mcc" TEXT NOT NULL DEFAULT '404',
    "mnc" TEXT,
    "lat" DOUBLE PRECISION,
    "lng" DOUBLE PRECISION,
    "azimuth" DOUBLE PRECISION,
    "sector" INTEGER,
    "address" TEXT,
    "operator" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cell_tower_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vehicle" (
    "id" TEXT NOT NULL,
    "plateNumber" TEXT NOT NULL,
    "vehicleType" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vehicle_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bank_account" (
    "id" TEXT NOT NULL,
    "accountNumber" TEXT NOT NULL,
    "bankName" TEXT NOT NULL,
    "ifsc" TEXT NOT NULL,
    "holderName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bank_account_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_handle" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "vpa" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_handle_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "location" (
    "id" TEXT NOT NULL,
    "name" TEXT,
    "latitude" DOUBLE PRECISION NOT NULL,
    "longitude" DOUBLE PRECISION NOT NULL,
    "h3Index" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "location_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "person_merge" (
    "id" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    "mergedById" TEXT NOT NULL,
    "reason" TEXT,
    "sourceSnapshot" JSONB NOT NULL,
    "mergedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "undoneAt" TIMESTAMP(3),

    CONSTRAINT "person_merge_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "person_evidence_mention" (
    "id" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
    "evidenceFileId" TEXT NOT NULL,
    "confidence" DOUBLE PRECISION NOT NULL DEFAULT 1.0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "person_evidence_mention_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "evidence_file" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "originalFileName" TEXT NOT NULL,
    "declaredMimeType" TEXT NOT NULL,
    "detectedMimeType" TEXT NOT NULL,
    "sizeBytes" BIGINT NOT NULL,
    "sha256Hash" TEXT NOT NULL,
    "sha512Hash" TEXT NOT NULL,
    "processingStatus" "ProcessingStatus" NOT NULL DEFAULT 'UPLOADED',
    "processingError" TEXT,
    "storageKey" TEXT NOT NULL,
    "scanStatus" TEXT,
    "scanEngine" TEXT,
    "scanVersion" TEXT,
    "origin" "EvidenceOrigin" NOT NULL DEFAULT 'UPLOAD',
    "sourceType" "EvidenceSourceType",
    "suggestedSourceType" "EvidenceSourceType",
    "classification" TEXT,
    "uploadedById" TEXT,
    "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ledgerTxId" TEXT,
    "importSummary" JSONB,
    "importProfileId" TEXT,
    "isTripwire" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "evidence_file_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "evidence_stage_log" (
    "id" TEXT NOT NULL,
    "evidenceFileId" TEXT NOT NULL,
    "stage" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "finishedAt" TIMESTAMP(3),
    "error" TEXT,
    "metrics" JSONB,

    CONSTRAINT "evidence_stage_log_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "evidence_artifact" (
    "id" TEXT NOT NULL,
    "evidenceFileId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "tool" TEXT NOT NULL,
    "toolVersion" TEXT NOT NULL,
    "params" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "evidence_artifact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "extracted_entity" (
    "id" TEXT NOT NULL,
    "evidenceFileId" TEXT NOT NULL,
    "chunkId" TEXT,
    "label" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "normalized" TEXT,
    "start" INTEGER NOT NULL,
    "end" INTEGER NOT NULL,
    "confidence" DOUBLE PRECISION,
    "source" TEXT NOT NULL,

    CONSTRAINT "extracted_entity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "extracted_relation" (
    "id" TEXT NOT NULL,
    "evidenceFileId" TEXT NOT NULL,
    "chunkId" TEXT,
    "subject" TEXT NOT NULL,
    "predicate" TEXT NOT NULL,
    "object" TEXT NOT NULL,
    "confidence" DOUBLE PRECISION,
    "evidenceSpan" TEXT,

    CONSTRAINT "extracted_relation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crime_zone_score" (
    "id" TEXT NOT NULL,
    "h3Index" TEXT NOT NULL,
    "offenseType" TEXT,
    "offenseKey" TEXT NOT NULL,
    "riskScore" DOUBLE PRECISION NOT NULL,
    "band" "RiskBand" NOT NULL,
    "computedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "crime_zone_score_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "import_profile" (
    "id" TEXT NOT NULL,
    "stationId" TEXT,
    "name" TEXT NOT NULL,
    "fileType" "ImportFileType" NOT NULL,
    "headerMap" JSONB NOT NULL,
    "dateFormat" TEXT NOT NULL,
    "delimiter" TEXT,
    "encoding" TEXT,
    "fingerprint" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "import_profile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_risk_score" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "score" DOUBLE PRECISION NOT NULL,
    "band" TEXT NOT NULL,
    "factors" JSONB NOT NULL,
    "computedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_risk_score_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "conflict_declaration" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" "ConflictKind" NOT NULL,
    "identifierHash" TEXT NOT NULL,
    "declaredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "verifiedById" TEXT,
    "verifiedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),

    CONSTRAINT "conflict_declaration_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "random_review" (
    "id" TEXT NOT NULL,
    "targetActionId" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "reviewerId" TEXT NOT NULL,
    "verdict" "RandomReviewVerdict",
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewedAt" TIMESTAMP(3),

    CONSTRAINT "random_review_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "insider_case" (
    "id" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "openedById" TEXT NOT NULL,
    "status" "InsiderCaseStatus" NOT NULL DEFAULT 'OPEN',
    "silentWatch" BOOLEAN NOT NULL DEFAULT false,
    "timeline" JSONB,
    "findings" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "insider_case_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "insider_restriction" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "type" "InsiderRestrictionType" NOT NULL,
    "status" "InsiderRestrictionStatus" NOT NULL DEFAULT 'PENDING',
    "startTime" TIMESTAMP(3),
    "endTime" TIMESTAMP(3),
    "approval1Id" TEXT,
    "approval2Id" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "insider_restriction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ledger_anchor" (
    "id" TEXT NOT NULL,
    "ledgerSeq" BIGINT,
    "ledgerEntryId" TEXT,
    "resourceType" TEXT NOT NULL,
    "resourceId" TEXT,
    "anchorType" TEXT NOT NULL,
    "anchoredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ledger_anchor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "warrant_request" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "resource" "WarrantResource" NOT NULL,
    "requestedById" TEXT NOT NULL,
    "legalBasis" TEXT NOT NULL,
    "orderReference" TEXT,
    "orderEvidenceFileId" TEXT,
    "status" "WarrantStatus" NOT NULL DEFAULT 'PENDING',
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "approvedBy2Id" TEXT,
    "approvedBy2At" TIMESTAMP(3),
    "revokedById" TEXT,
    "revokedAt" TIMESTAMP(3),
    "revokedReason" TEXT,
    "expiresAt" TIMESTAMP(3),
    "ledgerAnchorId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "warrant_request_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "warrant_access" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "resource" "WarrantResource" NOT NULL,
    "grantedToId" TEXT NOT NULL,
    "warrantReqId" TEXT,
    "status" "WarrantStatus" NOT NULL DEFAULT 'APPROVED',
    "expiresAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "grantedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "warrant_access_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chat_thread" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "title" TEXT,
    "checkpointData" JSONB,
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "status" "ChatThreadStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3),
    "archivedAt" TIMESTAMP(3),

    CONSTRAINT "chat_thread_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chat_message" (
    "id" TEXT NOT NULL,
    "threadId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "citations" JSONB,
    "toolCalls" JSONB,
    "tokenCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "redactedAt" TIMESTAMP(3),

    CONSTRAINT "chat_message_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "thread_summary" (
    "threadId" TEXT NOT NULL,
    "upToMessageId" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "tokenCount" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "thread_summary_pkey" PRIMARY KEY ("threadId")
);

-- CreateTable
CREATE TABLE "case_journal_entry" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" "JournalEntryKind" NOT NULL,
    "summary" TEXT NOT NULL,
    "refs" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "case_journal_entry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "case_fact" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "kind" "FactKind" NOT NULL,
    "content" TEXT NOT NULL,
    "sourceType" "FactSourceType" NOT NULL,
    "sourceRef" JSONB NOT NULL,
    "confidence" DOUBLE PRECISION NOT NULL DEFAULT 1.0,
    "status" "FactStatus" NOT NULL DEFAULT 'PROPOSED',
    "validFrom" TIMESTAMP(3),
    "validTo" TIMESTAMP(3),
    "supersededById" TEXT,
    "expiresAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "entryHash" TEXT NOT NULL,
    "prevHash" TEXT,

    CONSTRAINT "case_fact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_preference" (
    "userId" TEXT NOT NULL,
    "outputFormat" TEXT NOT NULL DEFAULT 'TEXT',
    "language" TEXT NOT NULL DEFAULT 'en',
    "defaultCaseScope" TEXT,

    CONSTRAINT "user_preference_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "saved_playbook" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "steps" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "saved_playbook_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "offence_section" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "act" "OffenceAct" NOT NULL,
    "title" TEXT NOT NULL,
    "ipcEquivalent" TEXT,
    "category" TEXT,
    "isSexualOffence" BOOLEAN NOT NULL DEFAULT false,
    "isHeinous" BOOLEAN NOT NULL DEFAULT false,
    "severityWeight" DOUBLE PRECISION NOT NULL DEFAULT 1.0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "offence_section_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "offence_section_on_case" (
    "caseId" TEXT NOT NULL,
    "offenceSectionId" TEXT NOT NULL,
    "addedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "addedById" TEXT,

    CONSTRAINT "offence_section_on_case_pkey" PRIMARY KEY ("caseId","offenceSectionId")
);

-- CreateTable
CREATE TABLE "retention_policy" (
    "id" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "days" INTEGER NOT NULL,
    "action" "RetentionAction" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "retention_policy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "erasure_request" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "requesterId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "supervisorId" TEXT,
    "adminId" TEXT,
    "status" "ErasureStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "erasure_request_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "police_station" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "district" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "dutyOfficerContact" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "police_station_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recertification_campaign" (
    "id" TEXT NOT NULL,
    "stationId" TEXT,
    "name" TEXT NOT NULL,
    "status" "RecertificationStatus" NOT NULL DEFAULT 'PENDING',
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "recertification_campaign_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "outbox_event" (
    "id" TEXT NOT NULL,
    "topic" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMP(3),

    CONSTRAINT "outbox_event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "entity_resolution_candidate" (
    "id" TEXT NOT NULL,
    "entityType" "ResolutionEntityType" NOT NULL DEFAULT 'PERSON',
    "sourcePersonId" TEXT,
    "candidatePersonId" TEXT NOT NULL,
    "matchMethod" "ResolutionMatchMethod" NOT NULL,
    "confidenceScore" DOUBLE PRECISION NOT NULL,
    "status" "ResolutionStatus" NOT NULL DEFAULT 'PENDING',
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "caseId" TEXT,
    "explanation" JSONB,
    "tier" "ResolutionTier",
    "decisionReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "entity_resolution_candidate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "face_embedding" (
    "id" TEXT NOT NULL,
    "evidenceFileId" TEXT NOT NULL,
    "personId" TEXT,
    "policeStationId" TEXT NOT NULL,
    "boundingBox" JSONB NOT NULL,
    "detectorConfidence" DOUBLE PRECISION NOT NULL,
    "engine" TEXT,
    "modelVersion" TEXT,
    "dim" INTEGER,
    "qualityScore" DOUBLE PRECISION,
    "quality" JSONB,
    "restored" BOOLEAN NOT NULL DEFAULT false,
    "sourceKind" "FaceSourceKind" NOT NULL DEFAULT 'PHOTO',
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "decisionReason" "FaceDecisionReason",
    "clusterId" TEXT,
    "status" "FaceMatchStatus" NOT NULL DEFAULT 'PENDING',
    "identitySource" "IdentitySource",
    "pineconeSyncedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "face_embedding_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "case_narrative_embedding" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "evidenceFileId" TEXT,
    "textSnippet" TEXT NOT NULL,
    "chunkIndex" INTEGER NOT NULL,
    "parentChunkId" TEXT,
    "page" INTEGER,
    "contentHash" TEXT NOT NULL,
    "embeddingModel" TEXT NOT NULL,
    "embeddingDim" INTEGER NOT NULL,
    "startOffset" INTEGER,
    "endOffset" INTEGER,
    "sectionPath" TEXT,
    "recognizedFields" JSONB,
    "unrecognizedFields" JSONB,
    "pineconeSyncedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "case_narrative_embedding_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "face_cluster" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "face_cluster_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rejected_face_pair" (
    "id" TEXT NOT NULL,
    "faceId" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rejected_face_pair_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "preliminary_inquiry_userId_idx" ON "preliminary_inquiry"("userId");

-- CreateIndex
CREATE INDEX "access_request_requesterId_idx" ON "access_request"("requesterId");

-- CreateIndex
CREATE INDEX "access_request_status_idx" ON "access_request"("status");

-- CreateIndex
CREATE INDEX "access_request_item_requestId_idx" ON "access_request_item"("requestId");

-- CreateIndex
CREATE UNIQUE INDEX "access_request_item_requestId_evidenceFileId_key" ON "access_request_item"("requestId", "evidenceFileId");

-- CreateIndex
CREATE INDEX "approval_step_requestId_idx" ON "approval_step"("requestId");

-- CreateIndex
CREATE UNIQUE INDEX "access_grant_requestItemId_key" ON "access_grant"("requestItemId");

-- CreateIndex
CREATE INDEX "access_grant_userId_idx" ON "access_grant"("userId");

-- CreateIndex
CREATE INDEX "access_grant_evidenceFileId_idx" ON "access_grant"("evidenceFileId");

-- CreateIndex
CREATE INDEX "access_grant_expiresAt_idx" ON "access_grant"("expiresAt");

-- CreateIndex
CREATE INDEX "audit_log_userId_idx" ON "audit_log"("userId");

-- CreateIndex
CREATE INDEX "audit_log_action_idx" ON "audit_log"("action");

-- CreateIndex
CREATE INDEX "audit_log_createdAt_idx" ON "audit_log"("createdAt");

-- CreateIndex
CREATE INDEX "case_export_caseId_idx" ON "case_export"("caseId");

-- CreateIndex
CREATE INDEX "security_alert_userId_idx" ON "security_alert"("userId");

-- CreateIndex
CREATE INDEX "security_alert_status_idx" ON "security_alert"("status");

-- CreateIndex
CREATE UNIQUE INDEX "user_email_key" ON "user"("email");

-- CreateIndex
CREATE UNIQUE INDEX "session_token_key" ON "session"("token");

-- CreateIndex
CREATE INDEX "session_userId_idx" ON "session"("userId");

-- CreateIndex
CREATE INDEX "account_userId_idx" ON "account"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "account_providerId_accountId_key" ON "account"("providerId", "accountId");

-- CreateIndex
CREATE INDEX "verification_identifier_idx" ON "verification"("identifier");

-- CreateIndex
CREATE UNIQUE INDEX "invited_user_email_key" ON "invited_user"("email");

-- CreateIndex
CREATE INDEX "invited_user_status_idx" ON "invited_user"("status");

-- CreateIndex
CREATE INDEX "case_assignment_userId_idx" ON "case_assignment"("userId");

-- CreateIndex
CREATE INDEX "case_assignment_caseId_idx" ON "case_assignment"("caseId");

-- CreateIndex
CREATE UNIQUE INDEX "case_assignment_caseId_userId_key" ON "case_assignment"("caseId", "userId");

-- CreateIndex
CREATE INDEX "break_glass_grant_userId_idx" ON "break_glass_grant"("userId");

-- CreateIndex
CREATE INDEX "break_glass_grant_caseId_idx" ON "break_glass_grant"("caseId");

-- CreateIndex
CREATE INDEX "twoFactor_secret_idx" ON "twoFactor"("secret");

-- CreateIndex
CREATE INDEX "twoFactor_userId_idx" ON "twoFactor"("userId");

-- CreateIndex
CREATE INDEX "case_policeStationId_idx" ON "case"("policeStationId");

-- CreateIndex
CREATE INDEX "case_status_idx" ON "case"("status");

-- CreateIndex
CREATE UNIQUE INDEX "case_policeStationId_firNumber_firYear_key" ON "case"("policeStationId", "firNumber", "firYear");

-- CreateIndex
CREATE UNIQUE INDEX "analytics_snapshot_caseId_kind_key" ON "analytics_snapshot"("caseId", "kind");

-- CreateIndex
CREATE INDEX "person_case_caseId_idx" ON "person_case"("caseId");

-- CreateIndex
CREATE INDEX "person_case_sensitivity_idx" ON "person_case"("sensitivity");

-- CreateIndex
CREATE UNIQUE INDEX "person_case_personId_caseId_role_key" ON "person_case"("personId", "caseId", "role");

-- CreateIndex
CREATE INDEX "person_unmask_log_personCaseId_idx" ON "person_unmask_log"("personCaseId");

-- CreateIndex
CREATE INDEX "viewer_token_userId_idx" ON "viewer_token"("userId");

-- CreateIndex
CREATE INDEX "viewer_token_evidenceFileId_idx" ON "viewer_token"("evidenceFileId");

-- CreateIndex
CREATE INDEX "viewer_token_expiresAt_idx" ON "viewer_token"("expiresAt");

-- CreateIndex
CREATE INDEX "download_receipt_userId_idx" ON "download_receipt"("userId");

-- CreateIndex
CREATE INDEX "download_receipt_evidenceFileId_idx" ON "download_receipt"("evidenceFileId");

-- CreateIndex
CREATE INDEX "download_receipt_at_idx" ON "download_receipt"("at");

-- CreateIndex
CREATE INDEX "download_budget_userId_idx" ON "download_budget"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "download_budget_userId_period_key" ON "download_budget"("userId", "period");

-- CreateIndex
CREATE INDEX "tripwire_record_stationId_idx" ON "tripwire_record"("stationId");

-- CreateIndex
CREATE INDEX "tripwire_record_active_idx" ON "tripwire_record"("active");

-- CreateIndex
CREATE UNIQUE INDEX "tripwire_record_resourceType_resourceId_key" ON "tripwire_record"("resourceType", "resourceId");

-- CreateIndex
CREATE INDEX "tripwire_hit_tripwireId_idx" ON "tripwire_hit"("tripwireId");

-- CreateIndex
CREATE INDEX "tripwire_hit_hitByUserId_idx" ON "tripwire_hit"("hitByUserId");

-- CreateIndex
CREATE INDEX "activity_counter_userId_windowType_idx" ON "activity_counter"("userId", "windowType");

-- CreateIndex
CREATE UNIQUE INDEX "activity_counter_userId_windowType_windowStart_key" ON "activity_counter"("userId", "windowType", "windowStart");

-- CreateIndex
CREATE UNIQUE INDEX "registered_device_credentialId_key" ON "registered_device"("credentialId");

-- CreateIndex
CREATE INDEX "registered_device_userId_idx" ON "registered_device"("userId");

-- CreateIndex
CREATE INDEX "call_record_caseId_idx" ON "call_record"("caseId");

-- CreateIndex
CREATE INDEX "call_record_callerPhoneId_idx" ON "call_record"("callerPhoneId");

-- CreateIndex
CREATE INDEX "call_record_calleePhoneId_idx" ON "call_record"("calleePhoneId");

-- CreateIndex
CREATE INDEX "call_record_caseId_targetMsisdn_occurredAt_idx" ON "call_record"("caseId", "targetMsisdn", "occurredAt");

-- CreateIndex
CREATE UNIQUE INDEX "call_record_caseId_rawRowHash_key" ON "call_record"("caseId", "rawRowHash");

-- CreateIndex
CREATE INDEX "transaction_caseId_idx" ON "transaction"("caseId");

-- CreateIndex
CREATE INDEX "transaction_fromAccountId_idx" ON "transaction"("fromAccountId");

-- CreateIndex
CREATE INDEX "transaction_toAccountId_idx" ON "transaction"("toAccountId");

-- CreateIndex
CREATE UNIQUE INDEX "transaction_caseId_rawRowHash_key" ON "transaction"("caseId", "rawRowHash");

-- CreateIndex
CREATE INDEX "co_occurrence_caseId_idx" ON "co_occurrence"("caseId");

-- CreateIndex
CREATE INDEX "co_occurrence_personAId_idx" ON "co_occurrence"("personAId");

-- CreateIndex
CREATE INDEX "co_occurrence_personBId_idx" ON "co_occurrence"("personBId");

-- CreateIndex
CREATE INDEX "family_or_associate_personAId_idx" ON "family_or_associate"("personAId");

-- CreateIndex
CREATE INDEX "family_or_associate_personBId_idx" ON "family_or_associate"("personBId");

-- CreateIndex
CREATE UNIQUE INDEX "family_or_associate_personAId_personBId_associationType_key" ON "family_or_associate"("personAId", "personBId", "associationType");

-- CreateIndex
CREATE INDEX "ownership_personId_idx" ON "ownership"("personId");

-- CreateIndex
CREATE INDEX "ownership_phoneId_idx" ON "ownership"("phoneId");

-- CreateIndex
CREATE INDEX "ownership_vehicleId_idx" ON "ownership"("vehicleId");

-- CreateIndex
CREATE INDEX "ownership_bankAccountId_idx" ON "ownership"("bankAccountId");

-- CreateIndex
CREATE UNIQUE INDEX "ownership_personId_assetType_phoneId_vehicleId_bankAccountI_key" ON "ownership"("personId", "assetType", "phoneId", "vehicleId", "bankAccountId");

-- CreateIndex
CREATE INDEX "physical_proximity_personId_idx" ON "physical_proximity"("personId");

-- CreateIndex
CREATE INDEX "physical_proximity_locationId_idx" ON "physical_proximity"("locationId");

-- CreateIndex
CREATE INDEX "person_status_idx" ON "person"("status");

-- CreateIndex
CREATE UNIQUE INDEX "phone_number_key" ON "phone"("number");

-- CreateIndex
CREATE INDEX "phone_device_history_phoneId_idx" ON "phone_device_history"("phoneId");

-- CreateIndex
CREATE UNIQUE INDEX "phone_device_history_phoneId_imei_key" ON "phone_device_history"("phoneId", "imei");

-- CreateIndex
CREATE UNIQUE INDEX "cell_tower_cellId_lac_key" ON "cell_tower"("cellId", "lac");

-- CreateIndex
CREATE UNIQUE INDEX "vehicle_plateNumber_key" ON "vehicle"("plateNumber");

-- CreateIndex
CREATE UNIQUE INDEX "bank_account_accountNumber_ifsc_key" ON "bank_account"("accountNumber", "ifsc");

-- CreateIndex
CREATE UNIQUE INDEX "payment_handle_vpa_key" ON "payment_handle"("vpa");

-- CreateIndex
CREATE INDEX "location_h3Index_idx" ON "location"("h3Index");

-- CreateIndex
CREATE INDEX "person_merge_targetId_idx" ON "person_merge"("targetId");

-- CreateIndex
CREATE INDEX "person_merge_sourceId_idx" ON "person_merge"("sourceId");

-- CreateIndex
CREATE INDEX "person_evidence_mention_personId_idx" ON "person_evidence_mention"("personId");

-- CreateIndex
CREATE INDEX "person_evidence_mention_evidenceFileId_idx" ON "person_evidence_mention"("evidenceFileId");

-- CreateIndex
CREATE UNIQUE INDEX "person_evidence_mention_personId_evidenceFileId_key" ON "person_evidence_mention"("personId", "evidenceFileId");

-- CreateIndex
CREATE UNIQUE INDEX "evidence_file_storageKey_key" ON "evidence_file"("storageKey");

-- CreateIndex
CREATE INDEX "evidence_file_caseId_idx" ON "evidence_file"("caseId");

-- CreateIndex
CREATE INDEX "evidence_file_isTripwire_idx" ON "evidence_file"("isTripwire");

-- CreateIndex
CREATE UNIQUE INDEX "evidence_file_caseId_sha256Hash_key" ON "evidence_file"("caseId", "sha256Hash");

-- CreateIndex
CREATE INDEX "evidence_stage_log_evidenceFileId_stage_idx" ON "evidence_stage_log"("evidenceFileId", "stage");

-- CreateIndex
CREATE UNIQUE INDEX "evidence_artifact_storageKey_key" ON "evidence_artifact"("storageKey");

-- CreateIndex
CREATE INDEX "evidence_artifact_evidenceFileId_idx" ON "evidence_artifact"("evidenceFileId");

-- CreateIndex
CREATE INDEX "extracted_entity_evidenceFileId_idx" ON "extracted_entity"("evidenceFileId");

-- CreateIndex
CREATE INDEX "extracted_entity_chunkId_idx" ON "extracted_entity"("chunkId");

-- CreateIndex
CREATE INDEX "extracted_relation_evidenceFileId_idx" ON "extracted_relation"("evidenceFileId");

-- CreateIndex
CREATE INDEX "extracted_relation_chunkId_idx" ON "extracted_relation"("chunkId");

-- CreateIndex
CREATE INDEX "crime_zone_score_band_idx" ON "crime_zone_score"("band");

-- CreateIndex
CREATE UNIQUE INDEX "crime_zone_score_h3Index_offenseKey_key" ON "crime_zone_score"("h3Index", "offenseKey");

-- CreateIndex
CREATE UNIQUE INDEX "import_profile_stationId_name_fileType_key" ON "import_profile"("stationId", "name", "fileType");

-- CreateIndex
CREATE INDEX "user_risk_score_userId_idx" ON "user_risk_score"("userId");

-- CreateIndex
CREATE INDEX "user_risk_score_computedAt_idx" ON "user_risk_score"("computedAt");

-- CreateIndex
CREATE INDEX "conflict_declaration_userId_idx" ON "conflict_declaration"("userId");

-- CreateIndex
CREATE INDEX "conflict_declaration_identifierHash_idx" ON "conflict_declaration"("identifierHash");

-- CreateIndex
CREATE INDEX "random_review_subjectId_idx" ON "random_review"("subjectId");

-- CreateIndex
CREATE INDEX "random_review_reviewerId_idx" ON "random_review"("reviewerId");

-- CreateIndex
CREATE INDEX "insider_case_subjectId_idx" ON "insider_case"("subjectId");

-- CreateIndex
CREATE INDEX "insider_restriction_caseId_idx" ON "insider_restriction"("caseId");

-- CreateIndex
CREATE INDEX "ledger_anchor_resourceType_resourceId_idx" ON "ledger_anchor"("resourceType", "resourceId");

-- CreateIndex
CREATE INDEX "warrant_request_caseId_idx" ON "warrant_request"("caseId");

-- CreateIndex
CREATE INDEX "warrant_request_requestedById_idx" ON "warrant_request"("requestedById");

-- CreateIndex
CREATE INDEX "warrant_request_status_idx" ON "warrant_request"("status");

-- CreateIndex
CREATE UNIQUE INDEX "warrant_access_warrantReqId_key" ON "warrant_access"("warrantReqId");

-- CreateIndex
CREATE INDEX "warrant_access_caseId_idx" ON "warrant_access"("caseId");

-- CreateIndex
CREATE INDEX "warrant_access_grantedToId_idx" ON "warrant_access"("grantedToId");

-- CreateIndex
CREATE INDEX "chat_thread_caseId_idx" ON "chat_thread"("caseId");

-- CreateIndex
CREATE INDEX "chat_thread_userId_idx" ON "chat_thread"("userId");

-- CreateIndex
CREATE INDEX "chat_thread_status_expiresAt_idx" ON "chat_thread"("status", "expiresAt");

-- CreateIndex
CREATE INDEX "chat_message_threadId_createdAt_idx" ON "chat_message"("threadId", "createdAt");

-- CreateIndex
CREATE INDEX "case_journal_entry_caseId_createdAt_idx" ON "case_journal_entry"("caseId", "createdAt");

-- CreateIndex
CREATE INDEX "case_fact_caseId_status_idx" ON "case_fact"("caseId", "status");

-- CreateIndex
CREATE INDEX "saved_playbook_ownerId_idx" ON "saved_playbook"("ownerId");

-- CreateIndex
CREATE UNIQUE INDEX "offence_section_code_key" ON "offence_section"("code");

-- CreateIndex
CREATE INDEX "offence_section_act_idx" ON "offence_section"("act");

-- CreateIndex
CREATE INDEX "offence_section_isSexualOffence_idx" ON "offence_section"("isSexualOffence");

-- CreateIndex
CREATE UNIQUE INDEX "retention_policy_category_key" ON "retention_policy"("category");

-- CreateIndex
CREATE UNIQUE INDEX "police_station_code_key" ON "police_station"("code");

-- CreateIndex
CREATE INDEX "outbox_event_status_availableAt_idx" ON "outbox_event"("status", "availableAt");

-- CreateIndex
CREATE INDEX "entity_resolution_candidate_status_idx" ON "entity_resolution_candidate"("status");

-- CreateIndex
CREATE INDEX "entity_resolution_candidate_candidatePersonId_idx" ON "entity_resolution_candidate"("candidatePersonId");

-- CreateIndex
CREATE INDEX "entity_resolution_candidate_sourcePersonId_idx" ON "entity_resolution_candidate"("sourcePersonId");

-- CreateIndex
CREATE INDEX "face_embedding_personId_idx" ON "face_embedding"("personId");

-- CreateIndex
CREATE INDEX "face_embedding_policeStationId_idx" ON "face_embedding"("policeStationId");

-- CreateIndex
CREATE INDEX "face_embedding_status_idx" ON "face_embedding"("status");

-- CreateIndex
CREATE INDEX "face_embedding_clusterId_idx" ON "face_embedding"("clusterId");

-- CreateIndex
CREATE INDEX "face_embedding_pineconeSyncedAt_updatedAt_idx" ON "face_embedding"("pineconeSyncedAt", "updatedAt");

-- CreateIndex
CREATE INDEX "case_narrative_embedding_caseId_idx" ON "case_narrative_embedding"("caseId");

-- CreateIndex
CREATE INDEX "case_narrative_embedding_evidenceFileId_idx" ON "case_narrative_embedding"("evidenceFileId");

-- CreateIndex
CREATE INDEX "case_narrative_embedding_pineconeSyncedAt_updatedAt_idx" ON "case_narrative_embedding"("pineconeSyncedAt", "updatedAt");

-- CreateIndex
CREATE INDEX "face_cluster_caseId_idx" ON "face_cluster"("caseId");

-- CreateIndex
CREATE UNIQUE INDEX "rejected_face_pair_faceId_personId_key" ON "rejected_face_pair"("faceId", "personId");

-- AddForeignKey
ALTER TABLE "preliminary_inquiry" ADD CONSTRAINT "preliminary_inquiry_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "preliminary_inquiry" ADD CONSTRAINT "preliminary_inquiry_supervisorId_fkey" FOREIGN KEY ("supervisorId") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "access_request" ADD CONSTRAINT "access_request_requesterId_fkey" FOREIGN KEY ("requesterId") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "access_request" ADD CONSTRAINT "access_request_linkedCaseId_fkey" FOREIGN KEY ("linkedCaseId") REFERENCES "case"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "access_request_item" ADD CONSTRAINT "access_request_item_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "access_request"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "access_request_item" ADD CONSTRAINT "access_request_item_evidenceFileId_fkey" FOREIGN KEY ("evidenceFileId") REFERENCES "evidence_file"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "access_request_item" ADD CONSTRAINT "access_request_item_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_step" ADD CONSTRAINT "approval_step_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "access_request"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_step" ADD CONSTRAINT "approval_step_approverId_fkey" FOREIGN KEY ("approverId") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "access_grant" ADD CONSTRAINT "access_grant_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "access_grant" ADD CONSTRAINT "access_grant_evidenceFileId_fkey" FOREIGN KEY ("evidenceFileId") REFERENCES "evidence_file"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "access_grant" ADD CONSTRAINT "access_grant_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "case"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "access_grant" ADD CONSTRAINT "access_grant_revokedById_fkey" FOREIGN KEY ("revokedById") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "access_grant" ADD CONSTRAINT "access_grant_requestItemId_fkey" FOREIGN KEY ("requestItemId") REFERENCES "access_request_item"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "case_export" ADD CONSTRAINT "case_export_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "case"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "case_export" ADD CONSTRAINT "case_export_exportedById_fkey" FOREIGN KEY ("exportedById") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "security_alert" ADD CONSTRAINT "security_alert_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "security_alert" ADD CONSTRAINT "security_alert_ackById_fkey" FOREIGN KEY ("ackById") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user" ADD CONSTRAINT "user_policeStationId_fkey" FOREIGN KEY ("policeStationId") REFERENCES "police_station"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "session" ADD CONSTRAINT "session_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "account" ADD CONSTRAINT "account_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invited_user" ADD CONSTRAINT "invited_user_policeStationId_fkey" FOREIGN KEY ("policeStationId") REFERENCES "police_station"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invited_user" ADD CONSTRAINT "invited_user_invitedById_fkey" FOREIGN KEY ("invitedById") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "case_assignment" ADD CONSTRAINT "case_assignment_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "case"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "case_assignment" ADD CONSTRAINT "case_assignment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "case_assignment" ADD CONSTRAINT "case_assignment_grantedById_fkey" FOREIGN KEY ("grantedById") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "break_glass_grant" ADD CONSTRAINT "break_glass_grant_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "case"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "break_glass_grant" ADD CONSTRAINT "break_glass_grant_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "break_glass_grant" ADD CONSTRAINT "break_glass_grant_notifiedSupervisorId_fkey" FOREIGN KEY ("notifiedSupervisorId") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "twoFactor" ADD CONSTRAINT "twoFactor_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "passkey" ADD CONSTRAINT "passkey_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "case" ADD CONSTRAINT "case_policeStationId_fkey" FOREIGN KEY ("policeStationId") REFERENCES "police_station"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "case" ADD CONSTRAINT "case_offenceSectionId_fkey" FOREIGN KEY ("offenceSectionId") REFERENCES "offence_section"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "analytics_snapshot" ADD CONSTRAINT "analytics_snapshot_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "case"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "person_case" ADD CONSTRAINT "person_case_personId_fkey" FOREIGN KEY ("personId") REFERENCES "person"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "person_case" ADD CONSTRAINT "person_case_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "case"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "person_unmask_log" ADD CONSTRAINT "person_unmask_log_personCaseId_fkey" FOREIGN KEY ("personCaseId") REFERENCES "person_case"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "person_unmask_log" ADD CONSTRAINT "person_unmask_log_unmaskedById_fkey" FOREIGN KEY ("unmaskedById") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "viewer_token" ADD CONSTRAINT "viewer_token_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "viewer_token" ADD CONSTRAINT "viewer_token_evidenceFileId_fkey" FOREIGN KEY ("evidenceFileId") REFERENCES "evidence_file"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "download_receipt" ADD CONSTRAINT "download_receipt_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "download_receipt" ADD CONSTRAINT "download_receipt_evidenceFileId_fkey" FOREIGN KEY ("evidenceFileId") REFERENCES "evidence_file"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "download_budget" ADD CONSTRAINT "download_budget_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tripwire_record" ADD CONSTRAINT "tripwire_record_stationId_fkey" FOREIGN KEY ("stationId") REFERENCES "police_station"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tripwire_record" ADD CONSTRAINT "tripwire_record_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tripwire_hit" ADD CONSTRAINT "tripwire_hit_tripwireId_fkey" FOREIGN KEY ("tripwireId") REFERENCES "tripwire_record"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tripwire_hit" ADD CONSTRAINT "tripwire_hit_hitByUserId_fkey" FOREIGN KEY ("hitByUserId") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "activity_counter" ADD CONSTRAINT "activity_counter_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "registered_device" ADD CONSTRAINT "registered_device_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "call_record" ADD CONSTRAINT "call_record_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "case"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "call_record" ADD CONSTRAINT "call_record_callerPhoneId_fkey" FOREIGN KEY ("callerPhoneId") REFERENCES "phone"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "call_record" ADD CONSTRAINT "call_record_calleePhoneId_fkey" FOREIGN KEY ("calleePhoneId") REFERENCES "phone"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "call_record" ADD CONSTRAINT "call_record_firstCellTowerId_fkey" FOREIGN KEY ("firstCellTowerId") REFERENCES "cell_tower"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "call_record" ADD CONSTRAINT "call_record_lastCellTowerId_fkey" FOREIGN KEY ("lastCellTowerId") REFERENCES "cell_tower"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "call_record" ADD CONSTRAINT "call_record_sourceEvidenceId_fkey" FOREIGN KEY ("sourceEvidenceId") REFERENCES "evidence_file"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transaction" ADD CONSTRAINT "transaction_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "case"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transaction" ADD CONSTRAINT "transaction_fromAccountId_fkey" FOREIGN KEY ("fromAccountId") REFERENCES "bank_account"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transaction" ADD CONSTRAINT "transaction_toAccountId_fkey" FOREIGN KEY ("toAccountId") REFERENCES "bank_account"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transaction" ADD CONSTRAINT "transaction_sourceEvidenceId_fkey" FOREIGN KEY ("sourceEvidenceId") REFERENCES "evidence_file"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "co_occurrence" ADD CONSTRAINT "co_occurrence_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "case"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "co_occurrence" ADD CONSTRAINT "co_occurrence_personAId_fkey" FOREIGN KEY ("personAId") REFERENCES "person"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "co_occurrence" ADD CONSTRAINT "co_occurrence_personBId_fkey" FOREIGN KEY ("personBId") REFERENCES "person"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "co_occurrence" ADD CONSTRAINT "co_occurrence_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "location"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "co_occurrence" ADD CONSTRAINT "co_occurrence_sourceEvidenceId_fkey" FOREIGN KEY ("sourceEvidenceId") REFERENCES "evidence_file"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "family_or_associate" ADD CONSTRAINT "family_or_associate_personAId_fkey" FOREIGN KEY ("personAId") REFERENCES "person"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "family_or_associate" ADD CONSTRAINT "family_or_associate_personBId_fkey" FOREIGN KEY ("personBId") REFERENCES "person"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "family_or_associate" ADD CONSTRAINT "family_or_associate_sourceEvidenceId_fkey" FOREIGN KEY ("sourceEvidenceId") REFERENCES "evidence_file"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ownership" ADD CONSTRAINT "ownership_personId_fkey" FOREIGN KEY ("personId") REFERENCES "person"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ownership" ADD CONSTRAINT "ownership_phoneId_fkey" FOREIGN KEY ("phoneId") REFERENCES "phone"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ownership" ADD CONSTRAINT "ownership_vehicleId_fkey" FOREIGN KEY ("vehicleId") REFERENCES "vehicle"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ownership" ADD CONSTRAINT "ownership_bankAccountId_fkey" FOREIGN KEY ("bankAccountId") REFERENCES "bank_account"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ownership" ADD CONSTRAINT "ownership_sourceEvidenceId_fkey" FOREIGN KEY ("sourceEvidenceId") REFERENCES "evidence_file"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "physical_proximity" ADD CONSTRAINT "physical_proximity_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "location"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "physical_proximity" ADD CONSTRAINT "physical_proximity_sourceEvidenceId_fkey" FOREIGN KEY ("sourceEvidenceId") REFERENCES "evidence_file"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "person" ADD CONSTRAINT "person_mergedIntoId_fkey" FOREIGN KEY ("mergedIntoId") REFERENCES "person"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "phone_device_history" ADD CONSTRAINT "phone_device_history_phoneId_fkey" FOREIGN KEY ("phoneId") REFERENCES "phone"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_handle" ADD CONSTRAINT "payment_handle_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "bank_account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "person_merge" ADD CONSTRAINT "person_merge_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "person"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "person_merge" ADD CONSTRAINT "person_merge_targetId_fkey" FOREIGN KEY ("targetId") REFERENCES "person"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "person_merge" ADD CONSTRAINT "person_merge_mergedById_fkey" FOREIGN KEY ("mergedById") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "person_evidence_mention" ADD CONSTRAINT "person_evidence_mention_personId_fkey" FOREIGN KEY ("personId") REFERENCES "person"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "person_evidence_mention" ADD CONSTRAINT "person_evidence_mention_evidenceFileId_fkey" FOREIGN KEY ("evidenceFileId") REFERENCES "evidence_file"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "evidence_file" ADD CONSTRAINT "evidence_file_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "case"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "evidence_stage_log" ADD CONSTRAINT "evidence_stage_log_evidenceFileId_fkey" FOREIGN KEY ("evidenceFileId") REFERENCES "evidence_file"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "evidence_artifact" ADD CONSTRAINT "evidence_artifact_evidenceFileId_fkey" FOREIGN KEY ("evidenceFileId") REFERENCES "evidence_file"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "extracted_entity" ADD CONSTRAINT "extracted_entity_evidenceFileId_fkey" FOREIGN KEY ("evidenceFileId") REFERENCES "evidence_file"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "extracted_relation" ADD CONSTRAINT "extracted_relation_evidenceFileId_fkey" FOREIGN KEY ("evidenceFileId") REFERENCES "evidence_file"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "import_profile" ADD CONSTRAINT "import_profile_stationId_fkey" FOREIGN KEY ("stationId") REFERENCES "police_station"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_risk_score" ADD CONSTRAINT "user_risk_score_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conflict_declaration" ADD CONSTRAINT "conflict_declaration_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conflict_declaration" ADD CONSTRAINT "conflict_declaration_verifiedById_fkey" FOREIGN KEY ("verifiedById") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "random_review" ADD CONSTRAINT "random_review_subjectId_fkey" FOREIGN KEY ("subjectId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "random_review" ADD CONSTRAINT "random_review_reviewerId_fkey" FOREIGN KEY ("reviewerId") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "insider_case" ADD CONSTRAINT "insider_case_subjectId_fkey" FOREIGN KEY ("subjectId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "insider_case" ADD CONSTRAINT "insider_case_openedById_fkey" FOREIGN KEY ("openedById") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "insider_restriction" ADD CONSTRAINT "insider_restriction_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "insider_case"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "insider_restriction" ADD CONSTRAINT "insider_restriction_approval1Id_fkey" FOREIGN KEY ("approval1Id") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "insider_restriction" ADD CONSTRAINT "insider_restriction_approval2Id_fkey" FOREIGN KEY ("approval2Id") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "warrant_request" ADD CONSTRAINT "warrant_request_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "case"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "warrant_request" ADD CONSTRAINT "warrant_request_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "warrant_request" ADD CONSTRAINT "warrant_request_orderEvidenceFileId_fkey" FOREIGN KEY ("orderEvidenceFileId") REFERENCES "evidence_file"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "warrant_request" ADD CONSTRAINT "warrant_request_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "warrant_request" ADD CONSTRAINT "warrant_request_approvedBy2Id_fkey" FOREIGN KEY ("approvedBy2Id") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "warrant_request" ADD CONSTRAINT "warrant_request_revokedById_fkey" FOREIGN KEY ("revokedById") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "warrant_request" ADD CONSTRAINT "warrant_request_ledgerAnchorId_fkey" FOREIGN KEY ("ledgerAnchorId") REFERENCES "ledger_anchor"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "warrant_access" ADD CONSTRAINT "warrant_access_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "case"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "warrant_access" ADD CONSTRAINT "warrant_access_grantedToId_fkey" FOREIGN KEY ("grantedToId") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "warrant_access" ADD CONSTRAINT "warrant_access_warrantReqId_fkey" FOREIGN KEY ("warrantReqId") REFERENCES "warrant_request"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_message" ADD CONSTRAINT "chat_message_threadId_fkey" FOREIGN KEY ("threadId") REFERENCES "chat_thread"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "thread_summary" ADD CONSTRAINT "thread_summary_threadId_fkey" FOREIGN KEY ("threadId") REFERENCES "chat_thread"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "case_fact" ADD CONSTRAINT "case_fact_supersededById_fkey" FOREIGN KEY ("supersededById") REFERENCES "case_fact"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "offence_section_on_case" ADD CONSTRAINT "offence_section_on_case_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "case"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "offence_section_on_case" ADD CONSTRAINT "offence_section_on_case_offenceSectionId_fkey" FOREIGN KEY ("offenceSectionId") REFERENCES "offence_section"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "entity_resolution_candidate" ADD CONSTRAINT "entity_resolution_candidate_sourcePersonId_fkey" FOREIGN KEY ("sourcePersonId") REFERENCES "person"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "entity_resolution_candidate" ADD CONSTRAINT "entity_resolution_candidate_candidatePersonId_fkey" FOREIGN KEY ("candidatePersonId") REFERENCES "person"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "entity_resolution_candidate" ADD CONSTRAINT "entity_resolution_candidate_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "entity_resolution_candidate" ADD CONSTRAINT "entity_resolution_candidate_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "case"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "face_embedding" ADD CONSTRAINT "face_embedding_evidenceFileId_fkey" FOREIGN KEY ("evidenceFileId") REFERENCES "evidence_file"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "face_embedding" ADD CONSTRAINT "face_embedding_personId_fkey" FOREIGN KEY ("personId") REFERENCES "person"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "face_embedding" ADD CONSTRAINT "face_embedding_clusterId_fkey" FOREIGN KEY ("clusterId") REFERENCES "face_cluster"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "case_narrative_embedding" ADD CONSTRAINT "case_narrative_embedding_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "case"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "case_narrative_embedding" ADD CONSTRAINT "case_narrative_embedding_evidenceFileId_fkey" FOREIGN KEY ("evidenceFileId") REFERENCES "evidence_file"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "face_cluster" ADD CONSTRAINT "face_cluster_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "case"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rejected_face_pair" ADD CONSTRAINT "rejected_face_pair_faceId_fkey" FOREIGN KEY ("faceId") REFERENCES "face_embedding"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rejected_face_pair" ADD CONSTRAINT "rejected_face_pair_personId_fkey" FOREIGN KEY ("personId") REFERENCES "person"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
