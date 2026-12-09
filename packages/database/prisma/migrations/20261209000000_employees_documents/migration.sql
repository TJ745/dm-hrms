-- CreateEnum
CREATE TYPE "employee_status" AS ENUM ('pre_boarding', 'probation', 'active', 'on_notice', 'exited');

-- CreateEnum
CREATE TYPE "gender" AS ENUM ('male', 'female');

-- CreateEnum
CREATE TYPE "marital_status" AS ENUM ('single', 'married', 'divorced', 'widowed');

-- CreateEnum
CREATE TYPE "identity_type" AS ENUM ('national_id', 'iqama', 'passport', 'border_number', 'visa');

-- CreateEnum
CREATE TYPE "employment_type" AS ENUM ('full_time', 'part_time', 'temporary');

-- CreateEnum
CREATE TYPE "exit_type" AS ENUM ('resignation', 'termination', 'termination_art80', 'contract_expiry', 'mutual_agreement', 'death', 'disability', 'other');

-- CreateEnum
CREATE TYPE "contract_type" AS ENUM ('fixed_term', 'open_ended');

-- CreateEnum
CREATE TYPE "contract_status" AS ENUM ('active', 'renewed', 'ended');

-- CreateEnum
CREATE TYPE "employee_event_type" AS ENUM ('hire', 'confirmation', 'probation_extension', 'promotion', 'transfer', 'salary_change', 'resignation', 'termination', 'rehire', 'profile_change');

-- CreateEnum
CREATE TYPE "employee_event_status" AS ENUM ('draft', 'pending', 'approved', 'applied', 'rejected', 'cancelled');

-- CreateEnum
CREATE TYPE "document_sensitivity" AS ENUM ('normal', 'identity', 'confidential');

-- CreateEnum
CREATE TYPE "document_owner_type" AS ENUM ('employee', 'company');

-- CreateEnum
CREATE TYPE "import_status" AS ENUM ('validated', 'committed', 'failed');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "file_purpose" ADD VALUE 'employee_photo';
ALTER TYPE "file_purpose" ADD VALUE 'document';
ALTER TYPE "file_purpose" ADD VALUE 'employee_import';

-- AlterTable
ALTER TABLE "branch" ADD COLUMN     "manager_employee_id" UUID;

-- AlterTable
ALTER TABLE "department" ADD COLUMN     "head_employee_id" UUID;

-- AlterTable
ALTER TABLE "team" ADD COLUMN     "lead_employee_id" UUID;

