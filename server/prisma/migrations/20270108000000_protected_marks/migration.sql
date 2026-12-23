-- An officer, or the program because of a section of the case, marks a person as protected. Adds only; no row that exists is changed.
-- CreateEnum
CREATE TYPE "ProtectionOrigin" AS ENUM ('OFFICER', 'PROGRAM');

-- AlterTable
ALTER TABLE "person_unmask_log" ADD COLUMN     "sessionId" TEXT;

-- CreateTable
CREATE TABLE "person_protection_mark" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "sensitivityFrom" "PersonSensitivity" NOT NULL,
    "sensitivityTo" "PersonSensitivity" NOT NULL,
    "under18From" BOOLEAN NOT NULL,
    "under18To" BOOLEAN NOT NULL,
    "origin" "ProtectionOrigin" NOT NULL,
    "officerId" TEXT,
    "reason" TEXT,
    "sections" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "person_protection_mark_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "person_protection_mark_personId_idx" ON "person_protection_mark"("personId");

-- CreateIndex
CREATE UNIQUE INDEX "person_protection_mark_caseId_personId_number_key" ON "person_protection_mark"("caseId", "personId", "number");

-- CreateIndex
CREATE INDEX "person_unmask_log_sessionId_idx" ON "person_unmask_log"("sessionId");

-- AddForeignKey
ALTER TABLE "person_protection_mark" ADD CONSTRAINT "person_protection_mark_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "case"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "person_protection_mark" ADD CONSTRAINT "person_protection_mark_personId_fkey" FOREIGN KEY ("personId") REFERENCES "person"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "person_protection_mark" ADD CONSTRAINT "person_protection_mark_officerId_fkey" FOREIGN KEY ("officerId") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Rules the schema language cannot say.
ALTER TABLE "person_protection_mark" ADD CONSTRAINT "person_protection_mark_changes_something"
  CHECK ("number" > 0 AND ("sensitivityFrom" <> "sensitivityTo" OR "under18From" <> "under18To"));
ALTER TABLE "person_protection_mark" ADD CONSTRAINT "person_protection_mark_names_who"
  CHECK (("origin" = 'OFFICER') = ("officerId" IS NOT NULL));
-- The program only ever adds protection, and only where the case names a section.
ALTER TABLE "person_protection_mark" ADD CONSTRAINT "person_protection_mark_program_only_adds"
  CHECK ("origin" = 'OFFICER' OR ("sensitivityFrom" = 'NONE' AND "under18From" = "under18To" AND cardinality("sections") > 0));
-- Whoever takes protection away or lowers it says why.
ALTER TABLE "person_protection_mark" ADD CONSTRAINT "person_protection_mark_lowered_with_reason"
  CHECK ((("sensitivityFrom" = 'NONE' OR "sensitivityFrom" = "sensitivityTo") AND ("under18To" OR NOT "under18From")) OR length(btrim(coalesce("reason", ''))) >= 10);

-- Append-only, like the other decisions of officers.
CREATE TRIGGER "person_protection_mark_no_change" BEFORE UPDATE OR DELETE ON "person_protection_mark" FOR EACH ROW EXECUTE FUNCTION provenance_is_append_only();
CREATE TRIGGER "person_protection_mark_no_truncate" BEFORE TRUNCATE ON "person_protection_mark" FOR EACH STATEMENT EXECUTE FUNCTION provenance_is_append_only();
