-- An alert raised by the system itself is about nobody. Requiring a user made those alerts fail to save.
ALTER TABLE "security_alert" DROP CONSTRAINT "security_alert_userId_fkey";
ALTER TABLE "security_alert" ALTER COLUMN "userId" DROP NOT NULL;
ALTER TABLE "security_alert" ADD CONSTRAINT "security_alert_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;
