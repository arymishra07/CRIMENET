-- Where a row of a statement or a call list stands when its table lies in a PDF or in one of several sheets, and which
-- PDF and text files hold a table whose rows can be imported. New columns only; nothing that is there is changed.
ALTER TABLE "call_record" ADD COLUMN "sourcePage" INTEGER, ADD COLUMN "sourceSheet" TEXT;
ALTER TABLE "transaction" ADD COLUMN "sourcePage" INTEGER, ADD COLUMN "sourceSheet" TEXT;
ALTER TABLE "evidence_file" ADD COLUMN "foundTable" "EvidenceSourceType";
