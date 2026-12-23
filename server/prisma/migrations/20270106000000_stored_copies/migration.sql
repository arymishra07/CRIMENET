-- The copies of one file, and what the application writes in the file store. All new; nothing existing is altered but the list of watched tables.

-- CreateEnum
CREATE TYPE "CopyPlace" AS ENUM ('QUARANTINE', 'ORIGINAL', 'WORKING');

-- CreateEnum
CREATE TYPE "CopyState" AS ENUM ('MAKING', 'KEPT', 'DIFFERS', 'REMOVED');

-- CreateTable
CREATE TABLE "stored_copy" (
    "id" TEXT NOT NULL,
    "evidenceFileId" TEXT NOT NULL,
    "place" "CopyPlace" NOT NULL,
    "storageKey" TEXT NOT NULL,
    "madeFrom" "CopyPlace",
    "sizeBytes" BIGINT NOT NULL,
    "sha256" TEXT NOT NULL,
    "sha512" TEXT NOT NULL,
    "state" "CopyState" NOT NULL,
    "claimedUntil" TIMESTAMP(3),
    "madeAt" TIMESTAMP(3),
    "comparedAt" TIMESTAMP(3),
    "matches" BOOLEAN,
    "problem" TEXT,
    "usedAt" TIMESTAMP(3),
    "removedAt" TIMESTAMP(3),

    CONSTRAINT "stored_copy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "announced_write" (
    "id" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "announcedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),
    "failed" BOOLEAN NOT NULL DEFAULT false,
    "recordSeq" BIGINT,

    CONSTRAINT "announced_write_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "stored_copy_storageKey_key" ON "stored_copy"("storageKey");

-- CreateIndex
CREATE INDEX "stored_copy_place_state_idx" ON "stored_copy"("place", "state");

-- CreateIndex
CREATE UNIQUE INDEX "stored_copy_evidenceFileId_place_key" ON "stored_copy"("evidenceFileId", "place");

-- CreateIndex
CREATE UNIQUE INDEX "announced_write_recordSeq_key" ON "announced_write"("recordSeq");

-- CreateIndex
CREATE INDEX "announced_write_storageKey_kind_idx" ON "announced_write"("storageKey", "kind");

-- CreateIndex
CREATE INDEX "announced_write_announcedAt_idx" ON "announced_write"("announcedAt");

-- Below: written by hand.
ALTER TABLE "announced_write" ADD CONSTRAINT "announced_write_kind" CHECK ("kind" IN ('WRITE', 'DELETE'));

-- Both are watched like the tables of 20261231000000_direct_access. The triggers come before the list names them:
-- the other way round the watch would count as switched off for a moment.
DO $$
DECLARE
  watched record;
BEGIN
  FOR watched IN SELECT * FROM (VALUES
    ('stored_copy', 'id,evidenceFileId,place,storageKey,sizeBytes,sha256,sha512', 'id'),
    ('announced_write', 'id,storageKey,kind,announcedAt', 'id')
  ) AS list("name", "fixed", "keys") LOOP
    EXECUTE format('CREATE TRIGGER direct_change AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION note_direct_change(%L, %L)',
      watched.name, watched.fixed, watched.keys);
    EXECUTE format('CREATE TRIGGER direct_truncate AFTER TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION note_direct_change()', watched.name);
    EXECUTE format('ALTER TABLE %I ENABLE ALWAYS TRIGGER direct_change', watched.name);
    EXECUTE format('ALTER TABLE %I ENABLE ALWAYS TRIGGER direct_truncate', watched.name);
  END LOOP;
END
$$;

CREATE OR REPLACE FUNCTION direct_watch_list() RETURNS TABLE ("name" text, "fixed" text, "keys" text) LANGUAGE sql IMMUTABLE AS $$
  VALUES
    ('evidence_file', 'id,caseId,originalFileName,declaredMimeType,detectedMimeType,sizeBytes,sha256Hash,sha512Hash,storageKey,origin,uploadedById,uploadedAt', 'id'),
    ('evidence_version', '*', 'id'),
    ('evidence_artifact', '*', 'id'),
    ('evidence_stage_log', 'id,evidenceFileId,stage,startedAt', 'id'),
    ('fir_intake', 'id,uploadedById,declaredMimeType,detectedMimeType,sizeBytes,sha256Hash,sha512Hash,storageKey,uploadedAt', 'id'),
    ('case_fir_choice', '*', 'id'),
    ('file_time_reading', '*', 'id'),
    ('collection_statement', '*', 'id'),
    ('time_explanation', '*', 'id'),
    ('check_run', '*', 'id'),
    ('check_run_input', '*', 'runId,evidenceVersionId'),
    ('observation', '*', 'id'),
    ('claim', '*', 'id'),
    ('claim_observation', '*', 'claimId,observationId'),
    ('finding', '*', 'id'),
    ('finding_source', '*', 'id'),
    ('source_relationship', '*', 'id'),
    ('review_event', '*', 'id'),
    ('download_receipt', 'id,userId,evidenceFileId,grantId,deliveredSha256,watermarkId,sizeBytes,at', 'id'),
    ('case_export', 'id,caseId,exportedById,createdAt,needsApproval', 'id'),
    ('audit_log', '*', 'id'),
    ('ledger_anchor', '*', 'id'),
    ('direct_account', '*', 'store,name'),
    ('direct_record', '*', 'seq'),
    ('stored_file_check', 'evidenceFileId', 'evidenceFileId'),
    ('outside_change', 'id,subject,kind,evidenceFileId,caseId,createdAt', 'id'),
    ('direct_watch', 'id', 'id'),
    ('stored_copy', 'id,evidenceFileId,place,storageKey,sizeBytes,sha256,sha512', 'id'),
    ('announced_write', 'id,storageKey,kind,announcedAt', 'id')
$$;
