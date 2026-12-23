-- A second officer for corrections that do not match the page, and for decisions against a result. Additive.
-- CreateEnum
CREATE TYPE "SecondAnswer" AS ENUM ('CONFIRMED', 'REFUSED');

-- AlterTable
ALTER TABLE "review_event" ADD COLUMN "needsSecond" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "second_review" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "officerRunId" TEXT,
    "reviewEventId" TEXT,
    "authorId" TEXT NOT NULL,
    "officerId" TEXT NOT NULL,
    "answer" "SecondAnswer" NOT NULL,
    "reason" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "second_review_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "second_review_officerRunId_key" ON "second_review"("officerRunId");

-- CreateIndex
CREATE UNIQUE INDEX "second_review_reviewEventId_key" ON "second_review"("reviewEventId");

-- CreateIndex
CREATE INDEX "second_review_caseId_idx" ON "second_review"("caseId");

-- CreateIndex
CREATE UNIQUE INDEX "check_run_id_caseId_startedById_key" ON "check_run"("id", "caseId", "startedById");

-- CreateIndex
CREATE UNIQUE INDEX "review_event_id_caseId_reviewerId_key" ON "review_event"("id", "caseId", "reviewerId");

-- AddForeignKey
ALTER TABLE "second_review" ADD CONSTRAINT "second_review_officerRunId_caseId_authorId_fkey" FOREIGN KEY ("officerRunId", "caseId", "authorId") REFERENCES "check_run"("id", "caseId", "startedById") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "second_review" ADD CONSTRAINT "second_review_reviewEventId_caseId_authorId_fkey" FOREIGN KEY ("reviewEventId", "caseId", "authorId") REFERENCES "review_event"("id", "caseId", "reviewerId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "second_review" ADD CONSTRAINT "second_review_officerId_fkey" FOREIGN KEY ("officerId") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- What a row may say. The author is held by the references above, so nobody can answer for themselves.
ALTER TABLE "second_review" ADD CONSTRAINT "second_review_names_one" CHECK (num_nonnulls("officerRunId", "reviewEventId") = 1);
ALTER TABLE "second_review" ADD CONSTRAINT "second_review_by_somebody_else" CHECK ("officerId" <> "authorId");
ALTER TABLE "second_review" ADD CONSTRAINT "second_review_gives_a_reason" CHECK (btrim("reason") <> '');

-- Append-only, like the records it answers.
CREATE TRIGGER "second_review_no_change" BEFORE UPDATE OR DELETE ON "second_review" FOR EACH ROW EXECUTE FUNCTION provenance_is_append_only();
CREATE TRIGGER "second_review_no_truncate" BEFORE TRUNCATE ON "second_review" FOR EACH STATEMENT EXECUTE FUNCTION provenance_is_append_only();
