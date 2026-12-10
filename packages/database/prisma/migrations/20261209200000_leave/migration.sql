-- AlterEnum
ALTER TYPE "file_purpose" ADD VALUE 'leave_attachment';
ALTER TYPE "file_purpose" ADD VALUE 'leave_import';

-- CreateEnum
CREATE TYPE "leave_category" AS ENUM ('annual', 'sick', 'maternity', 'paternity', 'marriage', 'bereavement', 'hajj', 'exam', 'iddah', 'unpaid', 'emergency', 'compensatory', 'custom');

-- CreateEnum
CREATE TYPE "leave_unit" AS ENUM ('day', 'half_day', 'hour');

-- CreateEnum
CREATE TYPE "leave_counting" AS ENUM ('working_days', 'calendar_days');

-- CreateEnum
CREATE TYPE "leave_tier_year_basis" AS ENUM ('rolling', 'service', 'calendar');

-- CreateEnum
CREATE TYPE "leave_accrual_method" AS ENUM ('monthly', 'anniversary', 'upfront', 'none');

-- CreateEnum
CREATE TYPE "leave_excess_action" AS ENUM ('expire', 'encash');

-- CreateEnum
CREATE TYPE "leave_policy_target" AS ENUM ('company', 'branch', 'grade', 'category', 'employee');

-- CreateEnum
CREATE TYPE "leave_ledger_kind" AS ENUM ('opening', 'accrual', 'usage', 'usage_reversal', 'adjustment', 'carry_forward', 'expiry', 'encashment', 'overtime_credit');

-- CreateEnum
CREATE TYPE "leave_request_status" AS ENUM ('pending', 'approved', 'rejected', 'cancelled');

-- CreateEnum
CREATE TYPE "leave_cancellation_status" AS ENUM ('pending', 'approved', 'rejected', 'cancelled');

-- AlterTable
ALTER TABLE "overtime_record" ADD COLUMN     "toil_ledger_entry_id" UUID;

-- CreateTable
CREATE TABLE "leave_type" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "preset_code" TEXT,
    "category" "leave_category" NOT NULL,
    "name_ar" TEXT NOT NULL,
    "name_en" TEXT NOT NULL,
    "unit" "leave_unit" NOT NULL DEFAULT 'day',
    "counting" "leave_counting" NOT NULL DEFAULT 'working_days',
    "paid_percent" SMALLINT NOT NULL DEFAULT 100,
    "pay_tiers" JSONB,
    "tier_year_basis" "leave_tier_year_basis",
    "uses_balance" BOOLEAN NOT NULL DEFAULT false,
    "requires_attachment" BOOLEAN NOT NULL DEFAULT false,
    "allow_advance" BOOLEAN NOT NULL DEFAULT true,
    "max_per_request" DECIMAL(6,2),
    "max_per_year" DECIMAL(6,2),
    "eligibility" JSONB NOT NULL DEFAULT '{}',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "leave_type_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leave_policy" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "leave_type_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name_ar" TEXT NOT NULL,
    "name_en" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "leave_policy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leave_policy_version" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "policy_id" UUID NOT NULL,
    "effective_from" DATE NOT NULL,
    "accrual_method" "leave_accrual_method" NOT NULL,
    "entitlement_steps" JSONB NOT NULL,
    "carry_forward_cap" DECIMAL(6,2),
    "carry_expiry_months" SMALLINT,
    "excess_action" "leave_excess_action" NOT NULL DEFAULT 'expire',
    "encashment_allowed" BOOLEAN NOT NULL DEFAULT true,
    "schema_version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,

    CONSTRAINT "leave_policy_version_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leave_policy_assignment" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "policy_id" UUID NOT NULL,
    "leave_type_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "target_type" "leave_policy_target" NOT NULL,
    "branch_id" UUID,
    "grade_id" UUID,
    "employee_category_id" UUID,
    "employee_id" UUID,
    "priority" SMALLINT NOT NULL DEFAULT 0,
    "effective_from" DATE NOT NULL,
    "effective_to" DATE,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,

    CONSTRAINT "leave_policy_assignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leave_balance" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "leave_type_id" UUID NOT NULL,
    "leave_year_start" DATE NOT NULL,
    "balance" DECIMAL(9,4) NOT NULL DEFAULT 0,
    "pending" DECIMAL(9,4) NOT NULL DEFAULT 0,
    "accrued_through" DATE,
    "closed" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "leave_balance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leave_ledger_entry" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "leave_type_id" UUID NOT NULL,
    "leave_year_start" DATE NOT NULL,
    "entry_date" DATE NOT NULL,
    "kind" "leave_ledger_kind" NOT NULL,
    "amount" DECIMAL(9,4) NOT NULL,
    "source_type" TEXT,
    "source_id" UUID,
    "idempotency_key" TEXT,
    "note" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,

    CONSTRAINT "leave_ledger_entry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leave_request" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "leave_type_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE NOT NULL,
    "start_half" BOOLEAN NOT NULL DEFAULT false,
    "end_half" BOOLEAN NOT NULL DEFAULT false,
    "amount" DECIMAL(9,4) NOT NULL,
    "reason" TEXT,
    "contact" TEXT,
    "delegate_employee_id" UUID,
    "attachment_file_id" UUID,
    "status" "leave_request_status" NOT NULL DEFAULT 'pending',
    "workflow_instance_id" UUID,
    "requested_by" UUID,
    "decided_at" TIMESTAMPTZ,
    "original_end_date" DATE,
    "change_reason" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "leave_request_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leave_request_day" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "amount" DECIMAL(7,4) NOT NULL,
    "leave_year_start" DATE NOT NULL,
    "pay_percent" DECIMAL(5,2),

    CONSTRAINT "leave_request_day_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leave_cancellation" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "leave_cancellation_status" NOT NULL DEFAULT 'pending',
    "workflow_instance_id" UUID,
    "requested_by" UUID,
    "decided_at" TIMESTAMPTZ,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "leave_cancellation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "leave_type_tenant_id_id_key" ON "leave_type"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "leave_type_tenant_id_company_id_id_key" ON "leave_type"("tenant_id", "company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "leave_type_tenant_id_company_id_code_key" ON "leave_type"("tenant_id", "company_id", "code");

