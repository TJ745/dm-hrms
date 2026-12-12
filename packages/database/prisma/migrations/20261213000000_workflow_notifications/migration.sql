-- Phase 14: advanced approvals and notifications (MODULES O and P; D69–D72).
-- Delegation, reminders and escalation, email and push delivery with preferences.
-- CreateEnum
CREATE TYPE "notification_channel" AS ENUM ('email', 'push');

-- CreateEnum
CREATE TYPE "notification_delivery_status" AS ENUM ('queued', 'sent', 'failed', 'skipped');

-- AlterTable
ALTER TABLE "workflow_task" ADD COLUMN     "escalates_at" TIMESTAMPTZ,
ADD COLUMN     "reminded_at" TIMESTAMPTZ;

-- CreateTable
CREATE TABLE "notification_preference" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "category" TEXT NOT NULL,
    "channel" "notification_channel" NOT NULL,
    "enabled" BOOLEAN NOT NULL,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "notification_preference_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_delivery" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "notification_id" UUID NOT NULL,
    "channel" "notification_channel" NOT NULL,
    "destination_hash" TEXT NOT NULL,
    "status" "notification_delivery_status" NOT NULL DEFAULT 'queued',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "provider_ref" TEXT,
    "last_error" TEXT,
    "sent_at" TIMESTAMPTZ,
    "receipt_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "notification_delivery_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "push_device" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "expo_push_token" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "app_version" TEXT,
    "last_seen_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "disabled_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "push_device_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "delegation" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "from_membership_id" UUID NOT NULL,
    "to_membership_id" UUID NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE NOT NULL,
    "subject_types" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "reason" TEXT,
    "created_by" UUID NOT NULL,
    "applied_at" TIMESTAMPTZ,
    "revoked_at" TIMESTAMPTZ,
    "revoked_by" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "delegation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "notification_preference_tenant_id_id_key" ON "notification_preference"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "notification_preference_tenant_id_membership_id_category_ch_key" ON "notification_preference"("tenant_id", "membership_id", "category", "channel");

-- CreateIndex
CREATE INDEX "notification_delivery_channel_status_sent_at_idx" ON "notification_delivery"("channel", "status", "sent_at");

-- CreateIndex
CREATE UNIQUE INDEX "notification_delivery_tenant_id_id_key" ON "notification_delivery"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "notification_delivery_tenant_id_notification_id_channel_des_key" ON "notification_delivery"("tenant_id", "notification_id", "channel", "destination_hash");

-- CreateIndex
CREATE UNIQUE INDEX "push_device_expo_push_token_key" ON "push_device"("expo_push_token");

-- CreateIndex
CREATE INDEX "push_device_user_id_idx" ON "push_device"("user_id");

-- CreateIndex
CREATE INDEX "delegation_tenant_id_from_membership_id_end_date_idx" ON "delegation"("tenant_id", "from_membership_id", "end_date");

-- CreateIndex
CREATE INDEX "delegation_tenant_id_to_membership_id_end_date_idx" ON "delegation"("tenant_id", "to_membership_id", "end_date");

-- CreateIndex
CREATE UNIQUE INDEX "delegation_tenant_id_id_key" ON "delegation"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "workflow_task_open_due_idx" ON "workflow_task"("due_at") WHERE (status = 'open' AND due_at IS NOT NULL);

-- AddForeignKey
ALTER TABLE "notification_preference" ADD CONSTRAINT "notification_preference_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_preference" ADD CONSTRAINT "notification_preference_tenant_id_membership_id_fkey" FOREIGN KEY ("tenant_id", "membership_id") REFERENCES "tenant_membership"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_delivery" ADD CONSTRAINT "notification_delivery_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_delivery" ADD CONSTRAINT "notification_delivery_tenant_id_notification_id_fkey" FOREIGN KEY ("tenant_id", "notification_id") REFERENCES "notification"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "push_device" ADD CONSTRAINT "push_device_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delegation" ADD CONSTRAINT "delegation_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delegation" ADD CONSTRAINT "delegation_tenant_id_from_membership_id_fkey" FOREIGN KEY ("tenant_id", "from_membership_id") REFERENCES "tenant_membership"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delegation" ADD CONSTRAINT "delegation_tenant_id_to_membership_id_fkey" FOREIGN KEY ("tenant_id", "to_membership_id") REFERENCES "tenant_membership"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Checks ---------------------------------------------------------------------------------

