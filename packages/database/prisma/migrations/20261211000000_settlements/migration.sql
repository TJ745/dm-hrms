-- AlterEnum
ALTER TYPE "file_purpose" ADD VALUE 'settlement_statement';

-- CreateEnum
CREATE TYPE "settlement_status" AS ENUM ('calculated', 'in_review', 'approved', 'locked', 'paid', 'reversed');

-- CreateEnum
CREATE TYPE "settlement_line_kind" AS ENUM ('unpaid_salary', 'eos', 'leave_encashment', 'notice_compensation', 'loan_recovery', 'manual_earning', 'manual_deduction');

-- CreateTable
CREATE TABLE "eos_rule_set" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "name_ar" TEXT NOT NULL,
    "name_en" TEXT NOT NULL,
    "source_preset_code" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "eos_rule_set_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "eos_rule_set_version" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "rule_set_id" UUID NOT NULL,
    "effective_from" DATE NOT NULL,
    "tiers" JSONB NOT NULL,
    "exit_factors" JSONB NOT NULL,
    "excluded_unpaid_leave_threshold_days" INTEGER NOT NULL,
    "notice_days_employee" INTEGER NOT NULL,
    "notice_days_employer" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,

    CONSTRAINT "eos_rule_set_version_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "final_settlement" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "period_id" UUID NOT NULL,
    "rule_set_version_id" UUID NOT NULL,
    "status" "settlement_status" NOT NULL DEFAULT 'calculated',
    "art87" BOOLEAN NOT NULL DEFAULT false,
    "art87_reason" TEXT,
    "service_years" DECIMAL(12,6) NOT NULL,
    "service_y" INTEGER NOT NULL,
    "service_m" INTEGER NOT NULL,
    "service_d" INTEGER NOT NULL,
    "excluded_days" INTEGER NOT NULL DEFAULT 0,
    "eos_wage" DECIMAL(19,4) NOT NULL,
    "salary_from" DATE,
    "salary_to" DATE,
    "exit_snapshot" JSONB NOT NULL,
    "total" DECIMAL(19,4) NOT NULL,
    "statement_file_id" UUID,
    "workflow_instance_id" UUID,
    "calculated_at" TIMESTAMPTZ NOT NULL,
    "calculated_by" UUID,
    "submitted_at" TIMESTAMPTZ,
    "approved_at" TIMESTAMPTZ,
    "locked_at" TIMESTAMPTZ,
    "locked_by" UUID,
    "paid_at" TIMESTAMPTZ,
    "paid_by" UUID,
    "paid_on" DATE,
    "payment_reference" TEXT,
    "reversed_at" TIMESTAMPTZ,
    "reversed_by" UUID,
    "reversal_reason" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "final_settlement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "settlement_line" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "settlement_id" UUID NOT NULL,
    "kind" "settlement_line_kind" NOT NULL,
    "position" INTEGER NOT NULL,
    "description" TEXT,
    "calculated_amount" DECIMAL(19,4) NOT NULL,
    "amount" DECIMAL(19,4) NOT NULL,
    "inputs" JSONB NOT NULL,
    "override_reason" TEXT,
    "overridden_by" UUID,
    "overridden_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,

    CONSTRAINT "settlement_line_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "eos_rule_set_tenant_id_id_key" ON "eos_rule_set"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "eos_rule_set_one_active" ON "eos_rule_set"("tenant_id", "company_id") WHERE (active);

-- CreateIndex
CREATE UNIQUE INDEX "eos_rule_set_version_tenant_id_id_key" ON "eos_rule_set_version"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "eos_rule_set_version_tenant_id_rule_set_id_effective_from_key" ON "eos_rule_set_version"("tenant_id", "rule_set_id", "effective_from");

-- CreateIndex
CREATE INDEX "final_settlement_tenant_id_employee_id_idx" ON "final_settlement"("tenant_id", "employee_id");

