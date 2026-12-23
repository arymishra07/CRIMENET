-- Better Auth 1.7.2 plugin columns (admin, twoFactor, passkey). Generated with prisma migrate diff.
-- passkey had no rows before this change: the server could not start without @better-auth/passkey.
-- AlterTable
ALTER TABLE "user" ADD COLUMN     "twoFactorEnabled" BOOLEAN DEFAULT false;

-- AlterTable
ALTER TABLE "session" ADD COLUMN     "impersonatedBy" TEXT;

-- AlterTable
ALTER TABLE "passkey" DROP COLUMN "webauthnUserID",
ADD COLUMN     "aaguid" TEXT,
ADD COLUMN     "credentialID" TEXT NOT NULL,
ALTER COLUMN "createdAt" DROP NOT NULL;

-- CreateIndex
CREATE INDEX "passkey_userId_idx" ON "passkey"("userId");

-- CreateIndex
CREATE INDEX "passkey_credentialID_idx" ON "passkey"("credentialID");
