-- The ledger's id for a warrant grant, and when the ledger confirmed its revocation.
ALTER TABLE "warrant_access" ADD COLUMN "ledgerGrantId" TEXT, ADD COLUMN "ledgerRevokedAt" TIMESTAMP(3);