-- CreateIndex
CREATE INDEX "final_settlement_tenant_id_company_id_status_idx" ON "final_settlement"("tenant_id", "company_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "final_settlement_tenant_id_id_key" ON "final_settlement"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "final_settlement_one_per_period" ON "final_settlement"("tenant_id", "period_id") WHERE (status <> 'reversed'::settlement_status);

-- CreateIndex
CREATE INDEX "settlement_line_tenant_id_settlement_id_idx" ON "settlement_line"("tenant_id", "settlement_id");

-- CreateIndex
CREATE UNIQUE INDEX "settlement_line_tenant_id_id_key" ON "settlement_line"("tenant_id", "id");

-- AddForeignKey
ALTER TABLE "eos_rule_set" ADD CONSTRAINT "eos_rule_set_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "eos_rule_set" ADD CONSTRAINT "eos_rule_set_tenant_id_company_id_fkey" FOREIGN KEY ("tenant_id", "company_id") REFERENCES "company"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "eos_rule_set_version" ADD CONSTRAINT "eos_rule_set_version_tenant_id_rule_set_id_fkey" FOREIGN KEY ("tenant_id", "rule_set_id") REFERENCES "eos_rule_set"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "final_settlement" ADD CONSTRAINT "final_settlement_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "final_settlement" ADD CONSTRAINT "final_settlement_tenant_id_company_id_fkey" FOREIGN KEY ("tenant_id", "company_id") REFERENCES "company"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "final_settlement" ADD CONSTRAINT "final_settlement_tenant_id_employee_id_fkey" FOREIGN KEY ("tenant_id", "employee_id") REFERENCES "employee"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "final_settlement" ADD CONSTRAINT "final_settlement_tenant_id_period_id_fkey" FOREIGN KEY ("tenant_id", "period_id") REFERENCES "employment_period"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "final_settlement" ADD CONSTRAINT "final_settlement_tenant_id_rule_set_version_id_fkey" FOREIGN KEY ("tenant_id", "rule_set_version_id") REFERENCES "eos_rule_set_version"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "final_settlement" ADD CONSTRAINT "final_settlement_tenant_id_statement_file_id_fkey" FOREIGN KEY ("tenant_id", "statement_file_id") REFERENCES "file_object"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "settlement_line" ADD CONSTRAINT "settlement_line_tenant_id_settlement_id_fkey" FOREIGN KEY ("tenant_id", "settlement_id") REFERENCES "final_settlement"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Checks ------------------------------------------------------------------------------------
ALTER TABLE "eos_rule_set_version"
  ADD CONSTRAINT "eos_rule_set_version_values_check"
  CHECK ("excluded_unpaid_leave_threshold_days" BETWEEN 0 AND 366
         AND "notice_days_employee" BETWEEN 0 AND 365 AND "notice_days_employer" BETWEEN 0 AND 365);
ALTER TABLE "final_settlement"
  ADD CONSTRAINT "final_settlement_art87_check"
  CHECK (NOT "art87" OR length(btrim(coalesce("art87_reason", ''))) BETWEEN 1 AND 500),
  ADD CONSTRAINT "final_settlement_service_check"
  CHECK ("service_years" >= 0 AND "service_y" >= 0 AND "service_m" BETWEEN 0 AND 11 AND "service_d" >= 0 AND "excluded_days" >= 0),
  ADD CONSTRAINT "final_settlement_reversal_check"
  CHECK ("status" <> 'reversed' OR length(btrim(coalesce("reversal_reason", ''))) BETWEEN 1 AND 500);
ALTER TABLE "settlement_line"
  ADD CONSTRAINT "settlement_line_override_check"
  CHECK (("override_reason" IS NULL AND "amount" = "calculated_amount")
         OR length(btrim("override_reason")) BETWEEN 1 AND 500),
  ADD CONSTRAINT "settlement_line_manual_check"
  CHECK ("kind" NOT IN ('manual_earning', 'manual_deduction')
         OR (length(btrim(coalesce("description", ''))) BETWEEN 1 AND 200
             AND (("kind" = 'manual_earning' AND "calculated_amount" > 0)
                  OR ("kind" = 'manual_deduction' AND "calculated_amount" < 0))));

-- Immutability (MODULES L AC2) ----------------------------------------------------------------
-- A locked settlement can't change, whoever asks: the application refuses first, these
-- triggers refuse SQL through the application's roles. A locked settlement may only gain its
-- statement PDF and be marked paid, or (before it is paid) reversed.

CREATE FUNCTION final_settlement_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  open_cols text[] := ARRAY['status', 'statement_file_id', 'paid_at', 'paid_by', 'paid_on', 'payment_reference',
                            'reversed_at', 'reversed_by', 'reversal_reason', 'version', 'updated_at'];
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'final settlements cannot be deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."status" IN ('locked', 'paid', 'reversed') THEN
    IF NOT ((OLD."status" = NEW."status" AND OLD."status" <> 'reversed')
            OR (OLD."status" = 'locked' AND NEW."status" IN ('paid', 'reversed')))
       OR (OLD."statement_file_id" IS NOT NULL AND NEW."statement_file_id" IS DISTINCT FROM OLD."statement_file_id")
       OR (OLD."status" = 'paid' AND (to_jsonb(NEW) - ARRAY['statement_file_id', 'version', 'updated_at'])
                                     IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['statement_file_id', 'version', 'updated_at']))
       OR (to_jsonb(NEW) - open_cols) IS DISTINCT FROM (to_jsonb(OLD) - open_cols) THEN
      RAISE EXCEPTION 'a locked final settlement cannot be changed' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "final_settlement_guard" BEFORE UPDATE OR DELETE ON "final_settlement"
  FOR EACH ROW EXECUTE FUNCTION final_settlement_guard();

