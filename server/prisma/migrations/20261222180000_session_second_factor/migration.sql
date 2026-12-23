-- When the owner of this session last gave a second-factor code. Empty: not yet.
ALTER TABLE "session" ADD COLUMN "twoFactorVerifiedAt" TIMESTAMP(3);
