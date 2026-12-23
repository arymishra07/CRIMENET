-- Each place a file named a person, as written there. Additive: earlier readers ignore this table.
CREATE TABLE "person_name_reading" (
    "id" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
    "evidenceFileId" TEXT NOT NULL,
    "wording" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "role" "PersonRoleInCase" NOT NULL,
    "page" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "person_name_reading_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "person_name_reading_personId_idx" ON "person_name_reading"("personId");
CREATE INDEX "person_name_reading_evidenceFileId_idx" ON "person_name_reading"("evidenceFileId");

ALTER TABLE "person_name_reading" ADD CONSTRAINT "person_name_reading_personId_fkey"
    FOREIGN KEY ("personId") REFERENCES "person"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "person_name_reading" ADD CONSTRAINT "person_name_reading_evidenceFileId_fkey"
    FOREIGN KEY ("evidenceFileId") REFERENCES "evidence_file"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
