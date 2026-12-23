-- Whether the ledger holds a file's fingerprint, and how the last try went.
ALTER TABLE "evidence_file" ADD COLUMN "ledgerState" TEXT;
ALTER TABLE "evidence_file" ADD COLUMN "ledgerAttempts" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "evidence_file" ADD COLUMN "ledgerLastTriedAt" TIMESTAMP(3);
ALTER TABLE "evidence_file" ADD CONSTRAINT "evidence_file_ledger_state_known"
  CHECK ("ledgerState" IN ('PENDING', 'RECORDED', 'FAILED', 'CONFLICT'));
