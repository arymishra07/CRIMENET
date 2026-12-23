-- An FIR is what a case has to prove, so it is never taken as proof. Adds only; no row that exists is checked or changed.
-- CreateEnum
CREATE TYPE "FirStanding" AS ENUM ('FORM', 'NOT_FORM', 'NO_TEXT', 'SAID_THIS_CASE', 'SAID_OTHER_MATTER', 'SAID_NOT_FIR');

-- CreateEnum
CREATE TYPE "FirAnswerKind" AS ENUM ('THIS_CASE', 'OTHER_MATTER', 'NOT_FIR');

-- AlterTable
ALTER TABLE "evidence_file" ADD COLUMN     "firStanding" "FirStanding";

-- CreateTable
CREATE TABLE "fir_answer" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "evidenceFileId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "answer" "FirAnswerKind" NOT NULL,
    "reason" TEXT,
    "typeBefore" "EvidenceSourceType",
    "typeAfter" "EvidenceSourceType",
    "answeredById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fir_answer_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "fir_answer_evidenceFileId_number_key" ON "fir_answer"("evidenceFileId", "number");

-- AddForeignKey
ALTER TABLE "fir_answer" ADD CONSTRAINT "fir_answer_evidenceFileId_caseId_fkey" FOREIGN KEY ("evidenceFileId", "caseId") REFERENCES "evidence_file"("id", "caseId") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- Rules the schema language cannot say.
ALTER TABLE "fir_answer" ADD CONSTRAINT "fir_answer_explained"
  CHECK ("number" > 0 AND ("answer" <> 'NOT_FIR' OR length(btrim(coalesce("reason", ''))) > 0));
CREATE TRIGGER fir_answer_stays BEFORE UPDATE OR DELETE ON "fir_answer" FOR EACH ROW EXECUTE FUNCTION before_upload_records_stay();

-- The same rule as kindOf in evidence/what-file-is.ts, kept here on purpose: it has to hold when that code is wrong.
CREATE FUNCTION refuse_fir_as_proof(files TEXT[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  fir TEXT;
BEGIN
  SELECT "id" INTO fir FROM "evidence_file" WHERE "id" = ANY (files) AND ("sourceType" = 'FIR' OR "firStanding" = 'FORM') LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'fir_is_no_proof: % is an FIR or looks like one', fir;
  END IF;
END
$$;

CREATE FUNCTION files_under_claim(claim TEXT) RETURNS TEXT[] LANGUAGE sql STABLE AS $$
  SELECT array_agg(o."evidenceVersionId") FROM "claim_observation" c JOIN "observation" o ON o."id" = c."observationId" WHERE c."claimId" = claim
$$;

-- A claim states what a file says as a source. What an FIR says is kept as an observation only.
CREATE FUNCTION no_claim_on_fir() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM refuse_fir_as_proof(ARRAY(SELECT "evidenceVersionId" FROM "observation" WHERE "id" = NEW."observationId"));
  RETURN NEW;
END
$$;
CREATE TRIGGER claim_observation_no_fir BEFORE INSERT ON "claim_observation" FOR EACH ROW EXECUTE FUNCTION no_claim_on_fir();

-- An FIR may be what is checked (SUBJECT) or belong to the picture (CONTEXT). It speaks for or against nothing.
CREATE FUNCTION no_finding_on_fir() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."role" IN ('SUPPORTS', 'CONTRADICTS') THEN
    PERFORM refuse_fir_as_proof(files_under_claim(NEW."claimId") || ARRAY(SELECT "evidenceVersionId" FROM "observation" WHERE "id" = NEW."observationId"));
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER finding_source_no_fir BEFORE INSERT ON "finding_source" FOR EACH ROW EXECUTE FUNCTION no_finding_on_fir();

CREATE FUNCTION no_fir_speaks_in_link() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."kind" IN ('SUPPORTS', 'CONTRADICTS') THEN
    PERFORM refuse_fir_as_proof(ARRAY[NEW."fromVersionId"]);
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER source_relationship_no_fir BEFORE INSERT ON "source_relationship" FOR EACH ROW EXECUTE FUNCTION no_fir_speaks_in_link();

-- A file may turn out to be an FIR after something was built on it. That can still be dismissed, but not accepted.
CREATE FUNCTION nothing_on_fir_is_accepted() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."decision" = 'ACCEPTED' THEN
    PERFORM refuse_fir_as_proof(
      files_under_claim(NEW."claimId")
      || ARRAY(SELECT unnest(files_under_claim("claimId")) FROM "finding_source" WHERE "findingId" = NEW."findingId" AND "role" IN ('SUPPORTS', 'CONTRADICTS'))
      || ARRAY(SELECT o."evidenceVersionId" FROM "finding_source" s JOIN "observation" o ON o."id" = s."observationId"
               WHERE s."findingId" = NEW."findingId" AND s."role" IN ('SUPPORTS', 'CONTRADICTS'))
      || ARRAY(SELECT "fromVersionId" FROM "source_relationship" WHERE "id" = NEW."relationshipId" AND "kind" IN ('SUPPORTS', 'CONTRADICTS'))
    );
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER review_event_no_fir BEFORE INSERT ON "review_event" FOR EACH ROW EXECUTE FUNCTION nothing_on_fir_is_accepted();

CREATE FUNCTION no_fir_in_confirmed_frame() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."decision" = 'CONFIRMED' THEN
    PERFORM refuse_fir_as_proof(ARRAY(SELECT unnest(ARRAY["pictureId", "videoId"]) FROM "media_frame_link" WHERE "id" = NEW."linkId"));
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER media_link_review_no_fir BEFORE INSERT ON "media_link_review" FOR EACH ROW EXECUTE FUNCTION no_fir_in_confirmed_frame();

-- A file stops being an FIR, or looking like one, only by the answer of an officer, and never while it is the FIR of its case.
CREATE FUNCTION fir_stays_an_fir() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."sourceType" = 'FIR' OR (OLD."sourceType" IS DISTINCT FROM 'FIR' AND (OLD."firStanding" IS DISTINCT FROM 'FORM' OR NEW."firStanding" = 'FORM')) THEN
    RETURN NEW;
  END IF;
  IF (SELECT "answer" FROM "fir_answer" WHERE "evidenceFileId" = OLD."id" ORDER BY "number" DESC LIMIT 1) IS DISTINCT FROM 'NOT_FIR' THEN
    RAISE EXCEPTION 'fir_stays_an_fir: no officer has said that % is not an FIR', OLD."id";
  END IF;
  IF (SELECT "evidenceFileId" FROM "case_fir_choice" WHERE "caseId" = OLD."caseId" ORDER BY "number" DESC LIMIT 1) = OLD."id" THEN
    RAISE EXCEPTION 'fir_stays_an_fir: % is the FIR of its case', OLD."id";
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER evidence_file_fir_stays BEFORE UPDATE OF "sourceType", "firStanding" ON "evidence_file" FOR EACH ROW EXECUTE FUNCTION fir_stays_an_fir();

-- Waits for an answer that is being written about the same file, and then looks again.
CREATE FUNCTION chosen_fir_is_an_fir() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM "evidence_file"
    WHERE "id" = NEW."evidenceFileId" AND "sourceType" = 'FIR' AND "firStanding" IS DISTINCT FROM 'SAID_OTHER_MATTER' FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'chosen_fir_is_an_fir: % is not an FIR of this case', NEW."evidenceFileId";
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER case_fir_choice_is_fir BEFORE INSERT ON "case_fir_choice" FOR EACH ROW EXECUTE FUNCTION chosen_fir_is_an_fir();
