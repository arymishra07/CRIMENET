-- Each approval belongs to one file, so two different approvers can be counted per file.
ALTER TABLE "approval_step" ADD COLUMN "itemId" TEXT;
CREATE INDEX "approval_step_itemId_idx" ON "approval_step"("itemId");
ALTER TABLE "approval_step" ADD CONSTRAINT "approval_step_itemId_fkey"
  FOREIGN KEY ("itemId") REFERENCES "access_request_item"("id") ON DELETE CASCADE ON UPDATE CASCADE;
