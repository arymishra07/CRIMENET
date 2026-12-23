-- When each authenticator was set up, a demand for a new one, and a new one that waits for its first code.
-- For the rows that are here now the date is not known. "setUpAt" stays empty for them, and the default
-- of "countedFrom" gives them the moment of this update, so nobody is overdue today.
ALTER TABLE "twoFactor"
  ADD COLUMN "setUpAt" TIMESTAMP(3),
  ADD COLUMN "countedFrom" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN "dueEarlierByDays" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "replaceDemandedAt" TIMESTAMP(3),
  ADD COLUMN "pendingId" TEXT,
  ADD COLUMN "pendingSecret" TEXT,
  ADD COLUMN "pendingAt" TIMESTAMP(3);

-- The stations take turns, a week apart, so that not everybody has to change in the same days.
UPDATE "twoFactor" SET "dueEarlierByDays" = turn."days"
FROM (
  SELECT "id", (((dense_rank() OVER (ORDER BY "policeStationId") - 1) % 5) * 7)::INTEGER AS "days"
  FROM "user" WHERE "policeStationId" IS NOT NULL
) AS turn
WHERE turn."id" = "twoFactor"."userId";

-- Set with the first code of a sign-in: this session may only replace its authenticator.
ALTER TABLE "session" ADD COLUMN "mustReplaceAuthenticator" BOOLEAN;
