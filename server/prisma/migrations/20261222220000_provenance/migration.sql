-- What was read from the evidence and what follows from it. New tables only; the one change to an existing
-- table is a second unique index on evidence_file, over columns that were unique already.

CREATE TYPE "CheckRunStatus" AS ENUM ('COMPLETED', 'ERROR');
CREATE TYPE "FindingOutcome" AS ENUM ('SUPPORTED', 'CONTRADICTED', 'INCONCLUSIVE', 'UNVERIFIED', 'NOT_APPLICABLE');
CREATE TYPE "FindingSourceRole" AS ENUM ('SUBJECT', 'SUPPORTS', 'CONTRADICTS', 'CONTEXT');
CREATE TYPE "SourceRelationshipKind" AS ENUM ('DERIVED_FROM', 'DUPLICATE_OF', 'CITES');
CREATE TYPE "ReviewDecision" AS ENUM ('ACCEPTED', 'DISMISSED', 'NEEDS_MORE');

CREATE TABLE "evidence_version" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "evidence_version_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "check_run" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "topic" TEXT NOT NULL,
    "version" INTEGER,
    "inputKey" TEXT NOT NULL,
    "method" TEXT NOT NULL,
    "methodVersion" TEXT NOT NULL,
    "policyVersion" TEXT,
    "status" "CheckRunStatus" NOT NULL,
    "error" TEXT,
    "startedById" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "finishedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "check_run_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "check_run_input" (
    "runId" TEXT NOT NULL,
    "evidenceVersionId" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,

    CONSTRAINT "check_run_input_pkey" PRIMARY KEY ("runId","evidenceVersionId")
);

CREATE TABLE "observation" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "evidenceVersionId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "rawValue" TEXT,
    "normalizedValue" TEXT,
    "unit" TEXT,
    "language" TEXT,
    "place" JSONB,
    "timeFrom" TIMESTAMP(3),
    "timeTo" TIMESTAMP(3),
    "timeZone" TEXT,

    CONSTRAINT "observation_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "claim" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "scope" JSONB NOT NULL,
    "normalizedValue" TEXT,
    "unit" TEXT,
    "timeFrom" TIMESTAMP(3),
    "timeTo" TIMESTAMP(3),
    "timeZone" TEXT,

    CONSTRAINT "claim_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "claim_observation" (
    "claimId" TEXT NOT NULL,
    "observationId" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,

    CONSTRAINT "claim_observation_pkey" PRIMARY KEY ("claimId","observationId")
);

CREATE TABLE "finding" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "ruleId" TEXT NOT NULL,
    "outcome" "FindingOutcome" NOT NULL,
    "scope" JSONB NOT NULL,
    "detail" JSONB NOT NULL,

    CONSTRAINT "finding_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "finding_source" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "findingId" TEXT NOT NULL,
    "role" "FindingSourceRole" NOT NULL,
    "claimId" TEXT,
    "observationId" TEXT,

    CONSTRAINT "finding_source_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "source_relationship" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "fromVersionId" TEXT NOT NULL,
    "toVersionId" TEXT NOT NULL,
    "kind" "SourceRelationshipKind" NOT NULL,
    "detail" JSONB,

    CONSTRAINT "source_relationship_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "review_event" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "claimId" TEXT,
    "findingId" TEXT,
    "relationshipId" TEXT,
    "decision" "ReviewDecision" NOT NULL,
    "reason" TEXT NOT NULL,
    "reviewerId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "review_event_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "evidence_version_caseId_idx" ON "evidence_version"("caseId");