ALTER TABLE "delegation"
  ADD CONSTRAINT "delegation_not_self_check" CHECK ("from_membership_id" <> "to_membership_id"),
  ADD CONSTRAINT "delegation_dates_check" CHECK ("end_date" >= "start_date"),
  ADD CONSTRAINT "delegation_reason_check" CHECK ("reason" IS NULL OR char_length("reason") BETWEEN 1 AND 500),
  ADD CONSTRAINT "delegation_revoked_check" CHECK (("revoked_at" IS NULL) = ("revoked_by" IS NULL)),
  ADD CONSTRAINT "delegation_version_check" CHECK ("version" >= 1);
ALTER TABLE "notification_preference"
  ADD CONSTRAINT "notification_preference_category_check" CHECK ("category" ~ '^[a-z_]{2,40}$');
ALTER TABLE "notification_delivery"
  ADD CONSTRAINT "notification_delivery_attempts_check" CHECK ("attempts" >= 0),
  ADD CONSTRAINT "notification_delivery_sent_check" CHECK (("status" = 'sent') = ("sent_at" IS NOT NULL));
ALTER TABLE "push_device"
  ADD CONSTRAINT "push_device_platform_check" CHECK ("platform" IN ('ios', 'android')),
  ADD CONSTRAINT "push_device_token_check" CHECK (char_length("expo_push_token") BETWEEN 10 AND 200);

-- Row-level security ---------------------------------------------------------------------

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['delegation', 'notification_preference', 'notification_delivery'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
  END LOOP;
END $$;

-- Class U: a user's own devices.
ALTER TABLE "push_device" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "push_device" FORCE ROW LEVEL SECURITY;
CREATE POLICY "own_rows" ON "push_device"
  USING ("user_id" = app_user()) WITH CHECK ("user_id" = app_user());

-- Grants: dmhr_app ----------------------------------------------------------------------
-- Delegations are revoked, not deleted. Deliveries are the worker's; the app only reads them.

GRANT SELECT, INSERT, UPDATE ON "delegation", "notification_preference" TO dmhr_app;
GRANT SELECT ON "notification_delivery" TO dmhr_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "push_device" TO dmhr_app;

-- Grants: dmhr_platform ------------------------------------------------------------------
-- The worker reminds and escalates open tasks (D70) and moves an approver's open tasks to the
-- delegate when a delegation starts (D69): it closes a task and opens another, and records
-- the system action. It delivers notifications by email and push (D71, D72).

GRANT SELECT ON "workflow_instance", "workflow_definition", "delegation", "notification_preference" TO dmhr_platform;
-- Escalation locks the instance row (SELECT ... FOR UPDATE), which needs UPDATE on a column.
GRANT UPDATE ("updated_at") ON "workflow_instance" TO dmhr_platform;
GRANT SELECT, INSERT ON "workflow_task", "workflow_action" TO dmhr_platform;
GRANT UPDATE ("status", "completed_at", "version", "reminded_at", "escalates_at") ON "workflow_task" TO dmhr_platform;
GRANT UPDATE ("applied_at", "updated_at") ON "delegation" TO dmhr_platform;
GRANT SELECT, INSERT, UPDATE ON "notification_delivery" TO dmhr_platform;
GRANT SELECT ON "push_device" TO dmhr_platform;
GRANT UPDATE ("disabled_at") ON "push_device" TO dmhr_platform;
