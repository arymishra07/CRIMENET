-- Recordings: what was read from an MP4 or WAV, officers' clock corrections, and pictures that look like a frame. All new.
-- CreateEnum
CREATE TYPE "MediaLinkDecision" AS ENUM ('CONFIRMED', 'REJECTED');

-- CreateTable
CREATE TABLE "media_reading" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "evidenceFileId" TEXT NOT NULL,
    "readerVersion" TEXT NOT NULL,
    "report" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "media_reading_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "media_frame" (
    "readingId" TEXT NOT NULL,
    "pts" BIGINT NOT NULL,
    "hash" TEXT NOT NULL,
    "detail" INTEGER NOT NULL,

    CONSTRAINT "media_frame_pkey" PRIMARY KEY ("readingId","pts")
);

-- CreateTable
CREATE TABLE "media_clock_correction" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "evidenceFileId" TEXT NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "enteredAs" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "media_clock_correction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "media_frame_link" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "pictureId" TEXT NOT NULL,
    "videoId" TEXT NOT NULL,
    "readingId" TEXT NOT NULL,
    "pts" BIGINT NOT NULL,
    "distance" INTEGER NOT NULL,
    "matchingFrames" INTEGER NOT NULL,
    "firstPts" BIGINT NOT NULL,
    "lastPts" BIGINT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "media_frame_link_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "media_link_review" (
    "id" TEXT NOT NULL,
    "linkId" TEXT NOT NULL,
    "decision" "MediaLinkDecision" NOT NULL,
    "reason" TEXT NOT NULL,
    "reviewedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "media_link_review_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "media_reading_evidenceFileId_readerVersion_key" ON "media_reading"("evidenceFileId", "readerVersion");

-- CreateIndex
CREATE UNIQUE INDEX "media_reading_id_evidenceFileId_caseId_key" ON "media_reading"("id", "evidenceFileId", "caseId");

-- CreateIndex
CREATE INDEX "media_clock_correction_evidenceFileId_idx" ON "media_clock_correction"("evidenceFileId");

-- CreateIndex
CREATE INDEX "media_frame_link_videoId_idx" ON "media_frame_link"("videoId");

-- CreateIndex
CREATE UNIQUE INDEX "media_frame_link_pictureId_videoId_key" ON "media_frame_link"("pictureId", "videoId");

-- CreateIndex
CREATE INDEX "media_link_review_linkId_createdAt_idx" ON "media_link_review"("linkId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "evidence_file_id_caseId_key" ON "evidence_file"("id", "caseId");

-- AddForeignKey
ALTER TABLE "media_reading" ADD CONSTRAINT "media_reading_evidenceFileId_caseId_fkey" FOREIGN KEY ("evidenceFileId", "caseId") REFERENCES "evidence_file"("id", "caseId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "media_frame" ADD CONSTRAINT "media_frame_readingId_fkey" FOREIGN KEY ("readingId") REFERENCES "media_reading"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "media_clock_correction" ADD CONSTRAINT "media_clock_correction_evidenceFileId_caseId_fkey" FOREIGN KEY ("evidenceFileId", "caseId") REFERENCES "evidence_file"("id", "caseId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "media_frame_link" ADD CONSTRAINT "media_frame_link_pictureId_caseId_fkey" FOREIGN KEY ("pictureId", "caseId") REFERENCES "evidence_file"("id", "caseId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "media_frame_link" ADD CONSTRAINT "media_frame_link_videoId_caseId_fkey" FOREIGN KEY ("videoId", "caseId") REFERENCES "evidence_file"("id", "caseId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "media_frame_link" ADD CONSTRAINT "media_frame_link_readingId_videoId_caseId_fkey" FOREIGN KEY ("readingId", "videoId", "caseId") REFERENCES "media_reading"("id", "evidenceFileId", "caseId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "media_link_review" ADD CONSTRAINT "media_link_review_linkId_fkey" FOREIGN KEY ("linkId") REFERENCES "media_frame_link"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Rules the schema language cannot say.
ALTER TABLE "media_clock_correction" ADD CONSTRAINT "media_clock_correction_explained"
  CHECK (length(btrim("source")) > 0 AND length(btrim("reason")) > 0);
ALTER TABLE "media_link_review" ADD CONSTRAINT "media_link_review_explained" CHECK (length(btrim("reason")) > 0);
ALTER TABLE "media_frame_link" ADD CONSTRAINT "media_frame_link_two_files" CHECK ("pictureId" <> "videoId");

-- A reading, a correction or a decision is never rewritten; a new one is added beside it.
CREATE FUNCTION media_records_are_not_rewritten() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% keeps what was written; add a new record', TG_TABLE_NAME;
END
$$;
CREATE TRIGGER media_reading_no_change BEFORE UPDATE ON "media_reading" FOR EACH ROW EXECUTE FUNCTION media_records_are_not_rewritten();
CREATE TRIGGER media_frame_no_change BEFORE UPDATE ON "media_frame" FOR EACH ROW EXECUTE FUNCTION media_records_are_not_rewritten();
CREATE TRIGGER media_clock_correction_no_change BEFORE UPDATE ON "media_clock_correction" FOR EACH ROW EXECUTE FUNCTION media_records_are_not_rewritten();
CREATE TRIGGER media_frame_link_no_change BEFORE UPDATE ON "media_frame_link" FOR EACH ROW EXECUTE FUNCTION media_records_are_not_rewritten();
CREATE TRIGGER media_link_review_no_change BEFORE UPDATE ON "media_link_review" FOR EACH ROW EXECUTE FUNCTION media_records_are_not_rewritten();
