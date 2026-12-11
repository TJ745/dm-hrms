-- CreateEnum
CREATE TYPE "loan_kind" AS ENUM ('loan', 'advance');

-- CreateEnum
CREATE TYPE "loan_cap_policy" AS ENUM ('block', 'allow_with_consent');

-- CreateEnum
CREATE TYPE "loan_status" AS ENUM ('requested', 'approved', 'rejected', 'cancelled', 'active', 'settled');

-- CreateEnum
CREATE TYPE "loan_installment_status" AS ENUM ('due', 'deducted', 'settled');

-- CreateEnum
CREATE TYPE "loan_change_kind" AS ENUM ('defer', 'settle');

-- CreateEnum
CREATE TYPE "loan_change_status" AS ENUM ('pending', 'approved', 'rejected', 'cancelled');

-- CreateEnum
CREATE TYPE "pay_component_kind" AS ENUM ('earning', 'deduction');

-- CreateEnum
CREATE TYPE "pay_component_nature" AS ENUM ('fixed', 'variable');

-- CreateEnum
CREATE TYPE "structure_line_calc" AS ENUM ('amount', 'percent');

-- CreateEnum
CREATE TYPE "payroll_run_type" AS ENUM ('regular', 'off_cycle', 'reversal');

-- CreateEnum
CREATE TYPE "payroll_run_status" AS ENUM ('draft', 'calculating', 'calculated', 'in_review', 'approved', 'locked', 'paid', 'stale', 'reversed');

-- CreateEnum
CREATE TYPE "payslip_line_type" AS ENUM ('earning', 'deduction', 'employer_cost');

-- CreateEnum
CREATE TYPE "payroll_input_source" AS ENUM ('manual', 'import');

-- CreateEnum
CREATE TYPE "payroll_adjustment_status" AS ENUM ('pending', 'approved', 'rejected', 'cancelled', 'applied');

-- CreateEnum
CREATE TYPE "si_nationality_group" AS ENUM ('saudi', 'non_saudi', 'any');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "file_purpose" ADD VALUE 'payslip';
ALTER TYPE "file_purpose" ADD VALUE 'loan_consent';
ALTER TYPE "file_purpose" ADD VALUE 'payroll_import';

