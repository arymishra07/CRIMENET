-- "Is this an FIR?" is asked at upload. Adds only; no row that exists is changed.
-- AlterTable
ALTER TABLE "fir_answer" ADD COLUMN     "atUpload" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "formSeen" BOOLEAN;

-- Rules the schema language cannot say.
-- No reason is asked for at upload: nothing has looked at the paper yet, so there is nothing to argue with.
ALTER TABLE "fir_answer" DROP CONSTRAINT "fir_answer_explained";
ALTER TABLE "fir_answer" ADD CONSTRAINT "fir_answer_explained"
  CHECK ("number" > 0 AND ("answer" <> 'NOT_FIR' OR "atUpload" OR length(btrim(coalesce("reason", ''))) > 0));

-- As before, but a "No" at upload is not enough: only an answer with a reason takes the mark of an FIR away.
CREATE OR REPLACE FUNCTION fir_stays_an_fir() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  newest RECORD;
BEGIN
  IF NEW."sourceType" = 'FIR' OR (OLD."sourceType" IS DISTINCT FROM 'FIR' AND (OLD."firStanding" IS DISTINCT FROM 'FORM' OR NEW."firStanding" = 'FORM')) THEN
    RETURN NEW;
  END IF;
  SELECT "answer", "atUpload" INTO newest FROM "fir_answer" WHERE "evidenceFileId" = OLD."id" ORDER BY "number" DESC LIMIT 1;
  IF newest."answer" IS DISTINCT FROM 'NOT_FIR' OR newest."atUpload" THEN
    RAISE EXCEPTION 'fir_stays_an_fir: no officer has said with a reason that % is not an FIR', OLD."id";
  END IF;
  IF (SELECT "evidenceFileId" FROM "case_fir_choice" WHERE "caseId" = OLD."caseId" ORDER BY "number" DESC LIMIT 1) = OLD."id" THEN
    RAISE EXCEPTION 'fir_stays_an_fir: % is the FIR of its case', OLD."id";
  END IF;
  RETURN NEW;
END
$$;