-- CreateTable
CREATE TABLE "employee" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "employee_number" TEXT NOT NULL,
    "first_name_ar" TEXT NOT NULL,
    "father_name_ar" TEXT,
    "grandfather_name_ar" TEXT,
    "family_name_ar" TEXT NOT NULL,
    "first_name_en" TEXT NOT NULL,
    "father_name_en" TEXT,
    "grandfather_name_en" TEXT,
    "family_name_en" TEXT NOT NULL,
    "gender" "gender" NOT NULL,
    "birth_date" DATE,
    "marital_status" "marital_status",
    "nationality" CHAR(2) NOT NULL,
    "work_email" TEXT,
    "personal_email" TEXT,
    "mobile" TEXT,
    "address" JSONB NOT NULL DEFAULT '{}',
    "photo_file_id" UUID,
    "si_registered_on" DATE,
    "status" "employee_status" NOT NULL DEFAULT 'pre_boarding',
    "version" INTEGER NOT NULL DEFAULT 1,
    "deleted_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "employee_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_identity" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "type" "identity_type" NOT NULL,
    "number" TEXT NOT NULL,
    "issue_date" DATE,
    "expiry_date" DATE,
    "expiry_hijri" TEXT,
    "retired_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,

    CONSTRAINT "employee_identity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_bank_account" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "bank_name" TEXT NOT NULL,
    "iban" TEXT NOT NULL,
    "account_holder" TEXT NOT NULL,
    "effective_from" DATE NOT NULL,
    "effective_to" DATE,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,

    CONSTRAINT "employee_bank_account_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "emergency_contact" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "relationship" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "is_primary" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "emergency_contact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dependant" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "name_ar" TEXT NOT NULL,
    "name_en" TEXT NOT NULL,
    "relationship" TEXT NOT NULL,
    "birth_date" DATE,
    "identity_number" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "dependant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employment_period" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "hire_date" DATE NOT NULL,
    "probation_end_date" DATE,
    "notice_given_on" DATE,
    "last_working_day" DATE,
    "exit_date" DATE,
    "exit_type" "exit_type",
    "exit_reason" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "employment_period_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employment_record" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "period_id" UUID NOT NULL,
    "effective_from" DATE NOT NULL,
    "effective_to" DATE,
    "company_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "department_id" UUID NOT NULL,
    "team_id" UUID,
    "position_id" UUID,
    "designation_id" UUID,
    "grade_id" UUID,
    "employee_category_id" UUID,
    "manager_employee_id" UUID,
    "employment_type" "employment_type" NOT NULL DEFAULT 'full_time',
    "work_calendar_id" UUID,
    "event_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "employment_record_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "contract" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "period_id" UUID NOT NULL,
    "type" "contract_type" NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE,
    "probation_days" SMALLINT NOT NULL DEFAULT 90,
    "notice_days_employee" SMALLINT NOT NULL DEFAULT 30,
    "notice_days_employer" SMALLINT NOT NULL DEFAULT 60,
    "document_id" UUID,
    "status" "contract_status" NOT NULL DEFAULT 'active',
    "renewed_from_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "created_by" UUID,

    CONSTRAINT "contract_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_event" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "type" "employee_event_type" NOT NULL,
    "effective_date" DATE NOT NULL,
    "payload" JSONB NOT NULL,
    "schema_version" INTEGER NOT NULL DEFAULT 1,
    "note" TEXT,
    "status" "employee_event_status" NOT NULL DEFAULT 'draft',
    "workflow_instance_id" UUID,
    "requested_by" UUID,
    "applied_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "employee_event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "document_category" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name_ar" TEXT NOT NULL,
    "name_en" TEXT NOT NULL,
    "tracks_expiry" BOOLEAN NOT NULL DEFAULT false,
    "reminder_offsets" SMALLINT[],
    "sensitivity" "document_sensitivity" NOT NULL DEFAULT 'normal',
    "applies_to" "document_owner_type" NOT NULL DEFAULT 'employee',
    "preset_code" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "document_category_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "document" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "owner_type" "document_owner_type" NOT NULL,
    "employee_id" UUID,
    "company_id" UUID,
    "category_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "number" TEXT,
    "issue_date" DATE,
    "expiry_date" DATE,
    "expiry_hijri" TEXT,
    "current_version_id" UUID,
    "requested_at" TIMESTAMPTZ,
    "requested_by" UUID,
    "request_note" TEXT,
    "deleted_at" TIMESTAMPTZ,
    "deleted_reason" TEXT,
    "deleted_by" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "created_by" UUID,

    CONSTRAINT "document_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "document_version" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "document_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "file_id" UUID NOT NULL,
    "note" TEXT,
    "uploaded_by" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "document_version_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "document_reminder_log" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "document_id" UUID NOT NULL,
    "expiry_date" DATE NOT NULL,
    "offset_days" SMALLINT NOT NULL,
    "sent_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "document_reminder_log_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "import_batch" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "file_id" UUID NOT NULL,
    "status" "import_status" NOT NULL,
    "summary" JSONB NOT NULL DEFAULT '{}',
    "created_by" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "committed_at" TIMESTAMPTZ,

    CONSTRAINT "import_batch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "probation_reminder_log" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "period_id" UUID NOT NULL,
    "probation_end_date" DATE NOT NULL,
    "offset_days" SMALLINT NOT NULL,
    "sent_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "probation_reminder_log_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "employee_tenant_id_status_idx" ON "employee"("tenant_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "employee_tenant_id_id_key" ON "employee"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "employee_tenant_id_employee_number_key" ON "employee"("tenant_id", "employee_number");

-- CreateIndex
CREATE UNIQUE INDEX "employee_identity_tenant_id_id_key" ON "employee_identity"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "employee_identity_current_key" ON "employee_identity"("tenant_id", "employee_id", "type") WHERE (retired_at IS NULL);

-- CreateIndex
CREATE UNIQUE INDEX "employee_identity_number_key" ON "employee_identity"("tenant_id", "type", "number") WHERE (retired_at IS NULL);

-- CreateIndex
CREATE UNIQUE INDEX "employee_bank_account_tenant_id_id_key" ON "employee_bank_account"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "emergency_contact_tenant_id_id_key" ON "emergency_contact"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "dependant_tenant_id_id_key" ON "dependant"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "employment_period_tenant_id_id_key" ON "employment_period"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "employment_period_tenant_id_employee_id_id_key" ON "employment_period"("tenant_id", "employee_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "employment_period_open_key" ON "employment_period"("tenant_id", "employee_id") WHERE (exit_date IS NULL);

-- CreateIndex
CREATE INDEX "employment_record_tenant_id_employee_id_effective_from_idx" ON "employment_record"("tenant_id", "employee_id", "effective_from");

-- CreateIndex
CREATE INDEX "employment_record_tenant_id_company_id_effective_from_idx" ON "employment_record"("tenant_id", "company_id", "effective_from");

-- CreateIndex
CREATE INDEX "employment_record_tenant_id_manager_employee_id_idx" ON "employment_record"("tenant_id", "manager_employee_id");

-- CreateIndex
CREATE UNIQUE INDEX "employment_record_tenant_id_id_key" ON "employment_record"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "contract_tenant_id_id_key" ON "contract"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "contract_active_key" ON "contract"("tenant_id", "employee_id") WHERE (status = 'active');

-- CreateIndex
CREATE INDEX "employee_event_tenant_id_employee_id_effective_date_idx" ON "employee_event"("tenant_id", "employee_id", "effective_date");

-- CreateIndex
CREATE UNIQUE INDEX "employee_event_tenant_id_id_key" ON "employee_event"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "employee_event_pending_key" ON "employee_event"("tenant_id", "employee_id") WHERE (status = ANY (ARRAY['pending'::employee_event_status, 'approved'::employee_event_status]));

-- CreateIndex
CREATE UNIQUE INDEX "document_category_tenant_id_id_key" ON "document_category"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "document_category_tenant_id_code_key" ON "document_category"("tenant_id", "code");

-- CreateIndex
CREATE INDEX "document_tenant_id_employee_id_idx" ON "document"("tenant_id", "employee_id");

-- CreateIndex
CREATE INDEX "document_tenant_id_expiry_date_idx" ON "document"("tenant_id", "expiry_date");

-- CreateIndex
CREATE UNIQUE INDEX "document_tenant_id_id_key" ON "document"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "document_version_tenant_id_id_key" ON "document_version"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "document_version_tenant_id_document_id_version_key" ON "document_version"("tenant_id", "document_id", "version");

-- CreateIndex
CREATE UNIQUE INDEX "document_reminder_log_tenant_id_id_key" ON "document_reminder_log"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "document_reminder_log_tenant_id_document_id_expiry_date_off_key" ON "document_reminder_log"("tenant_id", "document_id", "expiry_date", "offset_days");

-- CreateIndex
CREATE UNIQUE INDEX "import_batch_tenant_id_id_key" ON "import_batch"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "branch_tenant_id_company_id_id_key" ON "branch"("tenant_id", "company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "team_tenant_id_department_id_id_key" ON "team"("tenant_id", "department_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "position_tenant_id_company_id_id_key" ON "position"("tenant_id", "company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "employee_category_tenant_id_company_id_id_key" ON "employee_category"("tenant_id", "company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "probation_reminder_log_tenant_id_id_key" ON "probation_reminder_log"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "probation_reminder_log_tenant_id_period_id_probation_end_da_key" ON "probation_reminder_log"("tenant_id", "period_id", "probation_end_date", "offset_days");

-- AddForeignKey
ALTER TABLE "employee" ADD CONSTRAINT "employee_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee" ADD CONSTRAINT "employee_tenant_id_photo_file_id_fkey" FOREIGN KEY ("tenant_id", "photo_file_id") REFERENCES "file_object"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_identity" ADD CONSTRAINT "employee_identity_tenant_id_employee_id_fkey" FOREIGN KEY ("tenant_id", "employee_id") REFERENCES "employee"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_bank_account" ADD CONSTRAINT "employee_bank_account_tenant_id_employee_id_fkey" FOREIGN KEY ("tenant_id", "employee_id") REFERENCES "employee"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "emergency_contact" ADD CONSTRAINT "emergency_contact_tenant_id_employee_id_fkey" FOREIGN KEY ("tenant_id", "employee_id") REFERENCES "employee"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dependant" ADD CONSTRAINT "dependant_tenant_id_employee_id_fkey" FOREIGN KEY ("tenant_id", "employee_id") REFERENCES "employee"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employment_period" ADD CONSTRAINT "employment_period_tenant_id_employee_id_fkey" FOREIGN KEY ("tenant_id", "employee_id") REFERENCES "employee"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employment_record" ADD CONSTRAINT "employment_record_tenant_id_employee_id_fkey" FOREIGN KEY ("tenant_id", "employee_id") REFERENCES "employee"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employment_record" ADD CONSTRAINT "employment_record_tenant_id_employee_id_period_id_fkey" FOREIGN KEY ("tenant_id", "employee_id", "period_id") REFERENCES "employment_period"("tenant_id", "employee_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employment_record" ADD CONSTRAINT "employment_record_tenant_id_company_id_fkey" FOREIGN KEY ("tenant_id", "company_id") REFERENCES "company"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employment_record" ADD CONSTRAINT "employment_record_tenant_id_company_id_branch_id_fkey" FOREIGN KEY ("tenant_id", "company_id", "branch_id") REFERENCES "branch"("tenant_id", "company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employment_record" ADD CONSTRAINT "employment_record_tenant_id_company_id_department_id_fkey" FOREIGN KEY ("tenant_id", "company_id", "department_id") REFERENCES "department"("tenant_id", "company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employment_record" ADD CONSTRAINT "employment_record_tenant_id_department_id_team_id_fkey" FOREIGN KEY ("tenant_id", "department_id", "team_id") REFERENCES "team"("tenant_id", "department_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employment_record" ADD CONSTRAINT "employment_record_tenant_id_company_id_position_id_fkey" FOREIGN KEY ("tenant_id", "company_id", "position_id") REFERENCES "position"("tenant_id", "company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employment_record" ADD CONSTRAINT "employment_record_tenant_id_company_id_designation_id_fkey" FOREIGN KEY ("tenant_id", "company_id", "designation_id") REFERENCES "designation"("tenant_id", "company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employment_record" ADD CONSTRAINT "employment_record_tenant_id_company_id_grade_id_fkey" FOREIGN KEY ("tenant_id", "company_id", "grade_id") REFERENCES "grade"("tenant_id", "company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employment_record" ADD CONSTRAINT "employment_record_tenant_id_company_id_employee_category_i_fkey" FOREIGN KEY ("tenant_id", "company_id", "employee_category_id") REFERENCES "employee_category"("tenant_id", "company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employment_record" ADD CONSTRAINT "employment_record_tenant_id_manager_employee_id_fkey" FOREIGN KEY ("tenant_id", "manager_employee_id") REFERENCES "employee"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employment_record" ADD CONSTRAINT "employment_record_tenant_id_company_id_work_calendar_id_fkey" FOREIGN KEY ("tenant_id", "company_id", "work_calendar_id") REFERENCES "work_calendar"("tenant_id", "company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employment_record" ADD CONSTRAINT "employment_record_tenant_id_event_id_fkey" FOREIGN KEY ("tenant_id", "event_id") REFERENCES "employee_event"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contract" ADD CONSTRAINT "contract_tenant_id_employee_id_fkey" FOREIGN KEY ("tenant_id", "employee_id") REFERENCES "employee"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contract" ADD CONSTRAINT "contract_tenant_id_employee_id_period_id_fkey" FOREIGN KEY ("tenant_id", "employee_id", "period_id") REFERENCES "employment_period"("tenant_id", "employee_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contract" ADD CONSTRAINT "contract_tenant_id_document_id_fkey" FOREIGN KEY ("tenant_id", "document_id") REFERENCES "document"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contract" ADD CONSTRAINT "contract_tenant_id_renewed_from_id_fkey" FOREIGN KEY ("tenant_id", "renewed_from_id") REFERENCES "contract"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_event" ADD CONSTRAINT "employee_event_tenant_id_employee_id_fkey" FOREIGN KEY ("tenant_id", "employee_id") REFERENCES "employee"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_category" ADD CONSTRAINT "document_category_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document" ADD CONSTRAINT "document_tenant_id_category_id_fkey" FOREIGN KEY ("tenant_id", "category_id") REFERENCES "document_category"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document" ADD CONSTRAINT "document_tenant_id_employee_id_fkey" FOREIGN KEY ("tenant_id", "employee_id") REFERENCES "employee"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document" ADD CONSTRAINT "document_tenant_id_company_id_fkey" FOREIGN KEY ("tenant_id", "company_id") REFERENCES "company"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document" ADD CONSTRAINT "document_tenant_id_current_version_id_fkey" FOREIGN KEY ("tenant_id", "current_version_id") REFERENCES "document_version"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_version" ADD CONSTRAINT "document_version_tenant_id_document_id_fkey" FOREIGN KEY ("tenant_id", "document_id") REFERENCES "document"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_version" ADD CONSTRAINT "document_version_tenant_id_file_id_fkey" FOREIGN KEY ("tenant_id", "file_id") REFERENCES "file_object"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_reminder_log" ADD CONSTRAINT "document_reminder_log_tenant_id_document_id_fkey" FOREIGN KEY ("tenant_id", "document_id") REFERENCES "document"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "import_batch" ADD CONSTRAINT "import_batch_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "import_batch" ADD CONSTRAINT "import_batch_tenant_id_file_id_fkey" FOREIGN KEY ("tenant_id", "file_id") REFERENCES "file_object"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "probation_reminder_log" ADD CONSTRAINT "probation_reminder_log_tenant_id_period_id_fkey" FOREIGN KEY ("tenant_id", "period_id") REFERENCES "employment_period"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "branch" ADD CONSTRAINT "branch_tenant_id_manager_employee_id_fkey" FOREIGN KEY ("tenant_id", "manager_employee_id") REFERENCES "employee"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "department" ADD CONSTRAINT "department_tenant_id_head_employee_id_fkey" FOREIGN KEY ("tenant_id", "head_employee_id") REFERENCES "employee"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "team" ADD CONSTRAINT "team_tenant_id_lead_employee_id_fkey" FOREIGN KEY ("tenant_id", "lead_employee_id") REFERENCES "employee"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_membership" ADD CONSTRAINT "tenant_membership_tenant_id_employee_id_fkey" FOREIGN KEY ("tenant_id", "employee_id") REFERENCES "employee"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invitation" ADD CONSTRAINT "invitation_tenant_id_employee_id_fkey" FOREIGN KEY ("tenant_id", "employee_id") REFERENCES "employee"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ==========================================================================================
-- Hand-written (ARCHITECTURE §10.1): permissions, constraints, presets, row-level security
-- and grants.
-- ==========================================================================================

-- Permission catalogue (D48): read-only organization pages -------------------------------
-- Matches @dmhr/permissions (checked by the catalogue test). Each manage permission implies
-- its view permission.
INSERT INTO "permission" ("code", "module", "sensitive", "scope_kind", "implies") VALUES
  ('company.view', 'organization', NULL, 'assigned', '{}'::text[]),
  ('branch.view', 'organization', NULL, 'assigned', '{}'::text[]),
  ('org.structure.view', 'organization', NULL, 'assigned', '{}'::text[]),
  ('org.calendar.view', 'organization', NULL, 'assigned', '{}'::text[]);
UPDATE "permission" SET "implies" = ARRAY['company.view'] WHERE "code" IN ('company.profile.manage', 'company.settings.manage');
UPDATE "permission" SET "implies" = ARRAY['branch.view'] WHERE "code" = 'branch.manage';
UPDATE "permission" SET "implies" = ARRAY['org.structure.view'] WHERE "code" = 'org.structure.manage';
UPDATE "permission" SET "implies" = ARRAY['org.calendar.view'] WHERE "code" = 'org.calendar.manage';

-- Existing roles made from the four templates get the view permissions, like new ones.
INSERT INTO "role_permission" ("tenant_id", "id", "role_id", "permission_code")
SELECT r."tenant_id", gen_random_uuid(), r."id", p.code
FROM "role" r
CROSS JOIN (VALUES ('company.view'), ('branch.view'), ('org.structure.view'), ('org.calendar.view')) AS p(code)
WHERE r."template_code" IN ('hr_officer', 'payroll_officer', 'finance_approver', 'auditor')
ON CONFLICT ("role_id", "permission_code") DO NOTHING;

-- CHECK constraints --------------------------------------------------------------------------
ALTER TABLE "employee"
  ADD CONSTRAINT "employee_nationality_check" CHECK ("nationality" ~ '^[A-Z]{2}$'),
  ADD CONSTRAINT "employee_number_check" CHECK (length("employee_number") BETWEEN 1 AND 20);
ALTER TABLE "employee_identity"
  ADD CONSTRAINT "employee_identity_number_check" CHECK (
    ("type" <> 'national_id' OR "number" ~ '^1[0-9]{9}$')
    AND ("type" <> 'iqama' OR "number" ~ '^2[0-9]{9}$')
    AND length("number") BETWEEN 4 AND 20),
  ADD CONSTRAINT "employee_identity_dates_check"
    CHECK ("issue_date" IS NULL OR "expiry_date" IS NULL OR "expiry_date" > "issue_date");
ALTER TABLE "employee_bank_account"
  -- Saudi IBAN: SA, 2 check digits, 2-digit bank code, 18 account characters.
  ADD CONSTRAINT "employee_bank_account_iban_check" CHECK ("iban" ~ '^SA[0-9]{4}[0-9A-Z]{18}$'),
  ADD CONSTRAINT "employee_bank_account_dates_check" CHECK ("effective_to" IS NULL OR "effective_to" > "effective_from"),
  ADD CONSTRAINT "employee_bank_account_no_overlap" EXCLUDE USING gist (
    "tenant_id" WITH =, "employee_id" WITH =, daterange("effective_from", "effective_to", '[)') WITH &&);
ALTER TABLE "employment_period"
  ADD CONSTRAINT "employment_period_dates_check" CHECK (
    ("probation_end_date" IS NULL OR "probation_end_date" >= "hire_date")
    AND ("exit_date" IS NULL OR "exit_date" >= "hire_date")
    AND ("last_working_day" IS NULL OR "last_working_day" >= "hire_date")
    AND ("exit_date" IS NULL OR "last_working_day" IS NULL OR "last_working_day" <= "exit_date")),
  ADD CONSTRAINT "employment_period_exit_check" CHECK (("exit_date" IS NULL) = ("exit_type" IS NULL)),
  ADD CONSTRAINT "employment_period_no_overlap" EXCLUDE USING gist (
    "tenant_id" WITH =, "employee_id" WITH =, daterange("hire_date", "exit_date", '[]') WITH &&);
ALTER TABLE "employment_record"
  ADD CONSTRAINT "employment_record_dates_check" CHECK ("effective_to" IS NULL OR "effective_to" > "effective_from"),
  -- One position at a time per employee (DATABASE §6).
  ADD CONSTRAINT "employment_record_no_overlap" EXCLUDE USING gist (
    "tenant_id" WITH =, "employee_id" WITH =, daterange("effective_from", "effective_to", '[)') WITH &&),
  ADD CONSTRAINT "employment_record_not_own_manager_check"
    CHECK ("manager_employee_id" IS NULL OR "manager_employee_id" <> "employee_id");
ALTER TABLE "contract"
  ADD CONSTRAINT "contract_dates_check" CHECK ("end_date" IS NULL OR "end_date" >= "start_date"),
  ADD CONSTRAINT "contract_fixed_term_check" CHECK ("type" <> 'fixed_term' OR "end_date" IS NOT NULL),
  ADD CONSTRAINT "contract_days_check" CHECK (
    "probation_days" BETWEEN 0 AND 180 AND "notice_days_employee" BETWEEN 0 AND 365
    AND "notice_days_employer" BETWEEN 0 AND 365);
ALTER TABLE "document_category"
  ADD CONSTRAINT "document_category_code_check" CHECK ("code" ~ '^[a-z][a-z0-9_]{1,39}$'),
  ADD CONSTRAINT "document_category_offsets_check"
    CHECK (cardinality("reminder_offsets") <= 6 AND 0 < ALL ("reminder_offsets") AND 366 > ALL ("reminder_offsets"));
ALTER TABLE "document"
  ADD CONSTRAINT "document_owner_check" CHECK (
    ("owner_type" = 'employee' AND "employee_id" IS NOT NULL AND "company_id" IS NULL)
    OR ("owner_type" = 'company' AND "company_id" IS NOT NULL AND "employee_id" IS NULL)),
  ADD CONSTRAINT "document_dates_check"
    CHECK ("issue_date" IS NULL OR "expiry_date" IS NULL OR "expiry_date" > "issue_date"),
  ADD CONSTRAINT "document_deleted_check" CHECK ("deleted_at" IS NULL OR "deleted_reason" IS NOT NULL);
ALTER TABLE "document_version"
  ADD CONSTRAINT "document_version_number_check" CHECK ("version" >= 1);

-- Document categories: the Saudi presets (MODULES F) for every existing tenant. New tenants
-- get the same list from DOCUMENT_CATEGORY_PRESETS in @dmhr/business-logic.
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
) AS p(code, name_ar, name_en, tracks, offsets, sensitivity);

-- Row-level security ---------------------------------------------------------------------

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'employee', 'employee_identity', 'employee_bank_account', 'emergency_contact', 'dependant',
    'employment_period', 'employment_record', 'contract', 'employee_event', 'document_category',
    'document', 'document_version', 'document_reminder_log', 'import_batch', 'probation_reminder_log'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
  END LOOP;
END $$;

-- Grants: dmhr_app ----------------------------------------------------------------------
-- History is kept: people, periods, records, identities and documents are never deleted
-- (documents are soft-deleted with a reason). Versions of a document are append-only.
-- Contacts and dependants are plain lists; future-dated employment rows can be withdrawn.

GRANT SELECT, INSERT, UPDATE ON
  "employee", "employee_identity", "employee_bank_account", "employment_period", "contract",
  "employee_event", "document_category", "document", "import_batch"
  TO dmhr_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "emergency_contact", "dependant", "employment_record" TO dmhr_app;
GRANT SELECT, INSERT ON "document_version" TO dmhr_app;
GRANT SELECT ON "document_reminder_log", "probation_reminder_log" TO dmhr_app;

-- Grants: dmhr_platform ------------------------------------------------------------------

-- Billing: active employees are the billable quantity (D38).
-- Expiry and probation reminders (worker): documents with expiry dates and probation end
-- dates, who to tell, and a record of each reminder sent, exactly once per offset
-- (MODULES F, AC2). Identities with an expiry are mirrored as documents by the app.
GRANT SELECT ON
  "employee", "employment_period", "employment_record", "document", "document_category", "department"
  TO dmhr_platform;
GRANT SELECT, INSERT ON "document_reminder_log", "probation_reminder_log" TO dmhr_platform;
-- The daily status job (worker): pre-boarding becomes probation or active on the hire date,
-- on notice becomes exited after the exit date. Only the status columns.
GRANT UPDATE ("status", "version", "updated_at") ON "employee" TO dmhr_platform;
GRANT INSERT ON "notification" TO dmhr_platform;