-- AlterTable
ALTER TABLE "employee" ADD COLUMN     "si_exempt" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "loan_type" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "kind" "loan_kind" NOT NULL,
    "name_ar" TEXT NOT NULL,
    "name_en" TEXT NOT NULL,
    "max_amount" DECIMAL(19,4),
    "max_salary_multiple" DECIMAL(6,2),
    "max_installments" SMALLINT NOT NULL,
    "min_service_months" SMALLINT NOT NULL DEFAULT 0,
    "max_concurrent" SMALLINT NOT NULL DEFAULT 1,
    "cap_policy" "loan_cap_policy" NOT NULL DEFAULT 'block',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "loan_type_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loan" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "loan_type_id" UUID NOT NULL,
    "principal" DECIMAL(19,4) NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'SAR',
    "installment_count" SMALLINT NOT NULL,
    "first_period" CHAR(7) NOT NULL,
    "over_cap" BOOLEAN NOT NULL DEFAULT false,
    "consent_file_id" UUID,
    "reason" TEXT,
    "status" "loan_status" NOT NULL DEFAULT 'requested',
    "workflow_instance_id" UUID,
    "requested_by" UUID,
    "decided_at" TIMESTAMPTZ,
    "disbursed_at" TIMESTAMPTZ,
    "disbursed_by" UUID,
    "disbursement_reference" TEXT,
    "settled_at" TIMESTAMPTZ,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "loan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loan_schedule_version" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "loan_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,

    CONSTRAINT "loan_schedule_version_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loan_installment" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "loan_id" UUID NOT NULL,
    "schedule_version_id" UUID NOT NULL,
    "seq" SMALLINT NOT NULL,
    "period" CHAR(7) NOT NULL,
    "amount" DECIMAL(19,4) NOT NULL,
    "status" "loan_installment_status" NOT NULL DEFAULT 'due',
    "deducted_run_employee_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "loan_installment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loan_repayment" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "loan_id" UUID NOT NULL,
    "amount" DECIMAL(19,4) NOT NULL,
    "paid_on" DATE NOT NULL,
    "reference" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,

    CONSTRAINT "loan_repayment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loan_schedule_change" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "loan_id" UUID NOT NULL,
    "kind" "loan_change_kind" NOT NULL,
    "reason" TEXT NOT NULL,
    "reference" TEXT,
    "status" "loan_change_status" NOT NULL DEFAULT 'pending',
    "workflow_instance_id" UUID,
    "requested_by" UUID,
    "decided_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "loan_schedule_change_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "salary_component" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "preset_code" TEXT,
    "name_ar" TEXT NOT NULL,
    "name_en" TEXT NOT NULL,
    "kind" "pay_component_kind" NOT NULL,
    "nature" "pay_component_nature" NOT NULL,
    "in_basic" BOOLEAN NOT NULL DEFAULT false,
    "in_fixed_gross" BOOLEAN NOT NULL DEFAULT false,
    "in_contributory" BOOLEAN NOT NULL DEFAULT false,
    "in_eos" BOOLEAN NOT NULL DEFAULT false,
    "in_encashment" BOOLEAN NOT NULL DEFAULT false,
    "in_loan_cap" BOOLEAN NOT NULL DEFAULT false,
    "prorate" BOOLEAN NOT NULL DEFAULT true,
    "payslip_order" INTEGER NOT NULL DEFAULT 100,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "salary_component_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "salary_structure" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name_ar" TEXT NOT NULL,
    "name_en" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "salary_structure_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "salary_structure_line" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "structure_id" UUID NOT NULL,
    "component_id" UUID NOT NULL,
    "calc" "structure_line_calc" NOT NULL,
    "percent" DECIMAL(9,6),
    "of_component_id" UUID,
    "position" INTEGER NOT NULL,

    CONSTRAINT "salary_structure_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_salary" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "effective_from" DATE NOT NULL,
    "effective_to" DATE,
    "structure_id" UUID,
    "currency" CHAR(3) NOT NULL DEFAULT 'SAR',
    "reason" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,

    CONSTRAINT "employee_salary_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_salary_line" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "salary_id" UUID NOT NULL,
    "component_id" UUID NOT NULL,
    "amount" DECIMAL(19,4) NOT NULL,

    CONSTRAINT "employee_salary_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_period" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "year" SMALLINT NOT NULL,
    "month" SMALLINT NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payroll_period_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_input" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "period_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "component_id" UUID NOT NULL,
    "run_id" UUID,
    "amount" DECIMAL(19,4) NOT NULL,
    "note" TEXT,
    "source" "payroll_input_source" NOT NULL DEFAULT 'manual',
    "import_batch_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,

    CONSTRAINT "payroll_input_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_run" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "period_id" UUID NOT NULL,
    "type" "payroll_run_type" NOT NULL,
    "reverses_run_id" UUID,
    "replaces_run_id" UUID,
    "status" "payroll_run_status" NOT NULL DEFAULT 'draft',
    "calc_version" INTEGER NOT NULL DEFAULT 0,
    "progress_done" INTEGER NOT NULL DEFAULT 0,
    "progress_total" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "fingerprint" TEXT,
    "rules_snapshot" JSONB,
    "employee_count" INTEGER NOT NULL DEFAULT 0,
    "total_gross" DECIMAL(19,4) NOT NULL DEFAULT 0,
    "total_deductions" DECIMAL(19,4) NOT NULL DEFAULT 0,
    "total_net" DECIMAL(19,4) NOT NULL DEFAULT 0,
    "total_employer_cost" DECIMAL(19,4) NOT NULL DEFAULT 0,
    "note" TEXT,
    "workflow_instance_id" UUID,
    "calculated_at" TIMESTAMPTZ,
    "submitted_at" TIMESTAMPTZ,
    "approved_at" TIMESTAMPTZ,
    "locked_at" TIMESTAMPTZ,
    "locked_by" UUID,
    "paid_at" TIMESTAMPTZ,
    "paid_by" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "created_by" UUID,

    CONSTRAINT "payroll_run_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_run_employee" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "calc_version" INTEGER NOT NULL,
    "branch_id" UUID,
    "department_id" UUID,
    "employee_number" TEXT NOT NULL,
    "name_ar" TEXT NOT NULL,
    "name_en" TEXT NOT NULL,
    "gross" DECIMAL(19,4) NOT NULL,
    "total_deductions" DECIMAL(19,4) NOT NULL,
    "net" DECIMAL(19,4) NOT NULL,
    "employer_cost" DECIMAL(19,4) NOT NULL,
    "flags" JSONB NOT NULL DEFAULT '{}',
    "override_reason" TEXT,
    "inputs_snapshot" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payroll_run_employee_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payslip_line" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "run_employee_id" UUID NOT NULL,
    "component_id" UUID,
    "line_type" "payslip_line_type" NOT NULL,
    "code" TEXT NOT NULL,
    "label_ar" TEXT NOT NULL,
    "label_en" TEXT NOT NULL,
    "quantity" DECIMAL(12,4),
    "rate" DECIMAL(19,6),
    "amount" DECIMAL(19,4) NOT NULL,
    "trace" JSONB NOT NULL DEFAULT '{}',
    "position" INTEGER NOT NULL,

    CONSTRAINT "payslip_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payslip" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "run_employee_id" UUID NOT NULL,
    "file_id" UUID,
    "published_at" TIMESTAMPTZ,
    "first_viewed_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payslip_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_adjustment" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "component_id" UUID NOT NULL,
    "target_period_id" UUID NOT NULL,
    "origin_run_id" UUID,
    "amount" DECIMAL(19,4) NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "payroll_adjustment_status" NOT NULL DEFAULT 'pending',
    "workflow_instance_id" UUID,
    "requested_by" UUID,
    "decided_at" TIMESTAMPTZ,
    "applied_run_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "payroll_adjustment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "si_scheme" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "name_ar" TEXT NOT NULL,
    "name_en" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "si_scheme_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "si_scheme_version" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "scheme_id" UUID NOT NULL,
    "effective_from" DATE NOT NULL,
    "ceiling" DECIMAL(19,4) NOT NULL,
    "floor" DECIMAL(19,4) NOT NULL,
    "prorate" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,

    CONSTRAINT "si_scheme_version_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "si_rate" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "scheme_id" UUID NOT NULL,
    "branch_code" TEXT NOT NULL,
    "nationality_group" "si_nationality_group" NOT NULL,
    "cohort_from" DATE,
    "cohort_to" DATE,
    "employee_rate" DECIMAL(9,6) NOT NULL,
    "employer_rate" DECIMAL(9,6) NOT NULL,
    "effective_from" DATE NOT NULL,
    "effective_to" DATE,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,

    CONSTRAINT "si_rate_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "loan_type_tenant_id_id_key" ON "loan_type"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "loan_type_tenant_id_company_id_code_key" ON "loan_type"("tenant_id", "company_id", "code");

-- CreateIndex
CREATE INDEX "loan_tenant_id_employee_id_idx" ON "loan"("tenant_id", "employee_id");

-- CreateIndex
CREATE UNIQUE INDEX "loan_tenant_id_id_key" ON "loan"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "loan_schedule_version_tenant_id_id_key" ON "loan_schedule_version"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "loan_schedule_version_tenant_id_loan_id_version_key" ON "loan_schedule_version"("tenant_id", "loan_id", "version");