-- Lines of an approved or locked settlement: nothing added, changed or removed.
CREATE FUNCTION settlement_line_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s_status text;
BEGIN
  SELECT s."status" INTO s_status FROM "final_settlement" s
    WHERE s."tenant_id" = COALESCE(NEW."tenant_id", OLD."tenant_id") AND s."id" = COALESCE(NEW."settlement_id", OLD."settlement_id");
  IF s_status IN ('approved', 'locked', 'paid', 'reversed') THEN
    RAISE EXCEPTION 'the lines of an approved or locked final settlement cannot be changed' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "settlement_line_guard" BEFORE INSERT OR UPDATE OR DELETE ON "settlement_line"
  FOR EACH ROW EXECUTE FUNCTION settlement_line_guard();

-- Presets for companies that already exist ---------------------------------------------------
-- New companies get the Saudi rule set when created (CALCULATIONS §10 rows 10, 14–19; VERIFY).

ALTER TABLE "company" NO FORCE ROW LEVEL SECURITY;

INSERT INTO "eos_rule_set" ("tenant_id", "id", "company_id", "name_ar", "name_en", "source_preset_code", "active", "updated_at")
SELECT c."tenant_id", gen_random_uuid(), c."id", 'نظام العمل السعودي', 'Saudi Labor Law', 'SA_LABOR_LAW', true, now()
FROM "company" c
WHERE NOT EXISTS (SELECT 1 FROM "eos_rule_set" x WHERE x."tenant_id" = c."tenant_id" AND x."company_id" = c."id");

INSERT INTO "eos_rule_set_version" ("tenant_id", "id", "rule_set_id", "effective_from", "tiers", "exit_factors",
  "excluded_unpaid_leave_threshold_days", "notice_days_employee", "notice_days_employer")
SELECT s."tenant_id", gen_random_uuid(), s."id", DATE '2000-01-01',
  '[{"upToYears": 5, "months": "0.5"}, {"upToYears": null, "months": "1"}]'::jsonb,
  '{"resignation": [{"minYears": 0, "factor": "0"}, {"minYears": 2, "factor": "1/3"}, {"minYears": 5, "factor": "2/3"}, {"minYears": 10, "factor": "1"}], "termination": [{"minYears": 0, "factor": "1"}], "termination_art80": [{"minYears": 0, "factor": "0"}], "contract_expiry": [{"minYears": 0, "factor": "1"}], "mutual_agreement": [{"minYears": 0, "factor": "1"}], "death": [{"minYears": 0, "factor": "1"}], "disability": [{"minYears": 0, "factor": "1"}], "other": [{"minYears": 0, "factor": "1"}]}'::jsonb,
  20, 30, 60
FROM "eos_rule_set" s
WHERE NOT EXISTS (SELECT 1 FROM "eos_rule_set_version" v WHERE v."tenant_id" = s."tenant_id" AND v."rule_set_id" = s."id");

ALTER TABLE "company" FORCE ROW LEVEL SECURITY;

-- Row-level security ---------------------------------------------------------------------

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['eos_rule_set', 'eos_rule_set_version', 'final_settlement', 'settlement_line'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
  END LOOP;
END $$;

-- Grants: dmhr_app ----------------------------------------------------------------------
-- Rule sets are deactivated, never deleted, and their versions never change. Settlements are
-- reversed, never deleted. A recalculation replaces the calculated lines of a settlement that
-- isn't approved yet, and a manual line can be removed until then (trigger).

GRANT SELECT, INSERT, UPDATE ON "eos_rule_set", "final_settlement" TO dmhr_app;
GRANT SELECT, INSERT ON "eos_rule_set_version" TO dmhr_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "settlement_line" TO dmhr_app;

-- Grants: dmhr_platform ------------------------------------------------------------------
-- The worker leaves settled employees out of regular payroll runs (D61) and renders the
-- statement PDFs.
GRANT SELECT ON "eos_rule_set", "eos_rule_set_version", "settlement_line", "employment_period" TO dmhr_platform;
GRANT SELECT, UPDATE ("statement_file_id") ON "final_settlement" TO dmhr_platform;
