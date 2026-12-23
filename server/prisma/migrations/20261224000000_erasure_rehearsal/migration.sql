-- The rehearsal of an erasure: more states and columns for a request, and one row for each place of a rehearsal.
-- Additive. Nothing here removes case data or makes that possible.
ALTER TYPE "ErasureStatus" ADD VALUE 'ON_HOLD';
ALTER TYPE "ErasureStatus" ADD VALUE 'INVENTORIED';
ALTER TYPE "ErasureStatus" ADD VALUE 'REHEARSING';
ALTER TYPE "ErasureStatus" ADD VALUE 'WAITING';
ALTER TYPE "ErasureStatus" ADD VALUE 'RECONCILED';
ALTER TYPE "ErasureStatus" ADD VALUE 'REHEARSED';
ALTER TYPE "ErasureStatus" ADD VALUE 'WITHDRAWN';

-- CreateEnum
CREATE TYPE "ErasureStepState" AS ENUM ('PLANNED', 'CALLING', 'VERIFIED', 'NOT_VERIFIED', 'FAILED', 'STAYS', 'BY_HAND', 'CHECKED_BY_HAND');

-- AlterTable
ALTER TABLE "erasure_request" ADD COLUMN "supervisorAt" TIMESTAMP(3),
ADD COLUMN "adminAt" TIMESTAMP(3),
ADD COLUMN "policyVersion" TEXT,
ADD COLUMN "closedById" TEXT,
ADD COLUMN "closedAt" TIMESTAMP(3),
ADD COLUMN "closeReason" TEXT,
ADD COLUMN "inventory" JSONB,
ADD COLUMN "inventoryHash" TEXT,
ADD COLUMN "inventoryAt" TIMESTAMP(3),
ADD COLUMN "run" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "fence" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "leaseUntil" TIMESTAMP(3),
ADD COLUMN "finishedById" TEXT,
ADD COLUMN "finishedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "erasure_step" (
    "requestId" TEXT NOT NULL,
    "run" INTEGER NOT NULL,
    "place" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "state" "ErasureStepState" NOT NULL,
    "expected" INTEGER,
    "reported" INTEGER,
    "found" INTEGER,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "problem" TEXT,
    "calledAt" TIMESTAMP(3),
    "checkedAt" TIMESTAMP(3),

    CONSTRAINT "erasure_step_pkey" PRIMARY KEY ("requestId","run","place")
);

-- CreateIndex
CREATE INDEX "erasure_request_caseId_idx" ON "erasure_request"("caseId");

-- AddForeignKey
ALTER TABLE "erasure_step" ADD CONSTRAINT "erasure_step_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "erasure_request"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Rules the schema language cannot say. The new states are compared as text, because a value added above cannot be
-- used in the same transaction.
-- NOT VALID: a row of the first version that says so stays readable; nothing written from now on can claim it.
ALTER TABLE "erasure_request" ADD CONSTRAINT "erasure_request_never_completed" CHECK ("status"::text <> 'COMPLETED') NOT VALID;
-- Without two people who are not the one who asked, a request gets no further than its approvals.
ALTER TABLE "erasure_request" ADD CONSTRAINT "erasure_request_two_other_people" CHECK (
  "status"::text NOT IN ('INVENTORIED', 'REHEARSING', 'WAITING', 'RECONCILED', 'REHEARSED')
  OR ("supervisorId" IS NOT NULL AND "adminId" IS NOT NULL AND "supervisorId" <> "adminId"
      AND "supervisorId" <> "requesterId" AND "adminId" <> "requesterId")
);
