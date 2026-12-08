-- CreateEnum
CREATE TYPE "subscription_status" AS ENUM ('trialing', 'active', 'past_due', 'suspended', 'cancelled');

-- CreateEnum
CREATE TYPE "suspension_cause" AS ENUM ('trial_expired', 'payment_failed', 'platform');

-- CreateEnum
CREATE TYPE "billing_interval" AS ENUM ('monthly', 'annual');

-- CreateEnum
CREATE TYPE "checkout_purpose" AS ENUM ('subscribe', 'update_method', 'pay_invoice');

-- CreateEnum
CREATE TYPE "checkout_status" AS ENUM ('open', 'completed', 'failed', 'expired');

-- CreateEnum
CREATE TYPE "invoice_kind" AS ENUM ('invoice', 'credit_note');

-- CreateEnum
CREATE TYPE "invoice_status" AS ENUM ('draft', 'issued', 'paid', 'void');

-- CreateEnum
CREATE TYPE "invoice_reason" AS ENUM ('subscription_start', 'renewal', 'plan_change');

-- CreateEnum
CREATE TYPE "zatca_status" AS ENUM ('pending', 'cleared', 'rejected');

-- CreateEnum
CREATE TYPE "payment_kind" AS ENUM ('charge', 'refund');

-- CreateEnum
CREATE TYPE "payment_status" AS ENUM ('pending', 'succeeded', 'failed');

-- CreateEnum
CREATE TYPE "support_grant_status" AS ENUM ('requested', 'approved', 'rejected', 'revoked');

-- CreateEnum
CREATE TYPE "plan_status" AS ENUM ('active', 'archived');

-- CreateEnum
CREATE TYPE "platform_role" AS ENUM ('super_admin', 'support', 'billing');

-- CreateEnum
CREATE TYPE "zatca_environment" AS ENUM ('developer_portal', 'simulation', 'core');

-- CreateEnum
CREATE TYPE "zatca_egs_status" AS ENUM ('compliance', 'active', 'retired');

-- AlterTable
ALTER TABLE "invitation" ALTER COLUMN "invited_by_membership_id" DROP NOT NULL;

