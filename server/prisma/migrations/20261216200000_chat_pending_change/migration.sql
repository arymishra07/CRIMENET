-- A change proposed in the case chat, waiting for someone allowed to approve it.
ALTER TABLE "chat_thread" ADD COLUMN "pendingChange" JSONB;