CREATE UNIQUE INDEX "evidence_version_id_caseId_sha256_key" ON "evidence_version"("id", "caseId", "sha256");
CREATE UNIQUE INDEX "evidence_version_id_caseId_key" ON "evidence_version"("id", "caseId");
CREATE UNIQUE INDEX "evidence_version_documentId_version_key" ON "evidence_version"("documentId", "version");
CREATE UNIQUE INDEX "check_run_id_caseId_key" ON "check_run"("id", "caseId");
CREATE UNIQUE INDEX "check_run_caseId_inputKey_status_key" ON "check_run"("caseId", "inputKey", "status");
CREATE UNIQUE INDEX "check_run_caseId_topic_version_key" ON "check_run"("caseId", "topic", "version");
CREATE INDEX "check_run_input_evidenceVersionId_idx" ON "check_run_input"("evidenceVersionId");
CREATE INDEX "observation_runId_idx" ON "observation"("runId");
CREATE UNIQUE INDEX "observation_id_caseId_key" ON "observation"("id", "caseId");
CREATE INDEX "claim_caseId_kind_idx" ON "claim"("caseId", "kind");
CREATE INDEX "claim_runId_idx" ON "claim"("runId");
CREATE UNIQUE INDEX "claim_id_caseId_key" ON "claim"("id", "caseId");
CREATE INDEX "claim_observation_observationId_idx" ON "claim_observation"("observationId");
CREATE INDEX "finding_caseId_outcome_idx" ON "finding"("caseId", "outcome");
CREATE INDEX "finding_runId_idx" ON "finding"("runId");
CREATE UNIQUE INDEX "finding_id_caseId_key" ON "finding"("id", "caseId");
CREATE INDEX "finding_source_findingId_idx" ON "finding_source"("findingId");
CREATE INDEX "finding_source_claimId_idx" ON "finding_source"("claimId");
CREATE INDEX "finding_source_observationId_idx" ON "finding_source"("observationId");
CREATE INDEX "source_relationship_caseId_idx" ON "source_relationship"("caseId");
CREATE UNIQUE INDEX "source_relationship_id_caseId_key" ON "source_relationship"("id", "caseId");
CREATE UNIQUE INDEX "source_relationship_fromVersionId_toVersionId_kind_key" ON "source_relationship"("fromVersionId", "toVersionId", "kind");
CREATE UNIQUE INDEX "review_event_claimId_sequence_key" ON "review_event"("claimId", "sequence");
CREATE UNIQUE INDEX "review_event_findingId_sequence_key" ON "review_event"("findingId", "sequence");
CREATE UNIQUE INDEX "review_event_relationshipId_sequence_key" ON "review_event"("relationshipId", "sequence");
CREATE UNIQUE INDEX "evidence_file_id_caseId_sha256Hash_key" ON "evidence_file"("id", "caseId", "sha256Hash");
ALTER TABLE "evidence_version" ADD CONSTRAINT "evidence_version_id_caseId_sha256_fkey" FOREIGN KEY ("id", "caseId", "sha256") REFERENCES "evidence_file"("id", "caseId", "sha256Hash") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "evidence_version" ADD CONSTRAINT "evidence_version_documentId_caseId_fkey" FOREIGN KEY ("documentId", "caseId") REFERENCES "evidence_version"("id", "caseId") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "check_run" ADD CONSTRAINT "check_run_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "case"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "check_run" ADD CONSTRAINT "check_run_startedById_fkey" FOREIGN KEY ("startedById") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "check_run_input" ADD CONSTRAINT "check_run_input_runId_caseId_fkey" FOREIGN KEY ("runId", "caseId") REFERENCES "check_run"("id", "caseId") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "check_run_input" ADD CONSTRAINT "check_run_input_evidenceVersionId_caseId_fkey" FOREIGN KEY ("evidenceVersionId", "caseId") REFERENCES "evidence_version"("id", "caseId") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "observation" ADD CONSTRAINT "observation_runId_caseId_fkey" FOREIGN KEY ("runId", "caseId") REFERENCES "check_run"("id", "caseId") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "observation" ADD CONSTRAINT "observation_runId_evidenceVersionId_fkey" FOREIGN KEY ("runId", "evidenceVersionId") REFERENCES "check_run_input"("runId", "evidenceVersionId") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "claim" ADD CONSTRAINT "claim_runId_caseId_fkey" FOREIGN KEY ("runId", "caseId") REFERENCES "check_run"("id", "caseId") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "claim_observation" ADD CONSTRAINT "claim_observation_claimId_caseId_fkey" FOREIGN KEY ("claimId", "caseId") REFERENCES "claim"("id", "caseId") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "claim_observation" ADD CONSTRAINT "claim_observation_observationId_caseId_fkey" FOREIGN KEY ("observationId", "caseId") REFERENCES "observation"("id", "caseId") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "finding" ADD CONSTRAINT "finding_runId_caseId_fkey" FOREIGN KEY ("runId", "caseId") REFERENCES "check_run"("id", "caseId") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "finding_source" ADD CONSTRAINT "finding_source_findingId_caseId_fkey" FOREIGN KEY ("findingId", "caseId") REFERENCES "finding"("id", "caseId") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "finding_source" ADD CONSTRAINT "finding_source_claimId_caseId_fkey" FOREIGN KEY ("claimId", "caseId") REFERENCES "claim"("id", "caseId") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "finding_source" ADD CONSTRAINT "finding_source_observationId_caseId_fkey" FOREIGN KEY ("observationId", "caseId") REFERENCES "observation"("id", "caseId") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "source_relationship" ADD CONSTRAINT "source_relationship_runId_caseId_fkey" FOREIGN KEY ("runId", "caseId") REFERENCES "check_run"("id", "caseId") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "source_relationship" ADD CONSTRAINT "source_relationship_fromVersionId_caseId_fkey" FOREIGN KEY ("fromVersionId", "caseId") REFERENCES "evidence_version"("id", "caseId") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "source_relationship" ADD CONSTRAINT "source_relationship_toVersionId_caseId_fkey" FOREIGN KEY ("toVersionId", "caseId") REFERENCES "evidence_version"("id", "caseId") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "review_event" ADD CONSTRAINT "review_event_claimId_caseId_fkey" FOREIGN KEY ("claimId", "caseId") REFERENCES "claim"("id", "caseId") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "review_event" ADD CONSTRAINT "review_event_findingId_caseId_fkey" FOREIGN KEY ("findingId", "caseId") REFERENCES "finding"("id", "caseId") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "review_event" ADD CONSTRAINT "review_event_relationshipId_caseId_fkey" FOREIGN KEY ("relationshipId", "caseId") REFERENCES "source_relationship"("id", "caseId") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "review_event" ADD CONSTRAINT "review_event_reviewerId_fkey" FOREIGN KEY ("reviewerId") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- What a row may say.
ALTER TABLE "evidence_version" ADD CONSTRAINT "evidence_version_first_names_itself"
  CHECK ("version" >= 1 AND ("version" = 1) = ("documentId" = "id"));
