-- What the text of a PDF page and its picture say about the same values. New and nullable: a page read before this has none.
ALTER TABLE "evidence_page" ADD COLUMN "textCheck" JSONB;
