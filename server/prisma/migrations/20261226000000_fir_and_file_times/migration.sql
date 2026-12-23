-- An FIR given before its case, which file is the FIR of a case, and what is known about the time before upload. All new.
-- CreateEnum
CREATE TYPE "FirIntakeState" AS ENUM ('OPEN', 'ATTACHED', 'DISCARDED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "FileTimeOutcome" AS ENUM ('FOUND', 'NONE', 'ERROR');

-- CreateTable
CREATE TABLE "fir_intake" (
    "id" TEXT NOT NULL,
    "uploadedById" TEXT NOT NULL,
    "originalFileName" TEXT NOT NULL,
    "declaredMimeType" TEXT NOT NULL,
    "detectedMimeType" TEXT NOT NULL,
    "sizeBytes" BIGINT NOT NULL,
    "sha256Hash" TEXT NOT NULL,
    "sha512Hash" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "scanStatus" TEXT NOT NULL,
    "scanEngine" TEXT,
    "scanDetails" TEXT,
    "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "ledgerTxId" TEXT,
    "ledgerState" TEXT NOT NULL DEFAULT 'PENDING',
    "reading" JSONB,
    "readAt" TIMESTAMP(3),
    "readError" TEXT,
    "state" "FirIntakeState" NOT NULL DEFAULT 'OPEN',
    "endedAt" TIMESTAMP(3),
    "caseId" TEXT,
    "bytesRemovedAt" TIMESTAMP(3),

    CONSTRAINT "fir_intake_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "case_fir_choice" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "evidenceFileId" TEXT NOT NULL,
    "reason" TEXT,
    "chosenById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "case_fir_choice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "file_time_reading" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "evidenceFileId" TEXT NOT NULL,
    "readerVersion" TEXT NOT NULL,
    "outcome" "FileTimeOutcome" NOT NULL,
    "times" JSONB NOT NULL,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "file_time_reading_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "collection_statement" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "evidenceFileId" TEXT NOT NULL,
    "collectedAt" TIMESTAMP(3),
    "enteredAs" TEXT,
    "collectedBy" TEXT,
    "source" TEXT,
    "statedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "collection_statement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "time_explanation" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "evidenceFileId" TEXT NOT NULL,
    "codes" TEXT[],
    "explanation" TEXT NOT NULL,
    "explainedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "time_explanation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "fir_intake_storageKey_key" ON "fir_intake"("storageKey");

-- CreateIndex
CREATE INDEX "fir_intake_uploadedById_state_idx" ON "fir_intake"("uploadedById", "state");

-- CreateIndex
CREATE INDEX "fir_intake_state_expiresAt_idx" ON "fir_intake"("state", "expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "case_fir_choice_caseId_number_key" ON "case_fir_choice"("caseId", "number");

-- CreateIndex
CREATE INDEX "file_time_reading_evidenceFileId_createdAt_idx" ON "file_time_reading"("evidenceFileId", "createdAt");

-- CreateIndex
CREATE INDEX "collection_statement_evidenceFileId_createdAt_idx" ON "collection_statement"("evidenceFileId", "createdAt");

-- CreateIndex
CREATE INDEX "time_explanation_evidenceFileId_createdAt_idx" ON "time_explanation"("evidenceFileId", "createdAt");

-- AddForeignKey
ALTER TABLE "fir_intake" ADD CONSTRAINT "fir_intake_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "fir_intake" ADD CONSTRAINT "fir_intake_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "case"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "case_fir_choice" ADD CONSTRAINT "case_fir_choice_evidenceFileId_caseId_fkey" FOREIGN KEY ("evidenceFileId", "caseId") REFERENCES "evidence_file"("id", "caseId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "file_time_reading" ADD CONSTRAINT "file_time_reading_evidenceFileId_caseId_fkey" FOREIGN KEY ("evidenceFileId", "caseId") REFERENCES "evidence_file"("id", "caseId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "collection_statement" ADD CONSTRAINT "collection_statement_evidenceFileId_caseId_fkey" FOREIGN KEY ("evidenceFileId", "caseId") REFERENCES "evidence_file"("id", "caseId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "time_explanation" ADD CONSTRAINT "time_explanation_evidenceFileId_caseId_fkey" FOREIGN KEY ("evidenceFileId", "caseId") REFERENCES "evidence_file"("id", "caseId") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- Rules the schema language cannot say.
ALTER TABLE "fir_intake" ADD CONSTRAINT "fir_intake_case_when_attached" CHECK (("state" = 'ATTACHED') = ("caseId" IS NOT NULL));
ALTER TABLE "fir_intake" ADD CONSTRAINT "fir_intake_ended" CHECK (("state" = 'OPEN') = ("endedAt" IS NULL));
-- The file of an FIR that became evidence is never removed, and case text is not kept once an intake has ended.
ALTER TABLE "fir_intake" ADD CONSTRAINT "fir_intake_removed_only_unused" CHECK ("bytesRemovedAt" IS NULL OR "state" IN ('DISCARDED', 'EXPIRED'));
ALTER TABLE "fir_intake" ADD CONSTRAINT "fir_intake_reading_only_open" CHECK ("reading" IS NULL OR "state" = 'OPEN');
ALTER TABLE "case_fir_choice" ADD CONSTRAINT "case_fir_choice_explained"
  CHECK ("number" = 1 OR ("number" > 1 AND "chosenById" IS NOT NULL AND length(btrim(coalesce("reason", ''))) > 0));
ALTER TABLE "file_time_reading" ADD CONSTRAINT "file_time_reading_error_said" CHECK (("outcome" = 'ERROR') = ("error" IS NOT NULL));
ALTER TABLE "collection_statement" ADD CONSTRAINT "collection_statement_says_something"
  CHECK ("collectedAt" IS NOT NULL OR length(btrim(coalesce("collectedBy", ''))) > 0 OR length(btrim(coalesce("source", ''))) > 0);
ALTER TABLE "collection_statement" ADD CONSTRAINT "collection_statement_as_given" CHECK (("collectedAt" IS NULL) = ("enteredAs" IS NULL));
ALTER TABLE "time_explanation" ADD CONSTRAINT "time_explanation_explained" CHECK (length(btrim("explanation")) > 0 AND cardinality("codes") > 0);

-- What was received stays as it was received, and an intake ends once.
CREATE FUNCTION fir_intake_is_a_receipt() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'fir_intake_is_a_receipt: the row stays';
  END IF;
  IF (NEW."id", NEW."uploadedById", NEW."sha256Hash", NEW."sha512Hash", NEW."sizeBytes", NEW."storageKey", NEW."uploadedAt")
     IS DISTINCT FROM (OLD."id", OLD."uploadedById", OLD."sha256Hash", OLD."sha512Hash", OLD."sizeBytes", OLD."storageKey", OLD."uploadedAt") THEN
    RAISE EXCEPTION 'fir_intake_is_a_receipt: what was received is not changed';
  END IF;
  IF OLD."state" <> 'OPEN' AND (NEW."state" <> OLD."state" OR NEW."caseId" IS DISTINCT FROM OLD."caseId") THEN
    RAISE EXCEPTION 'fir_intake_is_a_receipt: it has ended';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER fir_intake_receipt BEFORE UPDATE OR DELETE ON "fir_intake" FOR EACH ROW EXECUTE FUNCTION fir_intake_is_a_receipt();

-- Choices, readings, statements and explanations are only ever added.
CREATE FUNCTION before_upload_records_stay() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'before_upload_records_stay: % keeps what was written; add a new record', TG_TABLE_NAME;
END
$$;
CREATE TRIGGER case_fir_choice_stays BEFORE UPDATE OR DELETE ON "case_fir_choice" FOR EACH ROW EXECUTE FUNCTION before_upload_records_stay();
CREATE TRIGGER file_time_reading_stays BEFORE UPDATE OR DELETE ON "file_time_reading" FOR EACH ROW EXECUTE FUNCTION before_upload_records_stay();
CREATE TRIGGER collection_statement_stays BEFORE UPDATE OR DELETE ON "collection_statement" FOR EACH ROW EXECUTE FUNCTION before_upload_records_stay();
CREATE TRIGGER time_explanation_stays BEFORE UPDATE OR DELETE ON "time_explanation" FOR EACH ROW EXECUTE FUNCTION before_upload_records_stay();