-- CreateIndex
CREATE INDEX "loan_installment_tenant_id_period_idx" ON "loan_installment"("tenant_id", "period");

-- CreateIndex
CREATE UNIQUE INDEX "loan_installment_tenant_id_id_key" ON "loan_installment"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "loan_installment_tenant_id_schedule_version_id_seq_key" ON "loan_installment"("tenant_id", "schedule_version_id", "seq");

-- CreateIndex
CREATE UNIQUE INDEX "loan_repayment_tenant_id_id_key" ON "loan_repayment"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "loan_schedule_change_tenant_id_id_key" ON "loan_schedule_change"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "salary_component_tenant_id_id_key" ON "salary_component"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "salary_structure_line_tenant_id_id_key" ON "salary_structure_line"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "employee_salary_line_tenant_id_id_key" ON "employee_salary_line"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "si_scheme_version_tenant_id_id_key" ON "si_scheme_version"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "salary_component_tenant_id_company_id_id_key" ON "salary_component"("tenant_id", "company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "salary_component_tenant_id_company_id_code_key" ON "salary_component"("tenant_id", "company_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "salary_structure_tenant_id_id_key" ON "salary_structure"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "salary_structure_tenant_id_company_id_code_key" ON "salary_structure"("tenant_id", "company_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "salary_structure_line_tenant_id_structure_id_component_id_key" ON "salary_structure_line"("tenant_id", "structure_id", "component_id");

-- CreateIndex
CREATE INDEX "employee_salary_tenant_id_employee_id_effective_from_idx" ON "employee_salary"("tenant_id", "employee_id", "effective_from");

-- CreateIndex
CREATE UNIQUE INDEX "employee_salary_tenant_id_id_key" ON "employee_salary"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "employee_salary_line_tenant_id_salary_id_component_id_key" ON "employee_salary_line"("tenant_id", "salary_id", "component_id");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_period_tenant_id_id_key" ON "payroll_period"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_period_tenant_id_company_id_year_month_key" ON "payroll_period"("tenant_id", "company_id", "year", "month");

-- CreateIndex
CREATE INDEX "payroll_input_tenant_id_period_id_idx" ON "payroll_input"("tenant_id", "period_id");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_input_tenant_id_id_key" ON "payroll_input"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "payroll_run_tenant_id_company_id_period_id_idx" ON "payroll_run"("tenant_id", "company_id", "period_id");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_run_tenant_id_id_key" ON "payroll_run"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_run_employee_tenant_id_id_key" ON "payroll_run_employee"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_run_employee_tenant_id_run_id_employee_id_calc_vers_key" ON "payroll_run_employee"("tenant_id", "run_id", "employee_id", "calc_version");

-- CreateIndex
CREATE INDEX "payslip_line_tenant_id_run_employee_id_idx" ON "payslip_line"("tenant_id", "run_employee_id");

-- CreateIndex
CREATE UNIQUE INDEX "payslip_line_tenant_id_id_key" ON "payslip_line"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "payslip_tenant_id_id_key" ON "payslip"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "payslip_tenant_id_run_id_employee_id_key" ON "payslip"("tenant_id", "run_id", "employee_id");

-- CreateIndex
CREATE INDEX "payroll_adjustment_tenant_id_target_period_id_idx" ON "payroll_adjustment"("tenant_id", "target_period_id");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_adjustment_tenant_id_id_key" ON "payroll_adjustment"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "si_scheme_tenant_id_id_key" ON "si_scheme"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "si_scheme_tenant_id_company_id_key" ON "si_scheme"("tenant_id", "company_id");

-- CreateIndex
CREATE UNIQUE INDEX "si_scheme_version_tenant_id_scheme_id_effective_from_key" ON "si_scheme_version"("tenant_id", "scheme_id", "effective_from");

-- CreateIndex
CREATE INDEX "si_rate_tenant_id_scheme_id_idx" ON "si_rate"("tenant_id", "scheme_id");

-- CreateIndex
CREATE UNIQUE INDEX "si_rate_tenant_id_id_key" ON "si_rate"("tenant_id", "id");

-- AddForeignKey
ALTER TABLE "loan_type" ADD CONSTRAINT "loan_type_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loan_type" ADD CONSTRAINT "loan_type_tenant_id_company_id_fkey" FOREIGN KEY ("tenant_id", "company_id") REFERENCES "company"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loan" ADD CONSTRAINT "loan_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loan" ADD CONSTRAINT "loan_tenant_id_employee_id_fkey" FOREIGN KEY ("tenant_id", "employee_id") REFERENCES "employee"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loan" ADD CONSTRAINT "loan_tenant_id_loan_type_id_fkey" FOREIGN KEY ("tenant_id", "loan_type_id") REFERENCES "loan_type"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loan" ADD CONSTRAINT "loan_tenant_id_consent_file_id_fkey" FOREIGN KEY ("tenant_id", "consent_file_id") REFERENCES "file_object"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loan_schedule_version" ADD CONSTRAINT "loan_schedule_version_tenant_id_loan_id_fkey" FOREIGN KEY ("tenant_id", "loan_id") REFERENCES "loan"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loan_installment" ADD CONSTRAINT "loan_installment_tenant_id_loan_id_fkey" FOREIGN KEY ("tenant_id", "loan_id") REFERENCES "loan"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loan_installment" ADD CONSTRAINT "loan_installment_tenant_id_schedule_version_id_fkey" FOREIGN KEY ("tenant_id", "schedule_version_id") REFERENCES "loan_schedule_version"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loan_repayment" ADD CONSTRAINT "loan_repayment_tenant_id_loan_id_fkey" FOREIGN KEY ("tenant_id", "loan_id") REFERENCES "loan"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loan_schedule_change" ADD CONSTRAINT "loan_schedule_change_tenant_id_loan_id_fkey" FOREIGN KEY ("tenant_id", "loan_id") REFERENCES "loan"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "salary_component" ADD CONSTRAINT "salary_component_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "salary_component" ADD CONSTRAINT "salary_component_tenant_id_company_id_fkey" FOREIGN KEY ("tenant_id", "company_id") REFERENCES "company"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "salary_structure" ADD CONSTRAINT "salary_structure_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "salary_structure" ADD CONSTRAINT "salary_structure_tenant_id_company_id_fkey" FOREIGN KEY ("tenant_id", "company_id") REFERENCES "company"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "salary_structure_line" ADD CONSTRAINT "salary_structure_line_tenant_id_structure_id_fkey" FOREIGN KEY ("tenant_id", "structure_id") REFERENCES "salary_structure"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_salary" ADD CONSTRAINT "employee_salary_tenant_id_employee_id_fkey" FOREIGN KEY ("tenant_id", "employee_id") REFERENCES "employee"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_salary_line" ADD CONSTRAINT "employee_salary_line_tenant_id_salary_id_fkey" FOREIGN KEY ("tenant_id", "salary_id") REFERENCES "employee_salary"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_period" ADD CONSTRAINT "payroll_period_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_period" ADD CONSTRAINT "payroll_period_tenant_id_company_id_fkey" FOREIGN KEY ("tenant_id", "company_id") REFERENCES "company"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_input" ADD CONSTRAINT "payroll_input_tenant_id_period_id_fkey" FOREIGN KEY ("tenant_id", "period_id") REFERENCES "payroll_period"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_run" ADD CONSTRAINT "payroll_run_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_run" ADD CONSTRAINT "payroll_run_tenant_id_company_id_fkey" FOREIGN KEY ("tenant_id", "company_id") REFERENCES "company"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_run" ADD CONSTRAINT "payroll_run_tenant_id_period_id_fkey" FOREIGN KEY ("tenant_id", "period_id") REFERENCES "payroll_period"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_run_employee" ADD CONSTRAINT "payroll_run_employee_tenant_id_run_id_fkey" FOREIGN KEY ("tenant_id", "run_id") REFERENCES "payroll_run"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_run_employee" ADD CONSTRAINT "payroll_run_employee_tenant_id_employee_id_fkey" FOREIGN KEY ("tenant_id", "employee_id") REFERENCES "employee"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payslip_line" ADD CONSTRAINT "payslip_line_tenant_id_run_employee_id_fkey" FOREIGN KEY ("tenant_id", "run_employee_id") REFERENCES "payroll_run_employee"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payslip" ADD CONSTRAINT "payslip_tenant_id_run_id_fkey" FOREIGN KEY ("tenant_id", "run_id") REFERENCES "payroll_run"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payslip" ADD CONSTRAINT "payslip_tenant_id_employee_id_fkey" FOREIGN KEY ("tenant_id", "employee_id") REFERENCES "employee"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payslip" ADD CONSTRAINT "payslip_tenant_id_file_id_fkey" FOREIGN KEY ("tenant_id", "file_id") REFERENCES "file_object"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_adjustment" ADD CONSTRAINT "payroll_adjustment_tenant_id_employee_id_fkey" FOREIGN KEY ("tenant_id", "employee_id") REFERENCES "employee"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "si_scheme" ADD CONSTRAINT "si_scheme_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "si_scheme" ADD CONSTRAINT "si_scheme_tenant_id_company_id_fkey" FOREIGN KEY ("tenant_id", "company_id") REFERENCES "company"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "si_scheme_version" ADD CONSTRAINT "si_scheme_version_tenant_id_scheme_id_fkey" FOREIGN KEY ("tenant_id", "scheme_id") REFERENCES "si_scheme"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "si_rate" ADD CONSTRAINT "si_rate_tenant_id_scheme_id_fkey" FOREIGN KEY ("tenant_id", "scheme_id") REFERENCES "si_scheme"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loan_installment" ADD CONSTRAINT "loan_installment_tenant_id_deducted_run_employee_id_fkey" FOREIGN KEY ("tenant_id", "deducted_run_employee_id") REFERENCES "payroll_run_employee"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_input" ADD CONSTRAINT "payroll_input_tenant_id_employee_id_fkey" FOREIGN KEY ("tenant_id", "employee_id") REFERENCES "employee"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_input" ADD CONSTRAINT "payroll_input_tenant_id_component_id_fkey" FOREIGN KEY ("tenant_id", "component_id") REFERENCES "salary_component"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_input" ADD CONSTRAINT "payroll_input_tenant_id_run_id_fkey" FOREIGN KEY ("tenant_id", "run_id") REFERENCES "payroll_run"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_run" ADD CONSTRAINT "payroll_run_tenant_id_reverses_run_id_fkey" FOREIGN KEY ("tenant_id", "reverses_run_id") REFERENCES "payroll_run"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_run" ADD CONSTRAINT "payroll_run_tenant_id_replaces_run_id_fkey" FOREIGN KEY ("tenant_id", "replaces_run_id") REFERENCES "payroll_run"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payslip" ADD CONSTRAINT "payslip_tenant_id_run_employee_id_fkey" FOREIGN KEY ("tenant_id", "run_employee_id") REFERENCES "payroll_run_employee"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_adjustment" ADD CONSTRAINT "payroll_adjustment_tenant_id_component_id_fkey" FOREIGN KEY ("tenant_id", "component_id") REFERENCES "salary_component"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_adjustment" ADD CONSTRAINT "payroll_adjustment_tenant_id_target_period_id_fkey" FOREIGN KEY ("tenant_id", "target_period_id") REFERENCES "payroll_period"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_adjustment" ADD CONSTRAINT "payroll_adjustment_tenant_id_origin_run_id_fkey" FOREIGN KEY ("tenant_id", "origin_run_id") REFERENCES "payroll_run"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_adjustment" ADD CONSTRAINT "payroll_adjustment_tenant_id_applied_run_id_fkey" FOREIGN KEY ("tenant_id", "applied_run_id") REFERENCES "payroll_run"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ==========================================================================================
-- Hand-written below: CHECKs, exclusion constraints, immutability guards, row-level security,
-- grants and the payroll presets for companies that already exist.
-- ==========================================================================================

-- CHECK constraints --------------------------------------------------------------------------
ALTER TABLE "salary_component"
  ADD CONSTRAINT "salary_component_code_check" CHECK ("code" ~ '^[A-Z0-9][A-Z0-9_-]{0,19}$'),
  -- Wage-base flags describe fixed earnings only (CALCULATIONS §1.2).
  ADD CONSTRAINT "salary_component_flags_check" CHECK (
    ("kind" = 'earning' AND "nature" = 'fixed')
    OR NOT ("in_basic" OR "in_fixed_gross" OR "in_contributory" OR "in_eos" OR "in_encashment" OR "in_loan_cap")),
  ADD CONSTRAINT "salary_component_order_check" CHECK ("payslip_order" BETWEEN 0 AND 999);
ALTER TABLE "salary_structure"
  ADD CONSTRAINT "salary_structure_code_check" CHECK ("code" ~ '^[A-Z0-9][A-Z0-9_-]{0,19}$');
ALTER TABLE "salary_structure_line"
  ADD CONSTRAINT "salary_structure_line_calc_check" CHECK (
    ("calc" = 'amount' AND "percent" IS NULL AND "of_component_id" IS NULL)
    OR ("calc" = 'percent' AND "percent" > 0 AND "percent" <= 1000 AND "of_component_id" IS NOT NULL
        AND "of_component_id" <> "component_id"));
ALTER TABLE "employee_salary"
  ADD CONSTRAINT "employee_salary_dates_check" CHECK ("effective_to" IS NULL OR "effective_to" > "effective_from"),
  ADD CONSTRAINT "employee_salary_reason_check" CHECK (length(btrim("reason")) BETWEEN 1 AND 500),
  -- One salary per employee on any date (DATABASE §3.11).
  ADD CONSTRAINT "employee_salary_no_overlap" EXCLUDE USING gist (
    "tenant_id" WITH =, "employee_id" WITH =,
    daterange("effective_from", "effective_to", '[)') WITH &&);
ALTER TABLE "employee_salary_line"
  ADD CONSTRAINT "employee_salary_line_amount_check" CHECK ("amount" >= 0);
ALTER TABLE "payroll_period"
  ADD CONSTRAINT "payroll_period_month_check" CHECK ("month" BETWEEN 1 AND 12 AND "year" BETWEEN 2000 AND 2100 AND "end_date" >= "start_date");
ALTER TABLE "payroll_input"
  ADD CONSTRAINT "payroll_input_amount_check" CHECK ("amount" > 0),
  ADD CONSTRAINT "payroll_input_note_check" CHECK ("note" IS NULL OR length("note") <= 500);
ALTER TABLE "payroll_run"
  ADD CONSTRAINT "payroll_run_type_check" CHECK (("type" = 'reversal') = ("reverses_run_id" IS NOT NULL)),
  ADD CONSTRAINT "payroll_run_progress_check" CHECK ("progress_done" >= 0 AND "progress_total" >= 0);
-- Only one open (not reversed) regular run per company and period (MODULES J business rules).
CREATE UNIQUE INDEX "payroll_run_one_regular" ON "payroll_run" ("tenant_id", "period_id")
  WHERE "type" = 'regular' AND "status" <> 'reversed';
-- A run is reversed once.
CREATE UNIQUE INDEX "payroll_run_one_reversal" ON "payroll_run" ("tenant_id", "reverses_run_id")
  WHERE "reverses_run_id" IS NOT NULL;
ALTER TABLE "payroll_run_employee"
  ADD CONSTRAINT "payroll_run_employee_override_check" CHECK ("override_reason" IS NULL OR length(btrim("override_reason")) BETWEEN 1 AND 500);
ALTER TABLE "payslip_line"
  ADD CONSTRAINT "payslip_line_amount_check" CHECK ("amount" >= 0 OR "code" LIKE 'REV:%');
ALTER TABLE "payroll_adjustment"
  ADD CONSTRAINT "payroll_adjustment_amount_check" CHECK ("amount" > 0),
  ADD CONSTRAINT "payroll_adjustment_reason_check" CHECK (length(btrim("reason")) BETWEEN 1 AND 500),
  ADD CONSTRAINT "payroll_adjustment_decided_check" CHECK ("status" = 'pending' OR "decided_at" IS NOT NULL);
ALTER TABLE "si_scheme_version"
  ADD CONSTRAINT "si_scheme_version_check" CHECK ("floor" >= 0 AND "ceiling" > "floor");
ALTER TABLE "si_rate"
  ADD CONSTRAINT "si_rate_check" CHECK (
    "employee_rate" BETWEEN 0 AND 100 AND "employer_rate" BETWEEN 0 AND 100
    AND ("effective_to" IS NULL OR "effective_to" > "effective_from")
    AND ("cohort_from" IS NULL OR "cohort_to" IS NULL OR "cohort_to" > "cohort_from")
    AND "branch_code" ~ '^[a-z][a-z0-9_]{0,39}$');
ALTER TABLE "loan_type"
  ADD CONSTRAINT "loan_type_code_check" CHECK ("code" ~ '^[A-Z0-9][A-Z0-9_-]{0,19}$'),
  ADD CONSTRAINT "loan_type_rules_check" CHECK (
    "max_installments" BETWEEN 1 AND 120 AND "min_service_months" BETWEEN 0 AND 600 AND "max_concurrent" BETWEEN 1 AND 10
    AND ("max_amount" IS NULL OR "max_amount" > 0) AND ("max_salary_multiple" IS NULL OR "max_salary_multiple" > 0));
ALTER TABLE "loan"
  ADD CONSTRAINT "loan_amount_check" CHECK ("principal" > 0 AND "installment_count" BETWEEN 1 AND 120),
  ADD CONSTRAINT "loan_period_check" CHECK ("first_period" ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  ADD CONSTRAINT "loan_reason_check" CHECK ("reason" IS NULL OR length("reason") <= 500),
  ADD CONSTRAINT "loan_consent_check" CHECK (NOT "over_cap" OR "consent_file_id" IS NOT NULL);
ALTER TABLE "loan_installment"
  ADD CONSTRAINT "loan_installment_check" CHECK ("amount" > 0 AND "seq" >= 1 AND "period" ~ '^\d{4}-(0[1-9]|1[0-2])$');
-- Exactly one active schedule per loan (DATABASE §3.12).
CREATE UNIQUE INDEX "loan_schedule_version_active" ON "loan_schedule_version" ("tenant_id", "loan_id") WHERE "active";
ALTER TABLE "loan_repayment"
  ADD CONSTRAINT "loan_repayment_amount_check" CHECK ("amount" > 0);
ALTER TABLE "loan_schedule_change"
  ADD CONSTRAINT "loan_schedule_change_reason_check" CHECK (length(btrim("reason")) BETWEEN 1 AND 500);
CREATE UNIQUE INDEX "loan_schedule_change_one_pending" ON "loan_schedule_change" ("tenant_id", "loan_id") WHERE "status" = 'pending';

-- Immutability (CALCULATIONS §7.2, MODULES J AC2) ------------------------------------------
-- A locked run can't change, whoever asks: the application refuses first, these triggers
-- refuse SQL through the application's roles. A locked run may only be marked paid, and a
-- locked or paid run only marked reversed (by its reversal's lock).

CREATE FUNCTION payroll_run_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'payroll runs cannot be deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."status" IN ('locked', 'paid', 'reversed') THEN
    IF OLD."status" = 'reversed'
       OR NOT ((OLD."status" = 'locked' AND NEW."status" IN ('paid', 'reversed'))
               OR (OLD."status" = 'paid' AND NEW."status" = 'reversed'))
       OR (to_jsonb(NEW) - ARRAY['status', 'paid_at', 'paid_by', 'version', 'updated_at'])
          IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'paid_at', 'paid_by', 'version', 'updated_at']) THEN
      RAISE EXCEPTION 'a locked payroll run cannot be changed' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "payroll_run_guard" BEFORE UPDATE OR DELETE ON "payroll_run"
  FOR EACH ROW EXECUTE FUNCTION payroll_run_guard();

-- Results of a locked run: nothing added, changed or removed.
CREATE FUNCTION payroll_result_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE run_status text;
BEGIN
  IF TG_TABLE_NAME = 'payroll_run_employee' THEN
    SELECT r."status" INTO run_status FROM "payroll_run" r
      WHERE r."tenant_id" = COALESCE(NEW."tenant_id", OLD."tenant_id") AND r."id" = COALESCE(NEW."run_id", OLD."run_id");
  ELSE
    SELECT r."status" INTO run_status FROM "payroll_run_employee" e
      JOIN "payroll_run" r ON r."tenant_id" = e."tenant_id" AND r."id" = e."run_id"
      WHERE e."tenant_id" = COALESCE(NEW."tenant_id", OLD."tenant_id") AND e."id" = COALESCE(NEW."run_employee_id", OLD."run_employee_id");
  END IF;
  IF run_status IN ('approved', 'locked', 'paid', 'reversed') THEN
    RAISE EXCEPTION 'the results of an approved or locked payroll run cannot be changed' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "payroll_run_employee_guard" BEFORE INSERT OR UPDATE OR DELETE ON "payroll_run_employee"
  FOR EACH ROW EXECUTE FUNCTION payroll_result_guard();
CREATE TRIGGER "payslip_line_guard" BEFORE INSERT OR UPDATE OR DELETE ON "payslip_line"
  FOR EACH ROW EXECUTE FUNCTION payroll_result_guard();

-- A payslip only gains its PDF, its publication and its first view, once each.
CREATE FUNCTION payslip_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'payslips cannot be deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF (OLD."file_id" IS NOT NULL AND NEW."file_id" IS DISTINCT FROM OLD."file_id")
     OR (OLD."published_at" IS NOT NULL AND NEW."published_at" IS DISTINCT FROM OLD."published_at")
     OR (OLD."first_viewed_at" IS NOT NULL AND NEW."first_viewed_at" IS DISTINCT FROM OLD."first_viewed_at")
     OR (to_jsonb(NEW) - ARRAY['file_id', 'published_at', 'first_viewed_at'])
        IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['file_id', 'published_at', 'first_viewed_at']) THEN
    RAISE EXCEPTION 'a payslip cannot be changed' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "payslip_guard" BEFORE UPDATE OR DELETE ON "payslip"
  FOR EACH ROW EXECUTE FUNCTION payslip_guard();

-- A deducted installment is never changed (MODULES K), unless the run that deducted it was
-- reversed: then it is due again, for the run that replaces it.
CREATE FUNCTION loan_installment_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE run_status text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'loan installments cannot be deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."status" = 'deducted' THEN
    SELECT r."status" INTO run_status FROM "payroll_run_employee" e
      JOIN "payroll_run" r ON r."tenant_id" = e."tenant_id" AND r."id" = e."run_id"
      WHERE e."tenant_id" = OLD."tenant_id" AND e."id" = OLD."deducted_run_employee_id";
    IF run_status IS DISTINCT FROM 'reversed' OR NEW."status" <> 'due' OR NEW."deducted_run_employee_id" IS NOT NULL
       OR NEW."amount" <> OLD."amount" OR NEW."period" <> OLD."period" THEN
      RAISE EXCEPTION 'a deducted loan installment cannot be changed' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF OLD."status" = 'settled' THEN
    RAISE EXCEPTION 'a settled loan installment cannot be changed' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "loan_installment_guard" BEFORE UPDATE OR DELETE ON "loan_installment"
  FOR EACH ROW EXECUTE FUNCTION loan_installment_guard();

-- Variable inputs of a period whose run is approved or locked can't be added or removed.
CREATE FUNCTION payroll_input_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r record; closed boolean;
BEGIN
  r := COALESCE(NEW, OLD);
  IF r."run_id" IS NULL THEN
    SELECT EXISTS (SELECT 1 FROM "payroll_run" x WHERE x."tenant_id" = r."tenant_id" AND x."period_id" = r."period_id"
                     AND x."type" = 'regular' AND x."status" IN ('approved', 'locked', 'paid')) INTO closed;
  ELSE
    SELECT EXISTS (SELECT 1 FROM "payroll_run" x WHERE x."tenant_id" = r."tenant_id" AND x."id" = r."run_id"
                     AND x."status" IN ('approved', 'locked', 'paid', 'reversed')) INTO closed;
  END IF;
  IF closed THEN
    RAISE EXCEPTION 'the inputs of an approved or locked payroll run cannot be changed' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "payroll_input_guard" BEFORE INSERT OR UPDATE OR DELETE ON "payroll_input"
  FOR EACH ROW EXECUTE FUNCTION payroll_input_guard();

-- Presets for companies that already exist ---------------------------------------------------
-- New companies get them when created: the salary components, the standard structure and
-- the Saudi social-insurance scheme (CALCULATIONS §1.2, §8.1; VERIFY rates with GOSI).

ALTER TABLE "company" NO FORCE ROW LEVEL SECURITY;

INSERT INTO "salary_component" (
  "tenant_id", "id", "company_id", "code", "preset_code", "name_ar", "name_en", "kind", "nature",
  "in_basic", "in_fixed_gross", "in_contributory", "in_eos", "in_encashment", "in_loan_cap", "prorate", "payslip_order", "updated_at")
SELECT c."tenant_id", gen_random_uuid(), c."id", p.code, p.code, p.name_ar, p.name_en, p.kind::pay_component_kind,
       p.nature::pay_component_nature, p.b, p.fg, p.co, p.eos, p.enc, p.lc, p.pr, p.ord, now()
FROM "company" c
CROSS JOIN (VALUES
  ('BASIC', 'الراتب الأساسي', 'Basic salary', 'earning', 'fixed', true, true, true, true, true, true, true, 10),
  ('HOUSING', 'بدل السكن', 'Housing allowance', 'earning', 'fixed', false, true, true, true, true, true, true, 20),
  ('TRANSPORT', 'بدل النقل', 'Transport allowance', 'earning', 'fixed', false, true, false, false, false, true, true, 30),
  ('OTHER_ALLOWANCE', 'بدلات أخرى', 'Other allowances', 'earning', 'fixed', false, true, false, false, false, true, true, 40),
  ('BONUS', 'مكافأة', 'Bonus', 'earning', 'variable', false, false, false, false, false, false, false, 60),
  ('COMMISSION', 'عمولة', 'Commission', 'earning', 'variable', false, false, false, false, false, false, false, 70),
  ('OTHER_EARNING', 'استحقاق آخر', 'Other earning', 'earning', 'variable', false, false, false, false, false, false, false, 80),
  ('FIXED_DEDUCTION', 'استقطاع ثابت', 'Fixed deduction', 'deduction', 'fixed', false, false, false, false, false, false, true, 110),
  ('OTHER_DEDUCTION', 'استقطاع آخر', 'Other deduction', 'deduction', 'variable', false, false, false, false, false, false, false, 120)
) AS p(code, name_ar, name_en, kind, nature, b, fg, co, eos, enc, lc, pr, ord)
WHERE NOT EXISTS (SELECT 1 FROM "salary_component" x WHERE x."tenant_id" = c."tenant_id" AND x."company_id" = c."id" AND x."code" = p.code);

INSERT INTO "salary_structure" ("tenant_id", "id", "company_id", "code", "name_ar", "name_en", "updated_at")
SELECT c."tenant_id", gen_random_uuid(), c."id", 'STANDARD', 'الهيكل القياسي', 'Standard structure', now()
FROM "company" c
WHERE NOT EXISTS (SELECT 1 FROM "salary_structure" s WHERE s."tenant_id" = c."tenant_id" AND s."company_id" = c."id" AND s."code" = 'STANDARD');

INSERT INTO "salary_structure_line" ("tenant_id", "id", "structure_id", "component_id", "calc", "percent", "of_component_id", "position")
SELECT s."tenant_id", gen_random_uuid(), s."id", comp."id", l.calc::structure_line_calc, l.pct, base."id", l.pos
FROM "salary_structure" s
CROSS JOIN (VALUES ('BASIC', 'amount', NULL::numeric, NULL, 1), ('HOUSING', 'percent', 25, 'BASIC', 2), ('TRANSPORT', 'percent', 10, 'BASIC', 3))
  AS l(code, calc, pct, of_code, pos)
JOIN "salary_component" comp ON comp."tenant_id" = s."tenant_id" AND comp."company_id" = s."company_id" AND comp."code" = l.code
LEFT JOIN "salary_component" base ON base."tenant_id" = s."tenant_id" AND base."company_id" = s."company_id" AND base."code" = l.of_code
WHERE s."code" = 'STANDARD'
  AND NOT EXISTS (SELECT 1 FROM "salary_structure_line" x WHERE x."tenant_id" = s."tenant_id" AND x."structure_id" = s."id");

INSERT INTO "si_scheme" ("tenant_id", "id", "company_id", "name_ar", "name_en")
SELECT c."tenant_id", gen_random_uuid(), c."id", 'التأمينات الاجتماعية (السعودية)', 'Social insurance (Saudi Arabia)'
FROM "company" c
WHERE NOT EXISTS (SELECT 1 FROM "si_scheme" s WHERE s."tenant_id" = c."tenant_id" AND s."company_id" = c."id");

INSERT INTO "si_scheme_version" ("tenant_id", "id", "scheme_id", "effective_from", "ceiling", "floor", "prorate")
SELECT s."tenant_id", gen_random_uuid(), s."id", DATE '2000-01-01', 45000, 1500, false
FROM "si_scheme" s
WHERE NOT EXISTS (SELECT 1 FROM "si_scheme_version" v WHERE v."tenant_id" = s."tenant_id" AND v."scheme_id" = s."id");

INSERT INTO "si_rate" ("tenant_id", "id", "scheme_id", "branch_code", "nationality_group", "cohort_from", "cohort_to",
                       "employee_rate", "employer_rate", "effective_from", "effective_to")
SELECT s."tenant_id", gen_random_uuid(), s."id", r.branch, r.grp::si_nationality_group, r.cf, r.ct, r.ee, r.er, r.ef, r.et
FROM "si_scheme" s
CROSS JOIN (VALUES
  ('annuities', 'saudi', NULL::date, DATE '2024-07-03', 9::numeric, 9::numeric, DATE '2000-01-01', NULL::date),
  ('annuities', 'saudi', DATE '2024-07-03', NULL, 9, 9, DATE '2000-01-01', DATE '2025-07-01'),
  ('annuities', 'saudi', DATE '2024-07-03', NULL, 9.5, 9.5, DATE '2025-07-01', DATE '2026-07-01'),
  ('annuities', 'saudi', DATE '2024-07-03', NULL, 10, 10, DATE '2026-07-01', DATE '2027-07-01'),
  ('annuities', 'saudi', DATE '2024-07-03', NULL, 10.5, 10.5, DATE '2027-07-01', DATE '2028-07-01'),
  ('annuities', 'saudi', DATE '2024-07-03', NULL, 11, 11, DATE '2028-07-01', NULL),
  ('saned', 'saudi', NULL, NULL, 0.75, 0.75, DATE '2000-01-01', NULL),
  ('occupational_hazards', 'any', NULL, NULL, 0, 2, DATE '2000-01-01', NULL)
) AS r(branch, grp, cf, ct, ee, er, ef, et)
WHERE NOT EXISTS (SELECT 1 FROM "si_rate" x WHERE x."tenant_id" = s."tenant_id" AND x."scheme_id" = s."id");

ALTER TABLE "company" FORCE ROW LEVEL SECURITY;

-- Row-level security ---------------------------------------------------------------------

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'salary_component', 'salary_structure', 'salary_structure_line', 'employee_salary', 'employee_salary_line',
    'payroll_period', 'payroll_input', 'payroll_run', 'payroll_run_employee', 'payslip_line', 'payslip',
    'payroll_adjustment', 'si_scheme', 'si_scheme_version', 'si_rate',
    'loan_type', 'loan', 'loan_schedule_version', 'loan_installment', 'loan_repayment', 'loan_schedule_change'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
  END LOOP;
END $$;

-- Grants: dmhr_app ----------------------------------------------------------------------
-- Components, structures, types and runs are deactivated or reversed, never deleted. Salary
-- records gain an end date only. Structure lines are replaced when a structure is edited;
-- variable inputs can be removed until their run is approved (trigger). A run's results are
-- inserted by each calculation and only the override reason changes afterwards.

GRANT SELECT, INSERT, UPDATE ON
  "salary_component", "salary_structure", "payroll_run", "payroll_adjustment", "si_scheme",
  "loan_type", "loan", "loan_schedule_version", "loan_schedule_change", "payslip"
  TO dmhr_app;
GRANT SELECT, INSERT, DELETE ON "salary_structure_line", "payroll_input" TO dmhr_app;
GRANT SELECT, INSERT ON
  "employee_salary_line", "payroll_period", "payslip_line", "si_scheme_version", "si_rate", "loan_repayment"
  TO dmhr_app;
GRANT SELECT, INSERT, UPDATE ON "loan_installment" TO dmhr_app;
GRANT SELECT, INSERT ON "employee_salary", "payroll_run_employee" TO dmhr_app;
GRANT UPDATE ("effective_to") ON "employee_salary" TO dmhr_app;
GRANT UPDATE ("override_reason") ON "payroll_run_employee" TO dmhr_app;
GRANT UPDATE ("effective_to") ON "si_rate" TO dmhr_app;

-- Grants: dmhr_platform ------------------------------------------------------------------
-- The payroll calculation and payslip PDFs run in the worker (ARCHITECTURE §3).
GRANT SELECT ON
  "salary_component", "salary_structure", "salary_structure_line", "employee_salary", "employee_salary_line",
  "payroll_period", "payroll_input", "payroll_adjustment", "si_scheme", "si_scheme_version", "si_rate",
  "loan_type", "loan", "loan_schedule_version", "loan_installment",
  "attendance_day", "overtime_record", "leave_request", "leave_request_day", "leave_type",
  "employee_bank_account", "company_setting_version", "department"
  TO dmhr_platform;
GRANT SELECT, UPDATE ON "payroll_run" TO dmhr_platform;
GRANT SELECT, INSERT ON "payroll_run_employee", "payslip_line" TO dmhr_platform;
GRANT SELECT, UPDATE ON "payslip" TO dmhr_platform;
GRANT SELECT, INSERT ON "file_object" TO dmhr_platform;
GRANT SELECT ON "company", "branch" TO dmhr_platform;
