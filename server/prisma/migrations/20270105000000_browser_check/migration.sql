-- Used browser checks and counts of tries to sign in. New tables only; nothing existing is touched.
CREATE TABLE "used_browser_check" (
    "id" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "used_browser_check_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "sign_in_count" (
    "key" TEXT NOT NULL,
    "count" INTEGER NOT NULL,
    "endsAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sign_in_count_pkey" PRIMARY KEY ("key")
);

CREATE INDEX "used_browser_check_expiresAt_idx" ON "used_browser_check"("expiresAt");

CREATE INDEX "sign_in_count_endsAt_idx" ON "sign_in_count"("endsAt");