-- CreateTable
CREATE TABLE "subscription" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "plan_version_id" UUID NOT NULL,
    "status" "subscription_status" NOT NULL DEFAULT 'trialing',
    "suspension_cause" "suspension_cause",
    "interval" "billing_interval",
    "anchor_at" TIMESTAMPTZ,
    "current_period_start" TIMESTAMPTZ,
    "current_period_end" TIMESTAMPTZ,
    "cancel_at_period_end" BOOLEAN NOT NULL DEFAULT false,
    "cancelled_at" TIMESTAMPTZ,
    "provider" TEXT,
    "provider_customer_ref" TEXT,
    "payment_method_id" UUID,
    "past_due_since" TIMESTAMPTZ,
    "dunning_retries" INTEGER NOT NULL DEFAULT 0,
    "trial_reminders_sent" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "subscription_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_method" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "provider_ref" TEXT NOT NULL,
    "brand" TEXT NOT NULL,
    "last4" TEXT NOT NULL,
    "exp_month" INTEGER NOT NULL,
    "exp_year" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "removed_at" TIMESTAMPTZ,

    CONSTRAINT "payment_method_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "checkout_session" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "provider_ref" TEXT NOT NULL,
    "purpose" "checkout_purpose" NOT NULL,
    "plan_version_id" UUID,
    "interval" "billing_interval",
    "invoice_id" UUID,
    "status" "checkout_status" NOT NULL DEFAULT 'open',
    "payment_method_id" UUID,
    "created_by_membership_id" UUID NOT NULL,
    "expires_at" TIMESTAMPTZ NOT NULL,
    "completed_at" TIMESTAMPTZ,
    "failure_reason" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "checkout_session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoice" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "kind" "invoice_kind" NOT NULL DEFAULT 'invoice',
    "number" TEXT NOT NULL,
    "status" "invoice_status" NOT NULL DEFAULT 'draft',
    "reason" "invoice_reason" NOT NULL,
    "original_invoice_id" UUID,
    "note_reason" TEXT,
    "plan_version_id" UUID,
    "interval" "billing_interval",
    "period_start" TIMESTAMPTZ NOT NULL,
    "period_end" TIMESTAMPTZ NOT NULL,
    "subtotal" DECIMAL(19,4) NOT NULL,
    "vat_rate" DECIMAL(5,2) NOT NULL,
    "vat_amount" DECIMAL(19,4) NOT NULL,
    "total" DECIMAL(19,4) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'SAR',
    "issued_at" TIMESTAMPTZ,
    "due_at" TIMESTAMPTZ,
    "paid_at" TIMESTAMPTZ,
    "seller" JSONB NOT NULL,
    "buyer" JSONB NOT NULL,
    "zatca_status" "zatca_status" NOT NULL DEFAULT 'pending',
    "zatca_uuid" UUID NOT NULL,
    "zatca_icv" BIGINT,
    "zatca_hash" TEXT,
    "zatca_previous_hash" TEXT,
    "zatca_xml" TEXT,
    "zatca_qr" TEXT,
    "zatca_messages" JSONB,
    "zatca_attempts" INTEGER NOT NULL DEFAULT 0,
    "zatca_cleared_at" TIMESTAMPTZ,
    "pdf_key" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "invoice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoice_line" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "description_ar" TEXT NOT NULL,
    "description_en" TEXT NOT NULL,
    "quantity" DECIMAL(19,4) NOT NULL,
    "unit_price" DECIMAL(19,4) NOT NULL,
    "amount" DECIMAL(19,4) NOT NULL,
    "vat_amount" DECIMAL(19,4) NOT NULL,

    CONSTRAINT "invoice_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "kind" "payment_kind" NOT NULL DEFAULT 'charge',
    "provider" TEXT NOT NULL,
    "provider_ref" TEXT,
    "amount" DECIMAL(19,4) NOT NULL,
    "status" "payment_status" NOT NULL DEFAULT 'pending',
    "failure_reason" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "settled_at" TIMESTAMPTZ,

    CONSTRAINT "payment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "usage_snapshot" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "active_employees" INTEGER NOT NULL,
    "companies" INTEGER NOT NULL,
    "branches" INTEGER NOT NULL,
    "admin_users" INTEGER NOT NULL,
    "storage_bytes" BIGINT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "usage_snapshot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant_feature_override" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "feature_code" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL,
    "reason" TEXT NOT NULL,
    "set_by" UUID,
    "set_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tenant_feature_override_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant_limit_override" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "limit_code" TEXT NOT NULL,
    "value" INTEGER,
    "reason" TEXT NOT NULL,
    "set_by" UUID,
    "set_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tenant_limit_override_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant_billing_profile" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "legal_name" TEXT NOT NULL,
    "vat_number" TEXT,
    "cr_number" TEXT,
    "street" TEXT NOT NULL,
    "building" TEXT NOT NULL,
    "district" TEXT NOT NULL,
    "city" TEXT NOT NULL,
    "postal_code" TEXT NOT NULL,
    "country" TEXT NOT NULL DEFAULT 'SA',
    "billing_email" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "updated_by" UUID,

    CONSTRAINT "tenant_billing_profile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "support_access_grant" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "platform_user_id" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "duration_minutes" INTEGER NOT NULL,
    "status" "support_grant_status" NOT NULL DEFAULT 'requested',
    "requested_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decided_by_membership_id" UUID,
    "decided_at" TIMESTAMPTZ,
    "include_sensitive" BOOLEAN NOT NULL DEFAULT false,
    "starts_at" TIMESTAMPTZ,
    "ends_at" TIMESTAMPTZ,
    "revoked_at" TIMESTAMPTZ,
    "membership_id" UUID,

    CONSTRAINT "support_access_grant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "feature" (
    "code" TEXT NOT NULL,
    "sort" INTEGER NOT NULL,

    CONSTRAINT "feature_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "plan" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name_ar" TEXT NOT NULL,
    "name_en" TEXT NOT NULL,
    "status" "plan_status" NOT NULL DEFAULT 'active',
    "sort" INTEGER NOT NULL DEFAULT 0,
    "is_trial_plan" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "plan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "plan_version" (
    "id" UUID NOT NULL,
    "plan_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "monthly_price" DECIMAL(19,4) NOT NULL,
    "annual_price" DECIMAL(19,4) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'SAR',
    "published_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,

    CONSTRAINT "plan_version_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "plan_feature" (
    "plan_version_id" UUID NOT NULL,
    "feature_code" TEXT NOT NULL,

    CONSTRAINT "plan_feature_pkey" PRIMARY KEY ("plan_version_id","feature_code")
);

