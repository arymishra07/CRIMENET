-- An optional reader outside the network: the agency's permission, and one row for each call. All new.
-- CreateEnum
CREATE TYPE "SecondReadingState" AS ENUM ('RUNNING', 'DONE', 'ERROR');

-- CreateTable
CREATE TABLE "second_reader_approval" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "region" TEXT NOT NULL,
    "approvedBy" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "approvedOn" DATE NOT NULL,
    "recordedById" TEXT NOT NULL,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "withdrawnById" TEXT,
    "withdrawnAt" TIMESTAMP(3),

    CONSTRAINT "second_reader_approval_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "second_reading" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "evidenceFileId" TEXT NOT NULL,
    "page" INTEGER NOT NULL,
    "part" TEXT NOT NULL,
    "target" TEXT NOT NULL,
    "sourceKey" TEXT NOT NULL,
    "inputKey" TEXT NOT NULL,
    "promptVersion" TEXT NOT NULL,
    "approvalId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "region" TEXT NOT NULL,
    "askedModel" TEXT NOT NULL,
    "answeredBy" TEXT,
    "picture" BOOLEAN NOT NULL,
    "hidden" INTEGER NOT NULL DEFAULT 0,
    "state" "SecondReadingState" NOT NULL DEFAULT 'RUNNING',
    "error" TEXT,
    "result" JSONB,
    "dropped" INTEGER NOT NULL DEFAULT 0,
    "costNanoUsd" BIGINT NOT NULL,
    "costEstimated" BOOLEAN NOT NULL DEFAULT true,
    "inputTokens" INTEGER,
    "outputTokens" INTEGER,
    "cacheRead" INTEGER,
    "cacheWrite" INTEGER,
    "startedById" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "second_reading_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "second_reader_approval_withdrawnAt_recordedAt_idx" ON "second_reader_approval"("withdrawnAt", "recordedAt");

-- CreateIndex
CREATE INDEX "second_reading_evidenceFileId_part_page_idx" ON "second_reading"("evidenceFileId", "part", "page");

-- CreateIndex
CREATE INDEX "second_reading_inputKey_idx" ON "second_reading"("inputKey");

-- CreateIndex
CREATE INDEX "second_reading_startedAt_idx" ON "second_reading"("startedAt");

-- AddForeignKey
ALTER TABLE "second_reading" ADD CONSTRAINT "second_reading_evidenceFileId_caseId_fkey" FOREIGN KEY ("evidenceFileId", "caseId") REFERENCES "evidence_file"("id", "caseId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "second_reading" ADD CONSTRAINT "second_reading_approvalId_fkey" FOREIGN KEY ("approvalId") REFERENCES "second_reader_approval"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- Rules the schema language cannot say.
-- The same input is never running twice and never answered twice.
CREATE UNIQUE INDEX "second_reading_one_answer" ON "second_reading"("inputKey") WHERE "state" IN ('RUNNING', 'DONE');
ALTER TABLE "second_reading" ADD CONSTRAINT "second_reading_cost_counted" CHECK ("costNanoUsd" >= 0);
-- A failure is an error with a reason. It never looks like an answer in which nothing was found.
ALTER TABLE "second_reading" ADD CONSTRAINT "second_reading_error_said" CHECK (("state" = 'ERROR') = ("error" IS NOT NULL));
ALTER TABLE "second_reading" ADD CONSTRAINT "second_reading_result_when_done" CHECK (("state" = 'DONE') = ("result" IS NOT NULL));
ALTER TABLE "second_reading" ADD CONSTRAINT "second_reading_finished" CHECK (("state" = 'RUNNING') = ("finishedAt" IS NULL));
ALTER TABLE "second_reader_approval" ADD CONSTRAINT "second_reader_approval_region" CHECK ("region" IN ('us', 'global'));
ALTER TABLE "second_reader_approval" ADD CONSTRAINT "second_reader_approval_withdrawn" CHECK (("withdrawnAt" IS NULL) = ("withdrawnById" IS NULL));
-- One permission counts at a time.
CREATE UNIQUE INDEX "second_reader_approval_one" ON "second_reader_approval"((true)) WHERE "withdrawnAt" IS NULL;
