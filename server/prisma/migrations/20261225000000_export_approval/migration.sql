-- Approval of sensitive exports, and what a package was redacted with. Additive.
-- AlterTable
ALTER TABLE "case_export" ADD COLUMN "needsApproval" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "reason" TEXT,
ADD COLUMN "approvedById" TEXT,
ADD COLUMN "approvedAt" TIMESTAMP(3),
ADD COLUMN "closedById" TEXT,
ADD COLUMN "closedAt" TIMESTAMP(3),
ADD COLUMN "closeReason" TEXT,
ADD COLUMN "redactionVersion" TEXT,
ADD COLUMN "rulesHash" TEXT;

-- Rules the schema language cannot say. Rows of earlier versions need no approval and pass.
ALTER TABLE "case_export" ADD CONSTRAINT "case_export_somebody_else_approves" CHECK ("approvedById" IS NULL OR "approvedById" <> "exportedById");
ALTER TABLE "case_export" ADD CONSTRAINT "case_export_approved_before_built" CHECK (
  NOT "needsApproval" OR ("approvedById" IS NOT NULL AND "approvedAt" IS NOT NULL)
  OR ("status" IN ('AWAITING_APPROVAL', 'REFUSED', 'WITHDRAWN') AND "storageKey" IS NULL)
);
ALTER TABLE "case_export" ADD CONSTRAINT "case_export_says_why" CHECK (NOT "needsApproval" OR length(btrim(coalesce("reason", ''))) > 0);