ALTER TABLE "check_run" ADD CONSTRAINT "check_run_failure_has_no_place"
  CHECK (("status" = 'COMPLETED') = ("version" IS NOT NULL) AND ("status" = 'ERROR') = ("error" IS NOT NULL));
-- A time without a known zone stays as raw text; it cannot be put on a UTC line.
ALTER TABLE "observation" ADD CONSTRAINT "observation_time_known"
  CHECK ("timeTo" >= "timeFrom" AND ("timeZone" IS NOT NULL OR ("timeFrom" IS NULL AND "timeTo" IS NULL)));
ALTER TABLE "claim" ADD CONSTRAINT "claim_time_known"
  CHECK ("timeTo" >= "timeFrom" AND ("timeZone" IS NOT NULL OR ("timeFrom" IS NULL AND "timeTo" IS NULL)));
ALTER TABLE "finding_source" ADD CONSTRAINT "finding_source_names_one"
  CHECK (num_nonnulls("claimId", "observationId") = 1);
ALTER TABLE "source_relationship" ADD CONSTRAINT "source_relationship_two_files"
  CHECK ("fromVersionId" <> "toVersionId");
ALTER TABLE "review_event" ADD CONSTRAINT "review_event_names_one"
  CHECK (num_nonnulls("claimId", "findingId", "relationshipId") = 1 AND "sequence" >= 1);
ALTER TABLE "review_event" ADD CONSTRAINT "review_event_gives_a_reason"
  CHECK (btrim("reason") <> '');

-- Every file already on a case is version 1 of its own document. Only read here, nothing in it changes.
INSERT INTO "evidence_version" ("id", "caseId", "sha256", "documentId", "version")
SELECT "id", "caseId", "sha256Hash", "id", 1 FROM "evidence_file";

-- Append-only, like the audit log.
CREATE FUNCTION provenance_is_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
END
$$;

DO $$
DECLARE
  name text;
BEGIN
  FOREACH name IN ARRAY ARRAY[
    'evidence_version', 'check_run', 'check_run_input', 'observation', 'claim', 'claim_observation',
    'finding', 'finding_source', 'source_relationship', 'review_event'
  ] LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION provenance_is_append_only()', name || '_no_change', name);
    EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION provenance_is_append_only()', name || '_no_truncate', name);
  END LOOP;
END
$$;
