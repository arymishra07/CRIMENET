-- Pages of a PDF that have been read while the others are still to come. New table; nothing else changes.
-- CreateTable
CREATE TABLE "evidence_page_reading" (
    "evidenceFileId" TEXT NOT NULL,
    "page" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "reader" TEXT NOT NULL,
    "totalPages" INTEGER NOT NULL,
    "reading" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "evidence_page_reading_pkey" PRIMARY KEY ("evidenceFileId","page")
);

-- AddForeignKey
ALTER TABLE "evidence_page_reading" ADD CONSTRAINT "evidence_page_reading_evidenceFileId_fkey" FOREIGN KEY ("evidenceFileId") REFERENCES "evidence_file"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
