-- A file type that cannot carry the mark is delivered as the original and its receipt claims none.
ALTER TABLE "download_receipt" ALTER COLUMN "watermarkId" DROP NOT NULL;
