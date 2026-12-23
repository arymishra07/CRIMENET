-- Four designations, an assignment that only lets files be handed in, and the records that go with them. Only adds:
-- no account, invitation or assignment is changed. An older server cannot read an account, invitation or assignment
-- that carries one of the new values; see "Migration and rollback" in docs/implementation/M30.md before going back.

ALTER TYPE "Role" ADD VALUE 'STATION_HEAD';
ALTER TYPE "Role" ADD VALUE 'CYBER_SECURITY_HEAD';
ALTER TYPE "Role" ADD VALUE 'UPLOADER';
ALTER TYPE "Role" ADD VALUE 'PROSECUTOR';

-- AlterEnum
ALTER TYPE "CaseAssignmentRole" ADD VALUE 'UPLOAD_ONLY';

-- CreateTable
CREATE TABLE "emergency_block" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "policeStationId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "blockedById" TEXT NOT NULL,
    "blockedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "liftedById" TEXT,
    "liftedReason" TEXT,
    "liftedAt" TIMESTAMP(3),

    CONSTRAINT "emergency_block_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "upload_receipt" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "evidenceFileId" TEXT NOT NULL,
    "uploadedById" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "sizeBytes" BIGINT NOT NULL,
    "sha256Hash" TEXT NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "upload_receipt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "expert_opinion" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "evidenceFileId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "opinion" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "expert_opinion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "package_release" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "exportId" TEXT NOT NULL,
    "packageSha256" TEXT NOT NULL,
    "releasedToId" TEXT NOT NULL,
    "releasedById" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "releasedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "withdrawnAt" TIMESTAMP(3),
    "withdrawnById" TEXT,
    "withdrawnReason" TEXT,

    CONSTRAINT "package_release_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "emergency_block_policeStationId_blockedAt_idx" ON "emergency_block"("policeStationId", "blockedAt");

-- CreateIndex
CREATE INDEX "emergency_block_userId_idx" ON "emergency_block"("userId");

-- CreateIndex
CREATE INDEX "upload_receipt_uploadedById_receivedAt_idx" ON "upload_receipt"("uploadedById", "receivedAt");

-- CreateIndex
CREATE INDEX "upload_receipt_evidenceFileId_idx" ON "upload_receipt"("evidenceFileId");

-- CreateIndex
CREATE INDEX "expert_opinion_evidenceFileId_createdAt_idx" ON "expert_opinion"("evidenceFileId", "createdAt");

-- CreateIndex
CREATE INDEX "package_release_releasedToId_expiresAt_idx" ON "package_release"("releasedToId", "expiresAt");

-- CreateIndex
CREATE INDEX "package_release_caseId_releasedAt_idx" ON "package_release"("caseId", "releasedAt");

-- AddForeignKey
ALTER TABLE "upload_receipt" ADD CONSTRAINT "upload_receipt_evidenceFileId_caseId_fkey" FOREIGN KEY ("evidenceFileId", "caseId") REFERENCES "evidence_file"("id", "caseId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "expert_opinion" ADD CONSTRAINT "expert_opinion_evidenceFileId_caseId_fkey" FOREIGN KEY ("evidenceFileId", "caseId") REFERENCES "evidence_file"("id", "caseId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "package_release" ADD CONSTRAINT "package_release_exportId_fkey" FOREIGN KEY ("exportId") REFERENCES "case_export"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Rules the schema language cannot say.
ALTER TABLE "emergency_block" ADD CONSTRAINT "emergency_block_says_why" CHECK (length(btrim("reason")) > 0);
ALTER TABLE "emergency_block" ADD CONSTRAINT "emergency_block_of_somebody_else" CHECK ("blockedById" <> "userId");
ALTER TABLE "emergency_block" ADD CONSTRAINT "emergency_block_lifted_by_somebody_else"
  CHECK ("liftedById" IS NULL OR ("liftedById" <> "userId" AND "liftedById" <> "blockedById"));
ALTER TABLE "emergency_block" ADD CONSTRAINT "emergency_block_lifted_whole"
  CHECK (("liftedAt" IS NULL) = ("liftedById" IS NULL) AND ("liftedAt" IS NULL) = ("liftedReason" IS NULL));
CREATE UNIQUE INDEX "emergency_block_one_at_a_time" ON "emergency_block"("userId") WHERE "liftedAt" IS NULL;

ALTER TABLE "expert_opinion" ADD CONSTRAINT "expert_opinion_says_something" CHECK (length(btrim("opinion")) > 0);

ALTER TABLE "package_release" ADD CONSTRAINT "package_release_says_why" CHECK (length(btrim("reason")) > 0);
ALTER TABLE "package_release" ADD CONSTRAINT "package_release_to_somebody_else" CHECK ("releasedToId" <> "releasedById");
ALTER TABLE "package_release" ADD CONSTRAINT "package_release_ends" CHECK ("expiresAt" > "releasedAt");
ALTER TABLE "package_release" ADD CONSTRAINT "package_release_fingerprint" CHECK ("packageSha256" ~ '^[0-9a-f]{64}$');
ALTER TABLE "package_release" ADD CONSTRAINT "package_release_withdrawn_whole"
  CHECK (("withdrawnAt" IS NULL) = ("withdrawnById" IS NULL) AND ("withdrawnAt" IS NULL) = ("withdrawnReason" IS NULL));

-- Receipts and opinions are only ever added.
CREATE FUNCTION handed_in_records_stay() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'handed_in_records_stay: % keeps what was written; add a new record', TG_TABLE_NAME;
END
$$;
CREATE TRIGGER upload_receipt_stays BEFORE UPDATE OR DELETE ON "upload_receipt" FOR EACH ROW EXECUTE FUNCTION handed_in_records_stay();
CREATE TRIGGER expert_opinion_stays BEFORE UPDATE OR DELETE ON "expert_opinion" FOR EACH ROW EXECUTE FUNCTION handed_in_records_stay();

-- A release and a block say what was done. They end once, and nothing else about them changes.
CREATE FUNCTION package_release_only_ends() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'package_release_only_ends: the row stays';
  END IF;
  IF OLD."withdrawnAt" IS NOT NULL OR (NEW."id", NEW."caseId", NEW."exportId", NEW."packageSha256", NEW."releasedToId", NEW."releasedById", NEW."reason", NEW."releasedAt", NEW."expiresAt")
     IS DISTINCT FROM (OLD."id", OLD."caseId", OLD."exportId", OLD."packageSha256", OLD."releasedToId", OLD."releasedById", OLD."reason", OLD."releasedAt", OLD."expiresAt") THEN
    RAISE EXCEPTION 'package_release_only_ends: what was released is not changed; make a new release';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER package_release_stays BEFORE UPDATE OR DELETE ON "package_release" FOR EACH ROW EXECUTE FUNCTION package_release_only_ends();

CREATE FUNCTION emergency_block_only_ends() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'emergency_block_only_ends: the row stays';
  END IF;
  IF OLD."liftedAt" IS NOT NULL OR (NEW."id", NEW."userId", NEW."policeStationId", NEW."reason", NEW."blockedById", NEW."blockedAt")
     IS DISTINCT FROM (OLD."id", OLD."userId", OLD."policeStationId", OLD."reason", OLD."blockedById", OLD."blockedAt") THEN
    RAISE EXCEPTION 'emergency_block_only_ends: it says who was blocked, by whom and why';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER emergency_block_stays BEFORE UPDATE OR DELETE ON "emergency_block" FOR EACH ROW EXECUTE FUNCTION emergency_block_only_ends();
