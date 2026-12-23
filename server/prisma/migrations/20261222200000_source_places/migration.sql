-- Where in an original file something stands: pages of a PDF and lines of a table. All new and nullable.
ALTER TABLE "evidence_file" ADD COLUMN "pageCount" INTEGER;
ALTER TABLE "call_record" ADD COLUMN "sourceRow" INTEGER;
ALTER TABLE "transaction" ADD COLUMN "sourceRow" INTEGER;

CREATE TABLE "evidence_page" (
    "evidenceFileId" TEXT NOT NULL,
    "page" INTEGER NOT NULL,
    "width" DOUBLE PRECISION NOT NULL,
    "height" DOUBLE PRECISION NOT NULL,
    "rotation" INTEGER NOT NULL,
    "words" JSONB NOT NULL,

    CONSTRAINT "evidence_page_pkey" PRIMARY KEY ("evidenceFileId","page")
);

ALTER TABLE "evidence_page" ADD CONSTRAINT "evidence_page_evidenceFileId_fkey" FOREIGN KEY ("evidenceFileId") REFERENCES "evidence_file"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
