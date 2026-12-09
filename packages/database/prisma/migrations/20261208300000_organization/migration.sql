-- CreateEnum
CREATE TYPE "file_purpose" AS ENUM ('company_logo');

-- CreateEnum
CREATE TYPE "file_state" AS ENUM ('pending', 'active', 'deleted');

-- CreateEnum
CREATE TYPE "settings_area" AS ENUM ('general', 'payroll', 'attendance', 'leave');

-- CreateEnum
CREATE TYPE "holiday_kind" AS ENUM ('public', 'company');

-- AlterTable
ALTER TABLE "tenant" ADD COLUMN     "setup_dismissed_at" TIMESTAMPTZ;

-- CreateTable
CREATE TABLE "file_object" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "storage_key" TEXT NOT NULL,
    "original_name" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "purpose" "file_purpose" NOT NULL,
    "state" "file_state" NOT NULL DEFAULT 'pending',
    "uploaded_by" UUID,
    "confirmed_at" TIMESTAMPTZ,
    "deleted_at" TIMESTAMPTZ,
    "purged_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "file_object_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "company" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "name_ar" TEXT NOT NULL,
    "name_en" TEXT NOT NULL,
    "cr_number" TEXT NOT NULL,
    "vat_number" TEXT,
    "address" JSONB NOT NULL DEFAULT '{}',
    "logo_file_id" UUID,
    "currency" CHAR(3) NOT NULL DEFAULT 'SAR',
    "timezone" TEXT NOT NULL DEFAULT 'Asia/Riyadh',
    "work_week" SMALLINT[],
    "fiscal_year_start_month" SMALLINT NOT NULL DEFAULT 1,
    "employee_number_prefix" TEXT NOT NULL,
    "employee_number_padding" SMALLINT NOT NULL DEFAULT 4,
    "employee_number_next" INTEGER NOT NULL DEFAULT 1,
    "employee_numbers_locked" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "company_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "company_setting_version" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "area" "settings_area" NOT NULL,
    "effective_from" DATE NOT NULL,
    "settings" JSONB NOT NULL,
    "schema_version" SMALLINT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,

    CONSTRAINT "company_setting_version_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "branch" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name_ar" TEXT NOT NULL,
    "name_en" TEXT NOT NULL,
    "timezone" TEXT,
    "address" JSONB NOT NULL DEFAULT '{}',
    "work_calendar_id" UUID,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "branch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "geofence" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "latitude" DECIMAL(9,6) NOT NULL,
    "longitude" DECIMAL(9,6) NOT NULL,
    "radius_m" INTEGER NOT NULL,
    "accuracy_allowance_m" INTEGER NOT NULL DEFAULT 50,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "geofence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "qr_station" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "secret_enc" TEXT NOT NULL,
    "rotation_seconds" INTEGER NOT NULL DEFAULT 30,
    "device_credential_hash" TEXT,
    "device_credential_issued_at" TIMESTAMPTZ,
    "last_seen_at" TIMESTAMPTZ,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "qr_station_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "department" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "parent_id" UUID,
    "code" TEXT NOT NULL,
    "name_ar" TEXT NOT NULL,
    "name_en" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "department_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "team" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "department_id" UUID NOT NULL,
    "name_ar" TEXT NOT NULL,
    "name_en" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "team_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "designation" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name_ar" TEXT NOT NULL,
    "name_en" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "designation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "grade" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name_ar" TEXT NOT NULL,
    "name_en" TEXT NOT NULL,
    "rank" INTEGER NOT NULL,
    "salary_min" DECIMAL(19,4),
    "salary_max" DECIMAL(19,4),
    "currency" CHAR(3) NOT NULL DEFAULT 'SAR',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "grade_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "position" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "department_id" UUID NOT NULL,
    "designation_id" UUID NOT NULL,
    "grade_id" UUID,
    "code" TEXT NOT NULL,
    "name_ar" TEXT NOT NULL,
    "name_en" TEXT NOT NULL,
    "headcount" INTEGER NOT NULL DEFAULT 1,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "position_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_category" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name_ar" TEXT NOT NULL,
    "name_en" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "employee_category_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "work_calendar" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "name_ar" TEXT NOT NULL,
    "name_en" TEXT NOT NULL,
    "work_week_override" SMALLINT[],
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "work_calendar_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "holiday" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "work_calendar_id" UUID NOT NULL,
    "date_from" DATE NOT NULL,
    "date_to" DATE NOT NULL,
    "name_ar" TEXT NOT NULL,
    "name_en" TEXT NOT NULL,
    "kind" "holiday_kind" NOT NULL,
    "source_preset_code" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "holiday_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "file_object_storage_key_key" ON "file_object"("storage_key");

