-- Emergency access must be reviewed afterwards; these columns hold the verdict.
CREATE TYPE "BreakGlassVerdict" AS ENUM ('LEGITIMATE', 'QUESTIONABLE', 'ESCALATE');

ALTER TABLE "break_glass_grant"
  ADD COLUMN "reviewedAt" TIMESTAMP(3),
  ADD COLUMN "reviewedById" TEXT,
  ADD COLUMN "reviewVerdict" "BreakGlassVerdict",
  ADD COLUMN "reviewReason" TEXT,
  ADD COLUMN "flaggedAt" TIMESTAMP(3);