-- CreateIndex
CREATE INDEX "leave_policy_tenant_id_leave_type_id_idx" ON "leave_policy"("tenant_id", "leave_type_id");

-- CreateIndex
CREATE UNIQUE INDEX "leave_policy_tenant_id_id_key" ON "leave_policy"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "leave_policy_tenant_id_leave_type_id_id_key" ON "leave_policy"("tenant_id", "leave_type_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "leave_policy_tenant_id_company_id_code_key" ON "leave_policy"("tenant_id", "company_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "leave_policy_version_tenant_id_id_key" ON "leave_policy_version"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "leave_policy_version_tenant_id_policy_id_effective_from_key" ON "leave_policy_version"("tenant_id", "policy_id", "effective_from");

-- CreateIndex
CREATE INDEX "leave_policy_assignment_tenant_id_leave_type_id_idx" ON "leave_policy_assignment"("tenant_id", "leave_type_id");

-- CreateIndex
CREATE UNIQUE INDEX "leave_policy_assignment_tenant_id_id_key" ON "leave_policy_assignment"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "leave_balance_tenant_id_id_key" ON "leave_balance"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "leave_balance_tenant_id_employee_id_leave_type_id_leave_yea_key" ON "leave_balance"("tenant_id", "employee_id", "leave_type_id", "leave_year_start");

-- CreateIndex
CREATE INDEX "leave_ledger_entry_tenant_id_employee_id_leave_type_id_leav_idx" ON "leave_ledger_entry"("tenant_id", "employee_id", "leave_type_id", "leave_year_start");

-- CreateIndex
CREATE UNIQUE INDEX "leave_ledger_entry_tenant_id_id_key" ON "leave_ledger_entry"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "leave_ledger_entry_tenant_id_idempotency_key_key" ON "leave_ledger_entry"("tenant_id", "idempotency_key");

-- CreateIndex
CREATE INDEX "leave_request_tenant_id_employee_id_start_date_idx" ON "leave_request"("tenant_id", "employee_id", "start_date");

-- CreateIndex
CREATE INDEX "leave_request_tenant_id_start_date_end_date_idx" ON "leave_request"("tenant_id", "start_date", "end_date");

-- CreateIndex
CREATE UNIQUE INDEX "leave_request_tenant_id_id_key" ON "leave_request"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "leave_request_tenant_id_employee_id_id_key" ON "leave_request"("tenant_id", "employee_id", "id");

-- CreateIndex
CREATE INDEX "leave_request_day_tenant_id_employee_id_date_idx" ON "leave_request_day"("tenant_id", "employee_id", "date");

-- CreateIndex
CREATE UNIQUE INDEX "leave_request_day_tenant_id_id_key" ON "leave_request_day"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "leave_request_day_tenant_id_request_id_date_key" ON "leave_request_day"("tenant_id", "request_id", "date");

-- CreateIndex
CREATE UNIQUE INDEX "leave_cancellation_tenant_id_id_key" ON "leave_cancellation"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "leave_cancellation_pending_key" ON "leave_cancellation"("tenant_id", "request_id") WHERE (status = 'pending'::leave_cancellation_status);

-- AddForeignKey
ALTER TABLE "overtime_record" ADD CONSTRAINT "overtime_record_tenant_id_toil_ledger_entry_id_fkey" FOREIGN KEY ("tenant_id", "toil_ledger_entry_id") REFERENCES "leave_ledger_entry"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_type" ADD CONSTRAINT "leave_type_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_type" ADD CONSTRAINT "leave_type_tenant_id_company_id_fkey" FOREIGN KEY ("tenant_id", "company_id") REFERENCES "company"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_policy" ADD CONSTRAINT "leave_policy_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_policy" ADD CONSTRAINT "leave_policy_tenant_id_company_id_fkey" FOREIGN KEY ("tenant_id", "company_id") REFERENCES "company"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_policy" ADD CONSTRAINT "leave_policy_tenant_id_company_id_leave_type_id_fkey" FOREIGN KEY ("tenant_id", "company_id", "leave_type_id") REFERENCES "leave_type"("tenant_id", "company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_policy_version" ADD CONSTRAINT "leave_policy_version_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_policy_version" ADD CONSTRAINT "leave_policy_version_tenant_id_policy_id_fkey" FOREIGN KEY ("tenant_id", "policy_id") REFERENCES "leave_policy"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_policy_assignment" ADD CONSTRAINT "leave_policy_assignment_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_policy_assignment" ADD CONSTRAINT "leave_policy_assignment_tenant_id_leave_type_id_policy_id_fkey" FOREIGN KEY ("tenant_id", "leave_type_id", "policy_id") REFERENCES "leave_policy"("tenant_id", "leave_type_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_policy_assignment" ADD CONSTRAINT "leave_policy_assignment_tenant_id_company_id_fkey" FOREIGN KEY ("tenant_id", "company_id") REFERENCES "company"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_policy_assignment" ADD CONSTRAINT "leave_policy_assignment_tenant_id_company_id_branch_id_fkey" FOREIGN KEY ("tenant_id", "company_id", "branch_id") REFERENCES "branch"("tenant_id", "company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_policy_assignment" ADD CONSTRAINT "leave_policy_assignment_tenant_id_company_id_grade_id_fkey" FOREIGN KEY ("tenant_id", "company_id", "grade_id") REFERENCES "grade"("tenant_id", "company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_policy_assignment" ADD CONSTRAINT "leave_policy_assignment_tenant_id_company_id_employee_cate_fkey" FOREIGN KEY ("tenant_id", "company_id", "employee_category_id") REFERENCES "employee_category"("tenant_id", "company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_policy_assignment" ADD CONSTRAINT "leave_policy_assignment_tenant_id_employee_id_fkey" FOREIGN KEY ("tenant_id", "employee_id") REFERENCES "employee"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_balance" ADD CONSTRAINT "leave_balance_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_balance" ADD CONSTRAINT "leave_balance_tenant_id_employee_id_fkey" FOREIGN KEY ("tenant_id", "employee_id") REFERENCES "employee"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_balance" ADD CONSTRAINT "leave_balance_tenant_id_leave_type_id_fkey" FOREIGN KEY ("tenant_id", "leave_type_id") REFERENCES "leave_type"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_ledger_entry" ADD CONSTRAINT "leave_ledger_entry_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_ledger_entry" ADD CONSTRAINT "leave_ledger_entry_tenant_id_employee_id_fkey" FOREIGN KEY ("tenant_id", "employee_id") REFERENCES "employee"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_ledger_entry" ADD CONSTRAINT "leave_ledger_entry_tenant_id_leave_type_id_fkey" FOREIGN KEY ("tenant_id", "leave_type_id") REFERENCES "leave_type"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_request" ADD CONSTRAINT "leave_request_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_request" ADD CONSTRAINT "leave_request_tenant_id_employee_id_fkey" FOREIGN KEY ("tenant_id", "employee_id") REFERENCES "employee"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_request" ADD CONSTRAINT "leave_request_tenant_id_delegate_employee_id_fkey" FOREIGN KEY ("tenant_id", "delegate_employee_id") REFERENCES "employee"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_request" ADD CONSTRAINT "leave_request_tenant_id_leave_type_id_fkey" FOREIGN KEY ("tenant_id", "leave_type_id") REFERENCES "leave_type"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_request" ADD CONSTRAINT "leave_request_tenant_id_company_id_fkey" FOREIGN KEY ("tenant_id", "company_id") REFERENCES "company"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_request" ADD CONSTRAINT "leave_request_tenant_id_attachment_file_id_fkey" FOREIGN KEY ("tenant_id", "attachment_file_id") REFERENCES "file_object"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_request_day" ADD CONSTRAINT "leave_request_day_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_request_day" ADD CONSTRAINT "leave_request_day_tenant_id_employee_id_request_id_fkey" FOREIGN KEY ("tenant_id", "employee_id", "request_id") REFERENCES "leave_request"("tenant_id", "employee_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_cancellation" ADD CONSTRAINT "leave_cancellation_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_cancellation" ADD CONSTRAINT "leave_cancellation_tenant_id_employee_id_request_id_fkey" FOREIGN KEY ("tenant_id", "employee_id", "request_id") REFERENCES "leave_request"("tenant_id", "employee_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ==========================================================================================
-- Hand-written below: CHECKs, exclusion constraints, guards, row-level security, grants and
-- the D54 presets for companies that already exist.
-- ==========================================================================================

-- CHECK constraints --------------------------------------------------------------------------
ALTER TABLE "leave_type"
  ADD CONSTRAINT "leave_type_code_check" CHECK ("code" ~ '^[A-Z0-9][A-Z0-9_-]{0,19}$'),
  ADD CONSTRAINT "leave_type_rules_check" CHECK (
    "paid_percent" BETWEEN 0 AND 100
    AND ("max_per_request" IS NULL OR "max_per_request" > 0)
    AND ("max_per_year" IS NULL OR "max_per_year" > 0)
    AND jsonb_typeof("eligibility") = 'object'),
  -- Tiers and their year come together (sick leave, CALCULATIONS §6.3).
  ADD CONSTRAINT "leave_type_tiers_check" CHECK (
    ("pay_tiers" IS NULL) = ("tier_year_basis" IS NULL)
    AND ("pay_tiers" IS NULL OR (jsonb_typeof("pay_tiers") = 'array' AND jsonb_array_length("pay_tiers") BETWEEN 1 AND 6)));
ALTER TABLE "leave_policy"
  ADD CONSTRAINT "leave_policy_code_check" CHECK ("code" ~ '^[A-Z0-9][A-Z0-9_-]{0,19}$');
ALTER TABLE "leave_policy_version"
  ADD CONSTRAINT "leave_policy_version_rules_check" CHECK (
    jsonb_typeof("entitlement_steps") = 'array' AND jsonb_array_length("entitlement_steps") BETWEEN 1 AND 10
    AND ("carry_forward_cap" IS NULL OR "carry_forward_cap" >= 0)
    AND ("carry_expiry_months" IS NULL OR "carry_expiry_months" BETWEEN 1 AND 60));
ALTER TABLE "leave_policy_assignment"
  ADD CONSTRAINT "leave_policy_assignment_target_check" CHECK (
    ("target_type" = 'company' AND "branch_id" IS NULL AND "grade_id" IS NULL AND "employee_category_id" IS NULL AND "employee_id" IS NULL)
    OR ("target_type" = 'branch' AND "branch_id" IS NOT NULL AND "grade_id" IS NULL AND "employee_category_id" IS NULL AND "employee_id" IS NULL)
    OR ("target_type" = 'grade' AND "grade_id" IS NOT NULL AND "branch_id" IS NULL AND "employee_category_id" IS NULL AND "employee_id" IS NULL)
    OR ("target_type" = 'category' AND "employee_category_id" IS NOT NULL AND "branch_id" IS NULL AND "grade_id" IS NULL AND "employee_id" IS NULL)
    OR ("target_type" = 'employee' AND "employee_id" IS NOT NULL AND "branch_id" IS NULL AND "grade_id" IS NULL AND "employee_category_id" IS NULL)),
  ADD CONSTRAINT "leave_policy_assignment_dates_check" CHECK ("effective_to" IS NULL OR "effective_to" > "effective_from"),
  ADD CONSTRAINT "leave_policy_assignment_priority_check" CHECK ("priority" BETWEEN 0 AND 100),
  -- One policy per leave type, target and priority on any date (DATABASE §3.10).
  ADD CONSTRAINT "leave_policy_assignment_no_overlap" EXCLUDE USING gist (
    "tenant_id" WITH =, "leave_type_id" WITH =, "target_type" WITH =,
    (coalesce("employee_id", "employee_category_id", "grade_id", "branch_id", "company_id")) WITH =,
    "priority" WITH =,
    daterange("effective_from", "effective_to", '[)') WITH &&);
ALTER TABLE "leave_balance"
  ADD CONSTRAINT "leave_balance_pending_check" CHECK ("pending" >= 0);
ALTER TABLE "leave_ledger_entry"
  ADD CONSTRAINT "leave_ledger_entry_amount_check" CHECK ("amount" <> 0),
  ADD CONSTRAINT "leave_ledger_entry_note_check" CHECK ("note" IS NULL OR length("note") <= 1000);
ALTER TABLE "leave_request"
  ADD CONSTRAINT "leave_request_dates_check" CHECK ("end_date" >= "start_date"),
  ADD CONSTRAINT "leave_request_amount_check" CHECK ("amount" > 0),
  ADD CONSTRAINT "leave_request_text_check" CHECK (
    ("reason" IS NULL OR length("reason") <= 1000)
    AND ("contact" IS NULL OR length("contact") <= 200)
    AND ("change_reason" IS NULL OR length(btrim("change_reason")) BETWEEN 1 AND 1000)),
  ADD CONSTRAINT "leave_request_delegate_check" CHECK ("delegate_employee_id" IS DISTINCT FROM "employee_id"),
  ADD CONSTRAINT "leave_request_decided_check" CHECK ("status" = 'pending' OR "decided_at" IS NOT NULL),
  -- Requests that overlap existing leave are rejected (MODULES I business rules).
  ADD CONSTRAINT "leave_request_no_overlap" EXCLUDE USING gist (
    "tenant_id" WITH =, "employee_id" WITH =,
    daterange("start_date", "end_date", '[]') WITH &&)
    WHERE ("status" IN ('pending', 'approved'));
ALTER TABLE "leave_request_day"
  ADD CONSTRAINT "leave_request_day_amount_check" CHECK ("amount" > 0),
  ADD CONSTRAINT "leave_request_day_pay_check" CHECK ("pay_percent" IS NULL OR "pay_percent" BETWEEN 0 AND 100);
ALTER TABLE "leave_cancellation"
  ADD CONSTRAINT "leave_cancellation_reason_check" CHECK (length(btrim("reason")) BETWEEN 1 AND 1000),
  ADD CONSTRAINT "leave_cancellation_decided_check" CHECK ("status" = 'pending' OR "decided_at" IS NOT NULL);

-- Policy versions (like shift versions): never changed; one already in effect can't be deleted,
-- and once a policy has a version, a new one can't start in the past (the company's date).
CREATE FUNCTION leave_policy_version_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE today date; has_any boolean;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'leave policy versions cannot be changed; add a new version' USING ERRCODE = 'check_violation';
  END IF;
  SELECT (now() AT TIME ZONE c."timezone")::date INTO today
    FROM "leave_policy" p JOIN "company" c ON c."tenant_id" = p."tenant_id" AND c."id" = p."company_id"
    WHERE p."tenant_id" = (CASE WHEN TG_OP = 'DELETE' THEN OLD."tenant_id" ELSE NEW."tenant_id" END)
      AND p."id" = (CASE WHEN TG_OP = 'DELETE' THEN OLD."policy_id" ELSE NEW."policy_id" END);
  IF TG_OP = 'DELETE' THEN
    IF OLD."effective_from" <= today THEN
      RAISE EXCEPTION 'a leave policy version already in effect cannot be deleted' USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  SELECT EXISTS (SELECT 1 FROM "leave_policy_version" v WHERE v."tenant_id" = NEW."tenant_id" AND v."policy_id" = NEW."policy_id")
    INTO has_any;
  IF has_any AND NEW."effective_from" < today THEN
    RAISE EXCEPTION 'a new leave policy version cannot start in the past' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "leave_policy_version_guard" BEFORE INSERT OR UPDATE OR DELETE ON "leave_policy_version"
  FOR EACH ROW EXECUTE FUNCTION leave_policy_version_guard();

-- The ledger is append-only (CALCULATIONS §6.1): a mistake is corrected by a new entry.
CREATE FUNCTION leave_ledger_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'leave ledger entries cannot be changed or deleted; add an entry' USING ERRCODE = 'check_violation';
END $$;
CREATE TRIGGER "leave_ledger_guard" BEFORE UPDATE OR DELETE ON "leave_ledger_entry"
  FOR EACH ROW EXECUTE FUNCTION leave_ledger_guard();

-- Backfills -----------------------------------------------------------------------------
-- The migration role is subject to row-level security, and tenant tables FORCE it even for
-- their owner, so a backfill reading them sees no rows unless FORCE is lifted for it. Three
-- earlier backfills read such tables and so did nothing; they are repeated here (each skips
-- rows that already exist), then FORCE is restored.

ALTER TABLE "tenant" NO FORCE ROW LEVEL SECURITY;
ALTER TABLE "company" NO FORCE ROW LEVEL SECURITY;
ALTER TABLE "role" NO FORCE ROW LEVEL SECURITY;
ALTER TABLE "role_permission" NO FORCE ROW LEVEL SECURITY;
ALTER TABLE "subscription" NO FORCE ROW LEVEL SECURITY;
ALTER TABLE "document_category" NO FORCE ROW LEVEL SECURITY;

-- Phase 6: tenants created before billing get a subscription on the trial plan.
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
FROM "tenant" t
ON CONFLICT ("tenant_id") DO NOTHING;

-- Phase 8 (D48): roles made from the four templates get the read-only organization permissions.
INSERT INTO "role_permission" ("tenant_id", "id", "role_id", "permission_code")
SELECT r."tenant_id", gen_random_uuid(), r."id", p.code
FROM "role" r
CROSS JOIN (VALUES ('company.view'), ('branch.view'), ('org.structure.view'), ('org.calendar.view')) AS p(code)
WHERE r."template_code" IN ('hr_officer', 'payroll_officer', 'finance_approver', 'auditor')
ON CONFLICT ("role_id", "permission_code") DO NOTHING;

-- Phase 8 (MODULES F): the Saudi document categories for tenants created before Phase 8.
INSERT INTO "document_category"
  ("tenant_id", "id", "code", "name_ar", "name_en", "tracks_expiry", "reminder_offsets", "sensitivity", "applies_to", "preset_code", "updated_at")
SELECT t."id", gen_random_uuid(), p.code, p.name_ar, p.name_en, p.tracks, p.offsets, p.sensitivity::document_sensitivity,
       'employee'::document_owner_type, 'sa.' || p.code, CURRENT_TIMESTAMP
FROM "tenant" t
CROSS JOIN (VALUES
  ('national_id', 'الهوية الوطنية', 'National ID', true, ARRAY[60, 30, 7]::smallint[], 'identity'),
  ('iqama', 'الإقامة', 'Iqama', true, ARRAY[60, 30, 7]::smallint[], 'identity'),
  ('passport', 'جواز السفر', 'Passport', true, ARRAY[60, 30, 7]::smallint[], 'identity'),
  ('visa', 'التأشيرة', 'Visa', true, ARRAY[60, 30, 7]::smallint[], 'identity'),
  ('contract', 'عقد العمل', 'Employment contract', true, ARRAY[60, 30, 7]::smallint[], 'confidential'),
  ('certificate', 'الشهادات', 'Certificates', false, ARRAY[]::smallint[], 'normal'),
  ('driving_licence', 'رخصة القيادة', 'Driving licence', true, ARRAY[60, 30, 7]::smallint[], 'normal'),
  ('medical_insurance', 'بطاقة التأمين الطبي', 'Medical insurance card', true, ARRAY[60, 30, 7]::smallint[], 'normal')
) AS p(code, name_ar, name_en, tracks, offsets, sensitivity)
ON CONFLICT ("tenant_id", "code") DO NOTHING;

-- Presets for companies that already exist (D54) -------------------------------------------
-- New companies get them when created. The annual policy applies to the whole company from
-- today; opening balances as of that date are imported (MODULES I).

INSERT INTO "leave_type" (
  "tenant_id", "id", "company_id", "code", "preset_code", "category", "name_ar", "name_en", "unit", "counting",
  "paid_percent", "pay_tiers", "tier_year_basis", "uses_balance", "requires_attachment", "allow_advance",
  "max_per_request", "max_per_year", "eligibility", "active", "updated_at")
SELECT c."tenant_id", gen_random_uuid(), c."id", p.code, p.code, p.category::leave_category, p.name_ar, p.name_en,
       p.unit::leave_unit, p.counting::leave_counting, p.paid, p.tiers, p.tier_basis::leave_tier_year_basis,
       p.uses_balance, p.attachment, p.advance, p.max_request, NULL, p.eligibility, p.active, now()
FROM "company" c
CROSS JOIN (VALUES
  ('ANNUAL', 'annual', 'إجازة سنوية', 'Annual leave', 'half_day', 'working_days', 100, NULL::jsonb, NULL, true, false, true, NULL::numeric, '{}'::jsonb, true),
  ('SICK', 'sick', 'إجازة مرضية', 'Sick leave', 'day', 'calendar_days', 100,
     '[{"days":30,"percent":100},{"days":60,"percent":75},{"days":30,"percent":0}]'::jsonb, 'rolling', false, true, false, NULL, '{}', true),
  ('MATERNITY', 'maternity', 'إجازة وضع', 'Maternity leave', 'day', 'calendar_days', 100, NULL, NULL, false, true, true, 84, '{"gender":"female"}', true),
  ('PATERNITY', 'paternity', 'إجازة أبوة', 'Paternity leave', 'day', 'working_days', 100, NULL, NULL, false, true, true, 3, '{"gender":"male"}', true),
  ('MARRIAGE', 'marriage', 'إجازة زواج', 'Marriage leave', 'day', 'working_days', 100, NULL, NULL, false, true, true, 5, '{}', true),
  ('BEREAVEMENT', 'bereavement', 'إجازة وفاة', 'Bereavement leave', 'day', 'working_days', 100, NULL, NULL, false, true, true, 5, '{}', true),
  ('HAJJ', 'hajj', 'إجازة حج', 'Hajj leave', 'day', 'calendar_days', 100, NULL, NULL, false, false, true, 15,
     '{"minServiceMonths":24,"oncePerEmployment":true}', true),
  ('EXAM', 'exam', 'إجازة امتحان', 'Exam leave', 'day', 'working_days', 100, NULL, NULL, false, true, true, NULL, '{}', true),
  ('IDDAH', 'iddah', 'إجازة عدة', 'Iddah leave', 'day', 'calendar_days', 100, NULL, NULL, false, false, true, NULL, '{"gender":"female"}', false),
  ('UNPAID', 'unpaid', 'إجازة بدون أجر', 'Unpaid leave', 'day', 'working_days', 0, NULL, NULL, false, false, true, NULL, '{}', true),
  ('EMERGENCY', 'emergency', 'إجازة اضطرارية', 'Emergency leave', 'day', 'working_days', 100, NULL, NULL, false, false, true, NULL, '{}', false),
  ('COMP', 'compensatory', 'إجازة تعويضية', 'Compensatory leave', 'hour', 'working_days', 100, NULL, NULL, true, false, true, NULL, '{}', true)
) AS p(code, category, name_ar, name_en, unit, counting, paid, tiers, tier_basis, uses_balance, attachment, advance, max_request, eligibility, active)
WHERE NOT EXISTS (SELECT 1 FROM "leave_type" t WHERE t."tenant_id" = c."tenant_id" AND t."company_id" = c."id" AND t."code" = p.code);

INSERT INTO "leave_policy" ("tenant_id", "id", "company_id", "leave_type_id", "code", "name_ar", "name_en", "updated_at")
SELECT t."tenant_id", gen_random_uuid(), t."company_id", t."id", 'ANNUAL-STD', 'الإجازة السنوية النظامية', 'Standard annual leave', now()
FROM "leave_type" t
WHERE t."preset_code" = 'ANNUAL'
  AND NOT EXISTS (SELECT 1 FROM "leave_policy" p WHERE p."tenant_id" = t."tenant_id" AND p."company_id" = t."company_id" AND p."code" = 'ANNUAL-STD');

INSERT INTO "leave_policy_version" ("tenant_id", "id", "policy_id", "effective_from", "accrual_method", "entitlement_steps")
SELECT p."tenant_id", gen_random_uuid(), p."id", (now() AT TIME ZONE c."timezone")::date, 'monthly',
       '[{"afterYears":0,"days":21},{"afterYears":5,"days":30}]'::jsonb
FROM "leave_policy" p JOIN "company" c ON c."tenant_id" = p."tenant_id" AND c."id" = p."company_id"
WHERE p."code" = 'ANNUAL-STD'
  AND NOT EXISTS (SELECT 1 FROM "leave_policy_version" v WHERE v."tenant_id" = p."tenant_id" AND v."policy_id" = p."id");

INSERT INTO "leave_policy_assignment" ("tenant_id", "id", "policy_id", "leave_type_id", "company_id", "target_type", "effective_from")
SELECT p."tenant_id", gen_random_uuid(), p."id", p."leave_type_id", p."company_id", 'company', (now() AT TIME ZONE c."timezone")::date
FROM "leave_policy" p JOIN "company" c ON c."tenant_id" = p."tenant_id" AND c."id" = p."company_id"
WHERE p."code" = 'ANNUAL-STD'
  AND NOT EXISTS (SELECT 1 FROM "leave_policy_assignment" a WHERE a."tenant_id" = p."tenant_id" AND a."policy_id" = p."id");

ALTER TABLE "tenant" FORCE ROW LEVEL SECURITY;
ALTER TABLE "company" FORCE ROW LEVEL SECURITY;
ALTER TABLE "role" FORCE ROW LEVEL SECURITY;
ALTER TABLE "role_permission" FORCE ROW LEVEL SECURITY;
ALTER TABLE "subscription" FORCE ROW LEVEL SECURITY;
ALTER TABLE "document_category" FORCE ROW LEVEL SECURITY;

-- Row-level security ---------------------------------------------------------------------

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'leave_type', 'leave_policy', 'leave_policy_version', 'leave_policy_assignment', 'leave_balance',
    'leave_ledger_entry', 'leave_request', 'leave_request_day', 'leave_cancellation'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
  END LOOP;
END $$;

-- Grants: dmhr_app ----------------------------------------------------------------------
-- Types and policies are deactivated, not deleted. Versions not yet in effect and assignments
-- not yet started can be withdrawn. The ledger is insert-only. A request's days are replaced
-- when HR cuts it short; requests and cancellations are never deleted.

GRANT SELECT, INSERT, UPDATE ON "leave_type", "leave_policy", "leave_balance", "leave_request", "leave_cancellation" TO dmhr_app;
GRANT SELECT, INSERT, DELETE ON "leave_policy_version", "leave_request_day" TO dmhr_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "leave_policy_assignment" TO dmhr_app;
GRANT SELECT, INSERT ON "leave_ledger_entry" TO dmhr_app;
GRANT UPDATE ("pay_percent") ON "leave_request_day" TO dmhr_app;
-- Phase 9 left DELETE out on attendance_day, but the calculation removes a day that has
-- nothing left to record (a schedule taken away, or approved leave cancelled or cut short).
-- Payroll-locked days are never touched by it.
GRANT DELETE ON "attendance_day" TO dmhr_app;

-- Grants: dmhr_platform ------------------------------------------------------------------

-- The daily leave job (worker): accrual, year-end carry-forward and expiry, reconciliation.
GRANT SELECT ON
  "leave_type", "leave_policy", "leave_policy_version", "leave_policy_assignment", "leave_request",
  "leave_request_day", "grade", "employee_category"
  TO dmhr_platform;
GRANT SELECT, INSERT, UPDATE ON "leave_balance" TO dmhr_platform;
GRANT SELECT, INSERT ON "leave_ledger_entry" TO dmhr_platform;
GRANT DELETE ON "attendance_day" TO dmhr_platform;
