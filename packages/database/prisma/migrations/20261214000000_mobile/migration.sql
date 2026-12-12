-- Phase 15: mobile apps (D72, D74). A push token is unique per user, not across users: a phone
-- signed in by someone else later gets its own row, and the worker sends to a token only for
-- the user who registered it most recently.
-- DropIndex
DROP INDEX "push_device_expo_push_token_key";

-- DropIndex
DROP INDEX "push_device_user_id_idx";

-- CreateIndex
CREATE INDEX "push_device_expo_push_token_idx" ON "push_device"("expo_push_token");

-- CreateIndex
CREATE UNIQUE INDEX "push_device_user_id_expo_push_token_key" ON "push_device"("user_id", "expo_push_token");