-- CreateIndex
CREATE INDEX "file_object_state_created_at_idx" ON "file_object"("state", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "file_object_tenant_id_id_key" ON "file_object"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "company_tenant_id_id_key" ON "company"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "company_tenant_id_cr_number_key" ON "company"("tenant_id", "cr_number");

-- CreateIndex
CREATE UNIQUE INDEX "company_tenant_id_employee_number_prefix_key" ON "company"("tenant_id", "employee_number_prefix");

-- CreateIndex
CREATE UNIQUE INDEX "company_setting_version_tenant_id_id_key" ON "company_setting_version"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "company_setting_version_tenant_id_company_id_area_effective_key" ON "company_setting_version"("tenant_id", "company_id", "area", "effective_from");

-- CreateIndex
CREATE INDEX "branch_tenant_id_company_id_idx" ON "branch"("tenant_id", "company_id");

-- CreateIndex
CREATE UNIQUE INDEX "branch_tenant_id_id_key" ON "branch"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "branch_tenant_id_company_id_code_key" ON "branch"("tenant_id", "company_id", "code");

-- CreateIndex
CREATE INDEX "geofence_tenant_id_branch_id_idx" ON "geofence"("tenant_id", "branch_id");

-- CreateIndex
CREATE UNIQUE INDEX "geofence_tenant_id_id_key" ON "geofence"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "qr_station_tenant_id_branch_id_idx" ON "qr_station"("tenant_id", "branch_id");

-- CreateIndex
CREATE UNIQUE INDEX "qr_station_tenant_id_id_key" ON "qr_station"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "qr_station_device_credential_hash_key" ON "qr_station"("device_credential_hash");

-- CreateIndex
CREATE INDEX "department_tenant_id_parent_id_idx" ON "department"("tenant_id", "parent_id");

-- CreateIndex
CREATE UNIQUE INDEX "department_tenant_id_id_key" ON "department"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "department_tenant_id_company_id_id_key" ON "department"("tenant_id", "company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "department_tenant_id_company_id_code_key" ON "department"("tenant_id", "company_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "team_tenant_id_id_key" ON "team"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "team_tenant_id_department_id_name_en_key" ON "team"("tenant_id", "department_id", "name_en");

-- CreateIndex
CREATE UNIQUE INDEX "designation_tenant_id_id_key" ON "designation"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "designation_tenant_id_company_id_id_key" ON "designation"("tenant_id", "company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "designation_tenant_id_company_id_code_key" ON "designation"("tenant_id", "company_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "grade_tenant_id_id_key" ON "grade"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "grade_tenant_id_company_id_id_key" ON "grade"("tenant_id", "company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "grade_tenant_id_company_id_code_key" ON "grade"("tenant_id", "company_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "position_tenant_id_id_key" ON "position"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "position_tenant_id_company_id_code_key" ON "position"("tenant_id", "company_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "employee_category_tenant_id_id_key" ON "employee_category"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "employee_category_tenant_id_company_id_code_key" ON "employee_category"("tenant_id", "company_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "work_calendar_tenant_id_id_key" ON "work_calendar"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "work_calendar_tenant_id_company_id_id_key" ON "work_calendar"("tenant_id", "company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "work_calendar_one_default_key" ON "work_calendar"("tenant_id", "company_id") WHERE (is_default);

-- CreateIndex
CREATE INDEX "holiday_tenant_id_work_calendar_id_date_from_idx" ON "holiday"("tenant_id", "work_calendar_id", "date_from");

-- CreateIndex
CREATE UNIQUE INDEX "holiday_tenant_id_id_key" ON "holiday"("tenant_id", "id");

-- AddForeignKey
ALTER TABLE "membership_role" ADD CONSTRAINT "membership_role_tenant_id_company_id_fkey" FOREIGN KEY ("tenant_id", "company_id") REFERENCES "company"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "membership_role" ADD CONSTRAINT "membership_role_tenant_id_branch_id_fkey" FOREIGN KEY ("tenant_id", "branch_id") REFERENCES "branch"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "membership_role" ADD CONSTRAINT "membership_role_tenant_id_department_id_fkey" FOREIGN KEY ("tenant_id", "department_id") REFERENCES "department"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "file_object" ADD CONSTRAINT "file_object_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "company" ADD CONSTRAINT "company_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "company" ADD CONSTRAINT "company_tenant_id_logo_file_id_fkey" FOREIGN KEY ("tenant_id", "logo_file_id") REFERENCES "file_object"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "company_setting_version" ADD CONSTRAINT "company_setting_version_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "company_setting_version" ADD CONSTRAINT "company_setting_version_tenant_id_company_id_fkey" FOREIGN KEY ("tenant_id", "company_id") REFERENCES "company"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "branch" ADD CONSTRAINT "branch_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "branch" ADD CONSTRAINT "branch_tenant_id_company_id_fkey" FOREIGN KEY ("tenant_id", "company_id") REFERENCES "company"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "branch" ADD CONSTRAINT "branch_tenant_id_company_id_work_calendar_id_fkey" FOREIGN KEY ("tenant_id", "company_id", "work_calendar_id") REFERENCES "work_calendar"("tenant_id", "company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "geofence" ADD CONSTRAINT "geofence_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "geofence" ADD CONSTRAINT "geofence_tenant_id_branch_id_fkey" FOREIGN KEY ("tenant_id", "branch_id") REFERENCES "branch"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qr_station" ADD CONSTRAINT "qr_station_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qr_station" ADD CONSTRAINT "qr_station_tenant_id_branch_id_fkey" FOREIGN KEY ("tenant_id", "branch_id") REFERENCES "branch"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "department" ADD CONSTRAINT "department_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "department" ADD CONSTRAINT "department_tenant_id_company_id_fkey" FOREIGN KEY ("tenant_id", "company_id") REFERENCES "company"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "department" ADD CONSTRAINT "department_tenant_id_company_id_parent_id_fkey" FOREIGN KEY ("tenant_id", "company_id", "parent_id") REFERENCES "department"("tenant_id", "company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "team" ADD CONSTRAINT "team_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "team" ADD CONSTRAINT "team_tenant_id_department_id_fkey" FOREIGN KEY ("tenant_id", "department_id") REFERENCES "department"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "designation" ADD CONSTRAINT "designation_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "designation" ADD CONSTRAINT "designation_tenant_id_company_id_fkey" FOREIGN KEY ("tenant_id", "company_id") REFERENCES "company"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "grade" ADD CONSTRAINT "grade_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "grade" ADD CONSTRAINT "grade_tenant_id_company_id_fkey" FOREIGN KEY ("tenant_id", "company_id") REFERENCES "company"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "position" ADD CONSTRAINT "position_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "position" ADD CONSTRAINT "position_tenant_id_company_id_fkey" FOREIGN KEY ("tenant_id", "company_id") REFERENCES "company"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "position" ADD CONSTRAINT "position_tenant_id_company_id_department_id_fkey" FOREIGN KEY ("tenant_id", "company_id", "department_id") REFERENCES "department"("tenant_id", "company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "position" ADD CONSTRAINT "position_tenant_id_company_id_designation_id_fkey" FOREIGN KEY ("tenant_id", "company_id", "designation_id") REFERENCES "designation"("tenant_id", "company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "position" ADD CONSTRAINT "position_tenant_id_company_id_grade_id_fkey" FOREIGN KEY ("tenant_id", "company_id", "grade_id") REFERENCES "grade"("tenant_id", "company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_category" ADD CONSTRAINT "employee_category_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_category" ADD CONSTRAINT "employee_category_tenant_id_company_id_fkey" FOREIGN KEY ("tenant_id", "company_id") REFERENCES "company"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_calendar" ADD CONSTRAINT "work_calendar_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_calendar" ADD CONSTRAINT "work_calendar_tenant_id_company_id_fkey" FOREIGN KEY ("tenant_id", "company_id") REFERENCES "company"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "holiday" ADD CONSTRAINT "holiday_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "holiday" ADD CONSTRAINT "holiday_tenant_id_work_calendar_id_fkey" FOREIGN KEY ("tenant_id", "work_calendar_id") REFERENCES "work_calendar"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ==========================================================================================
-- Hand-written (ARCHITECTURE §10.1): constraints, guards, row-level security and grants.
-- ==========================================================================================

-- CHECK constraints --------------------------------------------------------------------------

ALTER TABLE "file_object"
  ADD CONSTRAINT "file_object_size_check" CHECK ("size_bytes" > 0);

ALTER TABLE "company"
  ADD CONSTRAINT "company_work_week_check"
    CHECK (cardinality("work_week") BETWEEN 1 AND 7 AND "work_week" <@ ARRAY[0,1,2,3,4,5,6]::smallint[]),
  ADD CONSTRAINT "company_fiscal_month_check" CHECK ("fiscal_year_start_month" BETWEEN 1 AND 12),
  ADD CONSTRAINT "company_employee_number_check"
    CHECK ("employee_number_prefix" ~ '^[A-Z][A-Z0-9]{0,5}$'
           AND "employee_number_padding" BETWEEN 1 AND 8
           AND "employee_number_next" >= 1),
  ADD CONSTRAINT "company_cr_number_check" CHECK ("cr_number" ~ '^\d{10}$'),
  ADD CONSTRAINT "company_vat_number_check" CHECK ("vat_number" IS NULL OR "vat_number" ~ '^3\d{13}3$');

ALTER TABLE "branch"
  ADD CONSTRAINT "branch_code_check" CHECK ("code" ~ '^[A-Z0-9][A-Z0-9_-]{0,19}$');
ALTER TABLE "department"
  ADD CONSTRAINT "department_code_check" CHECK ("code" ~ '^[A-Z0-9][A-Z0-9_-]{0,19}$'),
  ADD CONSTRAINT "department_not_own_parent_check" CHECK ("parent_id" IS NULL OR "parent_id" <> "id");
ALTER TABLE "designation"
  ADD CONSTRAINT "designation_code_check" CHECK ("code" ~ '^[A-Z0-9][A-Z0-9_-]{0,19}$');
ALTER TABLE "employee_category"
  ADD CONSTRAINT "employee_category_code_check" CHECK ("code" ~ '^[A-Z0-9][A-Z0-9_-]{0,19}$');
ALTER TABLE "grade"
  ADD CONSTRAINT "grade_code_check" CHECK ("code" ~ '^[A-Z0-9][A-Z0-9_-]{0,19}$'),
  ADD CONSTRAINT "grade_band_check"
    CHECK (("salary_min" IS NULL OR "salary_min" >= 0)
           AND ("salary_max" IS NULL OR "salary_max" >= 0)
           AND ("salary_min" IS NULL OR "salary_max" IS NULL OR "salary_min" <= "salary_max"));
ALTER TABLE "position"
  ADD CONSTRAINT "position_code_check" CHECK ("code" ~ '^[A-Z0-9][A-Z0-9_-]{0,19}$'),
  ADD CONSTRAINT "position_headcount_check" CHECK ("headcount" >= 1);

ALTER TABLE "geofence"
  ADD CONSTRAINT "geofence_position_check"
    CHECK ("latitude" BETWEEN -90 AND 90 AND "longitude" BETWEEN -180 AND 180),
  ADD CONSTRAINT "geofence_radius_check" CHECK ("radius_m" BETWEEN 20 AND 5000),
  ADD CONSTRAINT "geofence_accuracy_check" CHECK ("accuracy_allowance_m" BETWEEN 0 AND 500);
ALTER TABLE "qr_station"
  ADD CONSTRAINT "qr_station_rotation_check" CHECK ("rotation_seconds" BETWEEN 15 AND 300);

ALTER TABLE "work_calendar"
  ADD CONSTRAINT "work_calendar_work_week_check"
    CHECK ("work_week_override" <@ ARRAY[0,1,2,3,4,5,6]::smallint[]);
ALTER TABLE "holiday"
  ADD CONSTRAINT "holiday_dates_check" CHECK ("date_to" >= "date_from" AND "date_to" - "date_from" < 31),
  -- No overlapping holidays within one calendar (DATABASE §6).
  ADD CONSTRAINT "holiday_no_overlap" EXCLUDE USING gist (
    "tenant_id" WITH =, "work_calendar_id" WITH =, daterange("date_from", "date_to", '[]') WITH &&);

-- Guards -------------------------------------------------------------------------------------

-- Departments never form a cycle (MODULES C). The application checks first with a clear
-- message; this is the last line of defence, run under a lock on the company's departments.
CREATE FUNCTION department_no_cycle() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE found boolean;
BEGIN
  IF NEW."parent_id" IS NULL THEN
    RETURN NEW;
  END IF;
  WITH RECURSIVE up AS (
    SELECT d."id", d."parent_id", 1 AS depth FROM "department" d
      WHERE d."tenant_id" = NEW."tenant_id" AND d."id" = NEW."parent_id"
    UNION ALL
    SELECT d."id", d."parent_id", up.depth + 1 FROM "department" d
      JOIN up ON d."tenant_id" = NEW."tenant_id" AND d."id" = up."parent_id"
      WHERE up.depth < 1000
  )
  SELECT EXISTS (SELECT 1 FROM up WHERE up."id" = NEW."id") INTO found;
  IF found THEN
    RAISE EXCEPTION 'department % would be its own ancestor', NEW."code" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "department_no_cycle" BEFORE INSERT OR UPDATE OF "parent_id" ON "department"
  FOR EACH ROW EXECUTE FUNCTION department_no_cycle();

-- Settings history is kept (DATABASE §1, versions): a version is never edited; one already in
-- effect (in the company's time zone) can't be deleted; a new version starts today or later,
-- except the first one of each area, which starts "from the beginning".
CREATE FUNCTION company_setting_version_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE today date; has_any boolean;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'company settings versions cannot be changed; add a new version'
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT (now() AT TIME ZONE c."timezone")::date INTO today FROM "company" c
    WHERE c."tenant_id" = (CASE WHEN TG_OP = 'DELETE' THEN OLD."tenant_id" ELSE NEW."tenant_id" END)
      AND c."id" = (CASE WHEN TG_OP = 'DELETE' THEN OLD."company_id" ELSE NEW."company_id" END);
  IF TG_OP = 'DELETE' THEN
    IF OLD."effective_from" <= today THEN
      RAISE EXCEPTION 'a settings version already in effect cannot be deleted' USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  SELECT EXISTS (SELECT 1 FROM "company_setting_version" v
    WHERE v."tenant_id" = NEW."tenant_id" AND v."company_id" = NEW."company_id" AND v."area" = NEW."area")
    INTO has_any;
  IF has_any AND NEW."effective_from" < today THEN
    RAISE EXCEPTION 'a new settings version cannot start in the past' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "company_setting_version_guard" BEFORE INSERT OR UPDATE OR DELETE ON "company_setting_version"
  FOR EACH ROW EXECUTE FUNCTION company_setting_version_guard();

-- Employee numbers (D21): once the first number is allocated, the format is fixed and the
-- sequence only moves forward, so no number is ever issued twice.
CREATE FUNCTION company_employee_number_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."employee_numbers_locked" THEN
    IF NOT NEW."employee_numbers_locked"
       OR NEW."employee_number_prefix" <> OLD."employee_number_prefix"
       OR NEW."employee_number_padding" <> OLD."employee_number_padding"
       OR NEW."employee_number_next" < OLD."employee_number_next" THEN
      RAISE EXCEPTION 'employee numbering of company % is fixed once numbers are issued', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "company_employee_number_guard" BEFORE UPDATE ON "company"
  FOR EACH ROW EXECUTE FUNCTION company_employee_number_guard();

-- Row-level security ---------------------------------------------------------------------

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'file_object', 'company', 'company_setting_version', 'branch', 'geofence', 'qr_station',
    'department', 'team', 'designation', 'grade', 'position', 'employee_category',
    'work_calendar', 'holiday'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
  END LOOP;
END $$;

-- Grants: dmhr_app ----------------------------------------------------------------------
-- Organization records are deactivated, never deleted: employees, payroll and the audit log
-- refer to them. Holidays and future settings versions are the exceptions.

GRANT SELECT, INSERT, UPDATE ON
  "company", "branch", "geofence", "qr_station", "department", "team", "designation", "grade",
  "position", "employee_category", "work_calendar", "file_object"
  TO dmhr_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "holiday" TO dmhr_app;
GRANT SELECT, INSERT, DELETE ON "company_setting_version" TO dmhr_app;

-- Grants: dmhr_platform ------------------------------------------------------------------

-- Usage meters (PRD §4): companies, branches and stored bytes, across tenants.
GRANT SELECT ON "company", "branch" TO dmhr_platform;
-- The worker's daily cleanup of abandoned uploads and replaced files (ARCHITECTURE §11).
GRANT SELECT, UPDATE ON "file_object" TO dmhr_platform;
