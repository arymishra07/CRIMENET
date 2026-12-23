-- Large recordings that arrive in parts. No existing row changes.

-- CreateEnum
CREATE TYPE "RecordingUploadState" AS ENUM ('RECEIVING', 'CHECKING', 'RECORDED', 'FAILED', 'CANCELLED', 'EXPIRED');

-- CreateTable
CREATE TABLE "recording_upload" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "startedById" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "declaredMimeType" TEXT NOT NULL,
    "sizeBytes" BIGINT NOT NULL,
    "partBytes" INTEGER NOT NULL,
    "partCount" INTEGER NOT NULL,
    "statedSha256" TEXT,
    "sourceType" "EvidenceSourceType",
    "collection" JSONB,
    "storageKey" TEXT NOT NULL,
    "storeUploadId" TEXT NOT NULL,
    "state" "RecordingUploadState" NOT NULL DEFAULT 'RECEIVING',
    "problem" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "sentAt" TIMESTAMP(3),
    "checkQueuedAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),
    "cleanedAt" TIMESTAMP(3),
    "evidenceFileId" TEXT,

    CONSTRAINT "recording_upload_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recording_upload_part" (
    "uploadId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recording_upload_part_pkey" PRIMARY KEY ("uploadId","number")
);

-- CreateIndex
CREATE UNIQUE INDEX "recording_upload_storageKey_key" ON "recording_upload"("storageKey");

-- CreateIndex
CREATE INDEX "recording_upload_caseId_startedById_idx" ON "recording_upload"("caseId", "startedById");

-- CreateIndex
CREATE INDEX "recording_upload_state_idx" ON "recording_upload"("state");

-- AddForeignKey
ALTER TABLE "recording_upload" ADD CONSTRAINT "recording_upload_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "case"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recording_upload" ADD CONSTRAINT "recording_upload_evidenceFileId_caseId_fkey" FOREIGN KEY ("evidenceFileId", "caseId") REFERENCES "evidence_file"("id", "caseId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "recording_upload_part" ADD CONSTRAINT "recording_upload_part_uploadId_fkey" FOREIGN KEY ("uploadId") REFERENCES "recording_upload"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- What a row may say. An upload names an evidence file exactly when it became one.
ALTER TABLE "recording_upload"
  ADD CONSTRAINT "recording_upload_sizes" CHECK ("sizeBytes" > 0 AND "partBytes" > 0 AND "partCount" BETWEEN 1 AND 10000),
  ADD CONSTRAINT "recording_upload_file_when_recorded" CHECK (("state" = 'RECORDED') = ("evidenceFileId" IS NOT NULL)),
  ADD CONSTRAINT "recording_upload_whole_before_check" CHECK ("state" NOT IN ('CHECKING', 'RECORDED') OR "sentAt" IS NOT NULL),
  ADD CONSTRAINT "recording_upload_hash" CHECK ("statedSha256" ~ '^[0-9a-f]{64}$');
ALTER TABLE "recording_upload_part"
  ADD CONSTRAINT "recording_upload_part_number" CHECK ("number" >= 1),
  ADD CONSTRAINT "recording_upload_part_hash" CHECK ("sha256" ~ '^[0-9a-f]{64}$');

-- One more scan state, for a file the virus scanner cannot take. The check only gets wider: every value stored so far
-- still fits.
ALTER TABLE "evidence_file" DROP CONSTRAINT "evidence_file_scan_status_known";
ALTER TABLE "evidence_file" ADD CONSTRAINT "evidence_file_scan_status_known"
  CHECK ("scanStatus" IN ('PENDING_SCAN', 'CLEAN', 'QUARANTINED', 'SCAN_UNAVAILABLE', 'ERROR', 'TOO_LARGE_FOR_SCANNER'));