-- CreateTable
CREATE TABLE "plan_limit" (
    "plan_version_id" UUID NOT NULL,
    "limit_code" TEXT NOT NULL,
    "value" INTEGER NOT NULL,

    CONSTRAINT "plan_limit_pkey" PRIMARY KEY ("plan_version_id","limit_code")
);

-- CreateTable
CREATE TABLE "platform_admin" (
    "user_id" UUID NOT NULL,
    "role" "platform_role" NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "platform_admin_pkey" PRIMARY KEY ("user_id")
);

-- CreateTable
CREATE TABLE "platform_setting" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "updated_by" UUID,

    CONSTRAINT "platform_setting_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "platform_audit_log" (
    "id" UUID NOT NULL,
    "occurred_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actor_user_id" UUID,
    "action" TEXT NOT NULL,
    "target_tenant_id" UUID,
    "details" JSONB NOT NULL DEFAULT '{}',
    "ip" TEXT,
    "request_id" TEXT,

    CONSTRAINT "platform_audit_log_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_webhook_event" (
    "id" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "event_id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "received_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processed_at" TIMESTAMPTZ,
    "error" TEXT,

    CONSTRAINT "payment_webhook_event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "zatca_egs" (
    "id" UUID NOT NULL,
    "environment" "zatca_environment" NOT NULL,
    "status" "zatca_egs_status" NOT NULL DEFAULT 'compliance',
    "common_name" TEXT NOT NULL,
    "egs_serial" TEXT NOT NULL,
    "private_key_enc" TEXT NOT NULL,
    "compliance_csid_enc" TEXT NOT NULL,
    "production_csid_enc" TEXT,
    "icv" BIGINT NOT NULL DEFAULT 0,
    "last_hash" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "activated_at" TIMESTAMPTZ,
    "created_by" UUID,

    CONSTRAINT "zatca_egs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "document_counter" (
    "key" TEXT NOT NULL,
    "value" BIGINT NOT NULL DEFAULT 0,

    CONSTRAINT "document_counter_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE INDEX "subscription_status_idx" ON "subscription"("status");

-- CreateIndex
CREATE UNIQUE INDEX "subscription_tenant_id_id_key" ON "subscription"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "subscription_tenant_id_key" ON "subscription"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_method_tenant_id_id_key" ON "payment_method"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_method_provider_provider_ref_key" ON "payment_method"("provider", "provider_ref");

-- CreateIndex
CREATE UNIQUE INDEX "checkout_session_tenant_id_id_key" ON "checkout_session"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "checkout_session_provider_provider_ref_key" ON "checkout_session"("provider", "provider_ref");

-- CreateIndex
CREATE UNIQUE INDEX "invoice_number_key" ON "invoice"("number");

-- CreateIndex
CREATE INDEX "invoice_tenant_id_issued_at_idx" ON "invoice"("tenant_id", "issued_at" DESC);

-- CreateIndex
CREATE INDEX "invoice_zatca_pending_idx" ON "invoice"("zatca_status", "issued_at") WHERE (zatca_status = 'pending' AND status <> 'draft');

-- CreateIndex
CREATE UNIQUE INDEX "invoice_tenant_id_id_key" ON "invoice"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "invoice_zatca_uuid_key" ON "invoice"("zatca_uuid");

-- CreateIndex
CREATE UNIQUE INDEX "invoice_line_tenant_id_id_key" ON "invoice_line"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "invoice_line_invoice_id_position_key" ON "invoice_line"("invoice_id", "position");

-- CreateIndex
CREATE INDEX "payment_tenant_id_invoice_id_idx" ON "payment"("tenant_id", "invoice_id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_tenant_id_id_key" ON "payment"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_provider_provider_ref_key" ON "payment"("provider", "provider_ref");

-- CreateIndex
CREATE UNIQUE INDEX "usage_snapshot_tenant_id_id_key" ON "usage_snapshot"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "usage_snapshot_tenant_id_date_key" ON "usage_snapshot"("tenant_id", "date");

-- CreateIndex
CREATE UNIQUE INDEX "tenant_feature_override_tenant_id_id_key" ON "tenant_feature_override"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "tenant_feature_override_tenant_id_feature_code_key" ON "tenant_feature_override"("tenant_id", "feature_code");

-- CreateIndex
CREATE UNIQUE INDEX "tenant_limit_override_tenant_id_id_key" ON "tenant_limit_override"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "tenant_limit_override_tenant_id_limit_code_key" ON "tenant_limit_override"("tenant_id", "limit_code");

-- CreateIndex
CREATE UNIQUE INDEX "tenant_billing_profile_tenant_id_id_key" ON "tenant_billing_profile"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "tenant_billing_profile_tenant_id_key" ON "tenant_billing_profile"("tenant_id");

-- CreateIndex
CREATE INDEX "support_access_grant_tenant_id_status_idx" ON "support_access_grant"("tenant_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "support_access_grant_tenant_id_id_key" ON "support_access_grant"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "plan_code_key" ON "plan"("code");

-- CreateIndex
CREATE UNIQUE INDEX "plan_one_trial_plan_key" ON "plan"("is_trial_plan") WHERE (is_trial_plan);

-- CreateIndex
CREATE UNIQUE INDEX "plan_version_plan_id_version_key" ON "plan_version"("plan_id", "version");

-- CreateIndex
CREATE INDEX "platform_audit_log_occurred_at_idx" ON "platform_audit_log"("occurred_at" DESC);

-- CreateIndex
CREATE INDEX "platform_audit_log_target_tenant_id_occurred_at_idx" ON "platform_audit_log"("target_tenant_id", "occurred_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "payment_webhook_event_provider_event_id_key" ON "payment_webhook_event"("provider", "event_id");

-- CreateIndex
CREATE UNIQUE INDEX "zatca_egs_one_active_key" ON "zatca_egs"("status") WHERE (status = 'active');

-- AddForeignKey
ALTER TABLE "subscription" ADD CONSTRAINT "subscription_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscription" ADD CONSTRAINT "subscription_plan_version_id_fkey" FOREIGN KEY ("plan_version_id") REFERENCES "plan_version"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscription" ADD CONSTRAINT "subscription_tenant_id_payment_method_id_fkey" FOREIGN KEY ("tenant_id", "payment_method_id") REFERENCES "payment_method"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_method" ADD CONSTRAINT "payment_method_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checkout_session" ADD CONSTRAINT "checkout_session_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checkout_session" ADD CONSTRAINT "checkout_session_tenant_id_invoice_id_fkey" FOREIGN KEY ("tenant_id", "invoice_id") REFERENCES "invoice"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checkout_session" ADD CONSTRAINT "checkout_session_tenant_id_payment_method_id_fkey" FOREIGN KEY ("tenant_id", "payment_method_id") REFERENCES "payment_method"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checkout_session" ADD CONSTRAINT "checkout_session_tenant_id_created_by_membership_id_fkey" FOREIGN KEY ("tenant_id", "created_by_membership_id") REFERENCES "tenant_membership"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_tenant_id_original_invoice_id_fkey" FOREIGN KEY ("tenant_id", "original_invoice_id") REFERENCES "invoice"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_line" ADD CONSTRAINT "invoice_line_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_line" ADD CONSTRAINT "invoice_line_tenant_id_invoice_id_fkey" FOREIGN KEY ("tenant_id", "invoice_id") REFERENCES "invoice"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment" ADD CONSTRAINT "payment_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment" ADD CONSTRAINT "payment_tenant_id_invoice_id_fkey" FOREIGN KEY ("tenant_id", "invoice_id") REFERENCES "invoice"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "usage_snapshot" ADD CONSTRAINT "usage_snapshot_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_feature_override" ADD CONSTRAINT "tenant_feature_override_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_feature_override" ADD CONSTRAINT "tenant_feature_override_feature_code_fkey" FOREIGN KEY ("feature_code") REFERENCES "feature"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_limit_override" ADD CONSTRAINT "tenant_limit_override_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_billing_profile" ADD CONSTRAINT "tenant_billing_profile_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_access_grant" ADD CONSTRAINT "support_access_grant_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_access_grant" ADD CONSTRAINT "support_access_grant_platform_user_id_fkey" FOREIGN KEY ("platform_user_id") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_access_grant" ADD CONSTRAINT "support_access_grant_tenant_id_decided_by_membership_id_fkey" FOREIGN KEY ("tenant_id", "decided_by_membership_id") REFERENCES "tenant_membership"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_access_grant" ADD CONSTRAINT "support_access_grant_tenant_id_membership_id_fkey" FOREIGN KEY ("tenant_id", "membership_id") REFERENCES "tenant_membership"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "plan_version" ADD CONSTRAINT "plan_version_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "plan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "plan_feature" ADD CONSTRAINT "plan_feature_plan_version_id_fkey" FOREIGN KEY ("plan_version_id") REFERENCES "plan_version"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "plan_feature" ADD CONSTRAINT "plan_feature_feature_code_fkey" FOREIGN KEY ("feature_code") REFERENCES "feature"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "plan_limit" ADD CONSTRAINT "plan_limit_plan_version_id_fkey" FOREIGN KEY ("plan_version_id") REFERENCES "plan_version"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_admin" ADD CONSTRAINT "platform_admin_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------------------
-- Hand-written part of the Phase 6 migration (ARCHITECTURE §21, DATABASE.md §3.2–3.3, §5–6).
-- New table classes:
--   G  feature, plan, plan_version, plan_feature, plan_limit     dmhr_app SELECT only
--   P  platform_admin, platform_setting, platform_audit_log,
--      payment_webhook_event, zatca_egs, document_counter        dmhr_platform only
--   T  subscription … support_access_grant                       tenant_isolation template
-- Billing writes go through @dmhr/billing on dmhr_platform; the app role reads them.
-- ---------------------------------------------------------------------------------------

-- Integrity beyond Prisma ----------------------------------------------------------------

ALTER TABLE "plan_version" ADD CONSTRAINT "plan_version_price_check"
  CHECK ("monthly_price" >= 0 AND "annual_price" >= 0 AND "currency" = 'SAR' AND "version" > 0);
ALTER TABLE "plan_limit" ADD CONSTRAINT "plan_limit_check"
  CHECK ("value" >= 0 AND "limit_code" IN ('active_employees', 'companies', 'branches', 'admin_users', 'storage_gb'));
ALTER TABLE "tenant_limit_override" ADD CONSTRAINT "tenant_limit_override_check"
  CHECK (("value" IS NULL OR "value" >= 0)
         AND "limit_code" IN ('active_employees', 'companies', 'branches', 'admin_users', 'storage_gb'));
ALTER TABLE "subscription" ADD CONSTRAINT "subscription_period_check" CHECK (
  ("current_period_start" IS NULL) = ("current_period_end" IS NULL)
  AND ("current_period_end" IS NULL OR "current_period_end" > "current_period_start")
  AND (("status" = 'suspended') = ("suspension_cause" IS NOT NULL))
  AND ("dunning_retries" >= 0));
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_amounts_check" CHECK (
  "subtotal" >= 0 AND "vat_amount" >= 0 AND "total" = "subtotal" + "vat_amount"
  AND "vat_rate" >= 0 AND "currency" = 'SAR' AND "period_end" >= "period_start"
  AND ("status" = 'draft' OR "issued_at" IS NOT NULL)
  AND (("kind" = 'credit_note') = ("original_invoice_id" IS NOT NULL))
  AND ("kind" = 'invoice' OR "note_reason" IS NOT NULL)
  AND (("status" = 'paid') = ("paid_at" IS NOT NULL)));
ALTER TABLE "invoice_line" ADD CONSTRAINT "invoice_line_amounts_check"
  CHECK ("quantity" >= 0 AND "unit_price" >= 0 AND "amount" >= 0 AND "vat_amount" >= 0 AND "position" > 0);
ALTER TABLE "payment" ADD CONSTRAINT "payment_amount_check" CHECK ("amount" > 0);
ALTER TABLE "payment_method" ADD CONSTRAINT "payment_method_card_check"
  CHECK ("last4" ~ '^[0-9]{4}$' AND "exp_month" BETWEEN 1 AND 12 AND "exp_year" BETWEEN 2000 AND 2100);
ALTER TABLE "tenant_billing_profile" ADD CONSTRAINT "tenant_billing_profile_vat_check"
  CHECK ("vat_number" IS NULL OR "vat_number" ~ '^3[0-9]{13}3$');
ALTER TABLE "support_access_grant" ADD CONSTRAINT "support_access_grant_check" CHECK (
  "duration_minutes" BETWEEN 15 AND 4320
  AND (("status" = 'approved' OR "status" = 'revoked') = ("starts_at" IS NOT NULL AND "ends_at" IS NOT NULL))
  AND (("status" = 'requested') = ("decided_at" IS NULL)));
ALTER TABLE "zatca_egs" ADD CONSTRAINT "zatca_egs_icv_check" CHECK ("icv" >= 0);
ALTER TABLE "document_counter" ADD CONSTRAINT "document_counter_value_check" CHECK ("value" >= 0);

-- Invoices are immutable once issued (DATABASE.md §3.3). After issue only the status
-- (issued → paid or void), payment, PDF and ZATCA fields may change, and the ZATCA fields
-- freeze once cleared. Issued documents are never deleted.
CREATE FUNCTION invoice_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."status" <> 'draft' THEN
      RAISE EXCEPTION 'invoice % is issued and cannot be deleted', OLD."number" USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD."status" = 'draft' THEN
    RETURN NEW;
  END IF;
  IF ROW(NEW."tenant_id", NEW."id", NEW."kind", NEW."number", NEW."reason", NEW."original_invoice_id",
         NEW."note_reason", NEW."plan_version_id", NEW."interval", NEW."period_start", NEW."period_end",
         NEW."subtotal", NEW."vat_rate", NEW."vat_amount", NEW."total", NEW."currency", NEW."issued_at",
         NEW."due_at", NEW."seller", NEW."buyer", NEW."zatca_uuid", NEW."created_at")
     IS DISTINCT FROM
     ROW(OLD."tenant_id", OLD."id", OLD."kind", OLD."number", OLD."reason", OLD."original_invoice_id",
         OLD."note_reason", OLD."plan_version_id", OLD."interval", OLD."period_start", OLD."period_end",
         OLD."subtotal", OLD."vat_rate", OLD."vat_amount", OLD."total", OLD."currency", OLD."issued_at",
         OLD."due_at", OLD."seller", OLD."buyer", OLD."zatca_uuid", OLD."created_at") THEN
    RAISE EXCEPTION 'invoice % is issued and cannot be changed', OLD."number" USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."status" IS DISTINCT FROM OLD."status"
     AND NOT (OLD."status" = 'issued' AND NEW."status" IN ('paid', 'void')) THEN
    RAISE EXCEPTION 'invoice % cannot go from % to %', OLD."number", OLD."status", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."zatca_status" = 'cleared'
     AND ROW(NEW."zatca_status", NEW."zatca_icv", NEW."zatca_hash", NEW."zatca_previous_hash", NEW."zatca_xml",
             NEW."zatca_qr", NEW."zatca_cleared_at")
         IS DISTINCT FROM
         ROW(OLD."zatca_status", OLD."zatca_icv", OLD."zatca_hash", OLD."zatca_previous_hash", OLD."zatca_xml",
             OLD."zatca_qr", OLD."zatca_cleared_at") THEN
    RAISE EXCEPTION 'invoice % is cleared by ZATCA and cannot be changed', OLD."number" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "invoice_guard" BEFORE UPDATE OR DELETE ON "invoice"
  FOR EACH ROW EXECUTE FUNCTION invoice_guard();

-- Lines change only while their invoice is a draft.
CREATE FUNCTION invoice_line_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s invoice_status;
BEGIN
  SELECT "status" INTO s FROM "invoice"
    WHERE "id" = (CASE WHEN TG_OP = 'DELETE' THEN OLD."invoice_id" ELSE NEW."invoice_id" END);
  IF s IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'invoice lines cannot change after issue' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW."invoice_id" <> OLD."invoice_id" THEN
    RAISE EXCEPTION 'invoice lines cannot move between invoices' USING ERRCODE = 'check_violation';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
CREATE TRIGGER "invoice_line_guard" BEFORE INSERT OR UPDATE OR DELETE ON "invoice_line"
  FOR EACH ROW EXECUTE FUNCTION invoice_line_guard();

-- Row-level security ----------------------------------------------------------------------

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'subscription', 'payment_method', 'checkout_session', 'invoice', 'invoice_line', 'payment',
    'usage_snapshot', 'tenant_feature_override', 'tenant_limit_override', 'tenant_billing_profile',
    'support_access_grant'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
  END LOOP;
END $$;

-- Grants: dmhr_app ----------------------------------------------------------------------

-- Class G
GRANT SELECT ON "feature", "plan", "plan_version", "plan_feature", "plan_limit" TO dmhr_app;
-- Class T. The trial subscription is created with the workspace (D33); everything else about
-- billing is written by @dmhr/billing on the platform role.
GRANT SELECT, INSERT ON "subscription" TO dmhr_app;
GRANT SELECT ON
  "payment_method", "checkout_session", "invoice", "invoice_line", "payment", "usage_snapshot",
  "tenant_feature_override", "tenant_limit_override"
  TO dmhr_app;
GRANT SELECT, INSERT, UPDATE ON "tenant_billing_profile" TO dmhr_app;
-- The account owner approves, rejects and revokes support access.
GRANT SELECT, UPDATE ON "support_access_grant" TO dmhr_app;

-- Grants: dmhr_platform ------------------------------------------------------------------

-- Plan catalogue (super admins; plan versions are drafts until published)
GRANT SELECT ON "feature" TO dmhr_platform;
GRANT SELECT, INSERT, UPDATE ON "plan", "plan_version" TO dmhr_platform;
GRANT SELECT, INSERT, DELETE ON "plan_feature", "plan_limit" TO dmhr_platform;
-- Class P
GRANT SELECT, INSERT, UPDATE ON
  "platform_admin", "platform_setting", "payment_webhook_event", "zatca_egs" TO dmhr_platform;
GRANT SELECT, UPDATE ON "document_counter" TO dmhr_platform;
GRANT SELECT, INSERT ON "platform_audit_log" TO dmhr_platform;
-- Billing (class T, across tenants)
GRANT SELECT, INSERT, UPDATE ON
  "subscription", "payment_method", "checkout_session", "invoice", "payment", "usage_snapshot",
  "support_access_grant"
  TO dmhr_platform;
GRANT SELECT, INSERT ON "invoice_line" TO dmhr_platform;
GRANT SELECT, INSERT, UPDATE, DELETE ON "tenant_feature_override", "tenant_limit_override" TO dmhr_platform;
GRANT SELECT ON "tenant_billing_profile" TO dmhr_platform;
-- Tenant lifecycle (status mirrors the subscription) and usage meters.
GRANT UPDATE ON "tenant" TO dmhr_platform;
GRANT SELECT ON "role", "role_permission", "membership_role" TO dmhr_platform;
-- Billing emails are queued in the same transaction as the change (ADR-0007).
GRANT INSERT ON "outbox_event" TO dmhr_platform;

-- Seed (D36: placeholder prices and limits, edited by super admins before launch) --------

INSERT INTO "feature" ("code", "sort") VALUES
  ('organization', 1), ('employees', 2), ('documents', 3), ('shifts', 4), ('attendance', 5),
  ('leave', 6), ('payroll', 7), ('loans', 8), ('settlements', 9), ('engagement', 10), ('reports', 11);

INSERT INTO "document_counter" ("key", "value") VALUES ('invoice', 0), ('credit_note', 0);

WITH p AS (
  INSERT INTO "plan" ("id", "code", "name_ar", "name_en", "sort", "is_trial_plan", "updated_at") VALUES
    (gen_random_uuid(), 'essentials',   'الأساسية',   'Essentials',   1, false, now()),
    (gen_random_uuid(), 'professional', 'الاحترافية', 'Professional', 2, false, now()),
    (gen_random_uuid(), 'enterprise',   'المؤسسات',   'Enterprise',   3, true,  now())
  RETURNING "id", "code"
), v AS (
  INSERT INTO "plan_version" ("id", "plan_id", "version", "monthly_price", "annual_price", "published_at")
  SELECT gen_random_uuid(), p."id", 1, x.monthly, x.annual, now()
  FROM p JOIN (VALUES ('essentials', 15, 150), ('professional', 25, 250), ('enterprise', 35, 350))
    AS x(code, monthly, annual) ON x.code = p."code"
  RETURNING "id", "plan_id"
), pv AS (
  SELECT v."id", p."code" FROM v JOIN p ON p."id" = v."plan_id"
), f AS (
  INSERT INTO "plan_feature" ("plan_version_id", "feature_code")
  SELECT pv."id", f."code" FROM pv CROSS JOIN "feature" f
  WHERE pv."code" <> 'essentials' OR f."code" NOT IN ('payroll', 'loans', 'settlements')
)
INSERT INTO "plan_limit" ("plan_version_id", "limit_code", "value")
SELECT pv."id", x.limit_code, x.value
FROM pv JOIN (VALUES
  ('essentials', 'active_employees', 50), ('essentials', 'companies', 1), ('essentials', 'branches', 3),
  ('essentials', 'admin_users', 3), ('essentials', 'storage_gb', 10),
  ('professional', 'active_employees', 500), ('professional', 'companies', 3), ('professional', 'branches', 20),
  ('professional', 'admin_users', 10), ('professional', 'storage_gb', 100),
  ('enterprise', 'storage_gb', 1000)
) AS x(code, limit_code, value) ON x.code = pv."code";

-- Tenants created before Phase 6 get a subscription on the trial plan, in the matching state.
INSERT INTO "subscription" ("tenant_id", "id", "plan_version_id", "status", "suspension_cause", "updated_at")
SELECT t."id", gen_random_uuid(),
  (SELECT v."id" FROM "plan_version" v JOIN "plan" p ON p."id" = v."plan_id" WHERE p."is_trial_plan"),
  CASE t."status"
    WHEN 'pending_verification' THEN 'trialing'
    WHEN 'purged' THEN 'cancelled'
    ELSE t."status"::text
  END::subscription_status,
  CASE WHEN t."status" = 'suspended' THEN 'platform'::suspension_cause END,
  now()
FROM "tenant" t;
