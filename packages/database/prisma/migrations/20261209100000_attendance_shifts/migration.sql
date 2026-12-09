-- CreateEnum
CREATE TYPE "shift_type" AS ENUM ('fixed', 'night', 'split');

-- CreateEnum
CREATE TYPE "grace_mode" AS ENUM ('threshold', 'deductible');

-- CreateEnum
CREATE TYPE "schedule_layer" AS ENUM ('base', 'seasonal');

-- CreateEnum
CREATE TYPE "schedule_kind" AS ENUM ('fixed_shift', 'weekly', 'rotation');

-- CreateEnum
CREATE TYPE "attendance_event_type" AS ENUM ('check_in', 'check_out', 'break_start', 'break_end');

-- CreateEnum
CREATE TYPE "attendance_method" AS ENUM ('gps', 'qr', 'web', 'manual', 'correction');

-- CreateEnum
CREATE TYPE "attendance_review" AS ENUM ('pending', 'accepted');

-- CreateEnum
CREATE TYPE "attendance_day_status" AS ENUM ('present', 'absent', 'partial', 'incomplete', 'leave', 'holiday', 'rest_day');

-- CreateEnum
CREATE TYPE "attendance_correction_status" AS ENUM ('pending', 'approved', 'rejected', 'cancelled');

-- CreateEnum
CREATE TYPE "overtime_kind" AS ENUM ('workday', 'rest_day', 'holiday');

-- CreateEnum
CREATE TYPE "overtime_status" AS ENUM ('pending', 'approved', 'rejected');

-- CreateEnum
CREATE TYPE "overtime_compensation" AS ENUM ('pay', 'time_off');

-- AlterEnum
ALTER TYPE "file_purpose" ADD VALUE 'attendance_correction';

-- CreateTable
CREATE TABLE "shift" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name_ar" TEXT NOT NULL,
    "name_en" TEXT NOT NULL,
    "type" "shift_type" NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "shift_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shift_version" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "shift_id" UUID NOT NULL,
    "effective_from" DATE NOT NULL,
    "segments" JSONB NOT NULL,
    "breaks" JSONB NOT NULL DEFAULT '[]',
    "scheduled_minutes" SMALLINT NOT NULL,
    "grace_late_min" SMALLINT,
    "grace_early_min" SMALLINT,
    "grace_mode" "grace_mode",
    "min_overtime_min" SMALLINT,
    "early_checkin_counts" BOOLEAN,
    "schema_version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,

    CONSTRAINT "shift_version_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rotation_pattern" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name_ar" TEXT NOT NULL,
    "name_en" TEXT NOT NULL,
    "days" JSONB NOT NULL,
    "cycle_days" SMALLINT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "rotation_pattern_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "schedule_assignment" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "layer" "schedule_layer" NOT NULL DEFAULT 'base',
    "effective_from" DATE NOT NULL,
    "effective_to" DATE,
    "kind" "schedule_kind" NOT NULL,
    "shift_id" UUID,
    "weekly_template" JSONB,
    "rotation_id" UUID,
    "rotation_anchor_date" DATE,
    "label" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "schedule_assignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "schedule_override" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "shift_id" UUID,
    "reason" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "schedule_override_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendance_branch" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,

    CONSTRAINT "attendance_branch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendance_event" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "work_date" DATE NOT NULL,
    "type" "attendance_event_type" NOT NULL,
    "occurred_at" TIMESTAMPTZ NOT NULL,
    "device_time" TIMESTAMPTZ,
    "method" "attendance_method" NOT NULL,
    "latitude" DECIMAL(9,6),
    "longitude" DECIMAL(9,6),
    "accuracy_m" INTEGER,
    "mock_location" BOOLEAN,
    "out_of_fence" BOOLEAN NOT NULL DEFAULT false,
    "branch_id" UUID,
    "geofence_id" UUID,
    "qr_station_id" UUID,
    "device_id" TEXT,
    "ip" TEXT,
    "review" "attendance_review",
    "reviewed_at" TIMESTAMPTZ,
    "reviewed_by" UUID,
    "correction_id" UUID,
    "note" TEXT,
    "recorded_by" UUID,
    "voided_at" TIMESTAMPTZ,
    "voided_by" UUID,
    "void_reason" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "attendance_event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "qr_token_use" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "qr_station_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "window_start" TIMESTAMPTZ NOT NULL,
    "used_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "qr_token_use_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendance_day" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "work_date" DATE NOT NULL,
    "company_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "shift_version_id" UUID,
    "scheduled_minutes" INTEGER NOT NULL DEFAULT 0,
    "worked_minutes" INTEGER NOT NULL DEFAULT 0,
    "late_minutes" INTEGER NOT NULL DEFAULT 0,
    "early_minutes" INTEGER NOT NULL DEFAULT 0,
    "short_minutes" INTEGER NOT NULL DEFAULT 0,
    "overtime_candidate_minutes" INTEGER NOT NULL DEFAULT 0,
    "status" "attendance_day_status" NOT NULL,
    "first_in" TIMESTAMPTZ,
    "last_out" TIMESTAMPTZ,
    "flags" JSONB NOT NULL DEFAULT '{}',
    "closed" BOOLEAN NOT NULL DEFAULT false,
    "calculated_at" TIMESTAMPTZ NOT NULL,
    "payroll_locked" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "attendance_day_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendance_correction" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "work_date" DATE NOT NULL,
    "requested_events" JSONB NOT NULL,
    "reason" TEXT NOT NULL,
    "attachment_file_id" UUID,
    "status" "attendance_correction_status" NOT NULL DEFAULT 'pending',
    "workflow_instance_id" UUID,
    "requested_by" UUID,
    "applied_at" TIMESTAMPTZ,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "attendance_correction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "overtime_record" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "work_date" DATE NOT NULL,
    "kind" "overtime_kind" NOT NULL,
    "candidate_minutes" INTEGER NOT NULL DEFAULT 0,
    "requested_minutes" INTEGER,
    "limit_minutes" INTEGER,
    "approved_minutes" INTEGER NOT NULL DEFAULT 0,
    "compensation" "overtime_compensation" NOT NULL DEFAULT 'pay',
    "status" "overtime_status" NOT NULL DEFAULT 'pending',
    "reason" TEXT,
    "workflow_instance_id" UUID,
    "requested_by" UUID,
    "decided_at" TIMESTAMPTZ,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "overtime_record_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "shift_tenant_id_company_id_idx" ON "shift"("tenant_id", "company_id");

-- CreateIndex
CREATE UNIQUE INDEX "shift_tenant_id_id_key" ON "shift"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "shift_tenant_id_company_id_id_key" ON "shift"("tenant_id", "company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "shift_tenant_id_company_id_code_key" ON "shift"("tenant_id", "company_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "shift_version_tenant_id_id_key" ON "shift_version"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "shift_version_tenant_id_shift_id_effective_from_key" ON "shift_version"("tenant_id", "shift_id", "effective_from");

-- CreateIndex
CREATE UNIQUE INDEX "rotation_pattern_tenant_id_id_key" ON "rotation_pattern"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "rotation_pattern_tenant_id_company_id_id_key" ON "rotation_pattern"("tenant_id", "company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "rotation_pattern_tenant_id_company_id_code_key" ON "rotation_pattern"("tenant_id", "company_id", "code");

-- CreateIndex
CREATE INDEX "schedule_assignment_tenant_id_employee_id_effective_from_idx" ON "schedule_assignment"("tenant_id", "employee_id", "effective_from");

-- CreateIndex
CREATE UNIQUE INDEX "schedule_assignment_tenant_id_id_key" ON "schedule_assignment"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "schedule_override_tenant_id_id_key" ON "schedule_override"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "schedule_override_tenant_id_employee_id_date_key" ON "schedule_override"("tenant_id", "employee_id", "date");

-- CreateIndex
CREATE UNIQUE INDEX "attendance_branch_tenant_id_id_key" ON "attendance_branch"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "attendance_branch_tenant_id_employee_id_branch_id_key" ON "attendance_branch"("tenant_id", "employee_id", "branch_id");

-- CreateIndex
CREATE INDEX "attendance_event_tenant_id_employee_id_occurred_at_idx" ON "attendance_event"("tenant_id", "employee_id", "occurred_at");

-- CreateIndex
CREATE INDEX "attendance_event_tenant_id_employee_id_work_date_idx" ON "attendance_event"("tenant_id", "employee_id", "work_date");

-- CreateIndex
CREATE UNIQUE INDEX "attendance_event_tenant_id_id_key" ON "attendance_event"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "qr_token_use_tenant_id_id_key" ON "qr_token_use"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "qr_token_use_qr_station_id_employee_id_window_start_key" ON "qr_token_use"("qr_station_id", "employee_id", "window_start");

-- CreateIndex
CREATE INDEX "attendance_day_tenant_id_work_date_idx" ON "attendance_day"("tenant_id", "work_date");

-- CreateIndex
CREATE UNIQUE INDEX "attendance_day_tenant_id_id_key" ON "attendance_day"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "attendance_day_tenant_id_employee_id_work_date_key" ON "attendance_day"("tenant_id", "employee_id", "work_date");

-- CreateIndex
CREATE INDEX "attendance_correction_tenant_id_employee_id_work_date_idx" ON "attendance_correction"("tenant_id", "employee_id", "work_date");

-- CreateIndex
CREATE UNIQUE INDEX "attendance_correction_tenant_id_id_key" ON "attendance_correction"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "attendance_correction_pending_key" ON "attendance_correction"("tenant_id", "employee_id", "work_date") WHERE (status = 'pending'::attendance_correction_status);

-- CreateIndex
CREATE INDEX "overtime_record_tenant_id_work_date_idx" ON "overtime_record"("tenant_id", "work_date");

-- CreateIndex
CREATE UNIQUE INDEX "overtime_record_tenant_id_id_key" ON "overtime_record"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "overtime_record_tenant_id_employee_id_work_date_kind_key" ON "overtime_record"("tenant_id", "employee_id", "work_date", "kind");

-- AddForeignKey
ALTER TABLE "shift" ADD CONSTRAINT "shift_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shift" ADD CONSTRAINT "shift_tenant_id_company_id_fkey" FOREIGN KEY ("tenant_id", "company_id") REFERENCES "company"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shift_version" ADD CONSTRAINT "shift_version_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shift_version" ADD CONSTRAINT "shift_version_tenant_id_shift_id_fkey" FOREIGN KEY ("tenant_id", "shift_id") REFERENCES "shift"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rotation_pattern" ADD CONSTRAINT "rotation_pattern_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rotation_pattern" ADD CONSTRAINT "rotation_pattern_tenant_id_company_id_fkey" FOREIGN KEY ("tenant_id", "company_id") REFERENCES "company"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "schedule_assignment" ADD CONSTRAINT "schedule_assignment_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "schedule_assignment" ADD CONSTRAINT "schedule_assignment_tenant_id_employee_id_fkey" FOREIGN KEY ("tenant_id", "employee_id") REFERENCES "employee"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "schedule_assignment" ADD CONSTRAINT "schedule_assignment_tenant_id_company_id_fkey" FOREIGN KEY ("tenant_id", "company_id") REFERENCES "company"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "schedule_assignment" ADD CONSTRAINT "schedule_assignment_tenant_id_company_id_shift_id_fkey" FOREIGN KEY ("tenant_id", "company_id", "shift_id") REFERENCES "shift"("tenant_id", "company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "schedule_assignment" ADD CONSTRAINT "schedule_assignment_tenant_id_company_id_rotation_id_fkey" FOREIGN KEY ("tenant_id", "company_id", "rotation_id") REFERENCES "rotation_pattern"("tenant_id", "company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "schedule_override" ADD CONSTRAINT "schedule_override_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "schedule_override" ADD CONSTRAINT "schedule_override_tenant_id_employee_id_fkey" FOREIGN KEY ("tenant_id", "employee_id") REFERENCES "employee"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "schedule_override" ADD CONSTRAINT "schedule_override_tenant_id_company_id_fkey" FOREIGN KEY ("tenant_id", "company_id") REFERENCES "company"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "schedule_override" ADD CONSTRAINT "schedule_override_tenant_id_company_id_shift_id_fkey" FOREIGN KEY ("tenant_id", "company_id", "shift_id") REFERENCES "shift"("tenant_id", "company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_branch" ADD CONSTRAINT "attendance_branch_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_branch" ADD CONSTRAINT "attendance_branch_tenant_id_employee_id_fkey" FOREIGN KEY ("tenant_id", "employee_id") REFERENCES "employee"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_branch" ADD CONSTRAINT "attendance_branch_tenant_id_branch_id_fkey" FOREIGN KEY ("tenant_id", "branch_id") REFERENCES "branch"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_event" ADD CONSTRAINT "attendance_event_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_event" ADD CONSTRAINT "attendance_event_tenant_id_employee_id_fkey" FOREIGN KEY ("tenant_id", "employee_id") REFERENCES "employee"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_event" ADD CONSTRAINT "attendance_event_tenant_id_branch_id_fkey" FOREIGN KEY ("tenant_id", "branch_id") REFERENCES "branch"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_event" ADD CONSTRAINT "attendance_event_tenant_id_geofence_id_fkey" FOREIGN KEY ("tenant_id", "geofence_id") REFERENCES "geofence"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_event" ADD CONSTRAINT "attendance_event_tenant_id_qr_station_id_fkey" FOREIGN KEY ("tenant_id", "qr_station_id") REFERENCES "qr_station"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_event" ADD CONSTRAINT "attendance_event_tenant_id_correction_id_fkey" FOREIGN KEY ("tenant_id", "correction_id") REFERENCES "attendance_correction"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qr_token_use" ADD CONSTRAINT "qr_token_use_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qr_token_use" ADD CONSTRAINT "qr_token_use_tenant_id_qr_station_id_fkey" FOREIGN KEY ("tenant_id", "qr_station_id") REFERENCES "qr_station"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qr_token_use" ADD CONSTRAINT "qr_token_use_tenant_id_employee_id_fkey" FOREIGN KEY ("tenant_id", "employee_id") REFERENCES "employee"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_day" ADD CONSTRAINT "attendance_day_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_day" ADD CONSTRAINT "attendance_day_tenant_id_employee_id_fkey" FOREIGN KEY ("tenant_id", "employee_id") REFERENCES "employee"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_day" ADD CONSTRAINT "attendance_day_tenant_id_shift_version_id_fkey" FOREIGN KEY ("tenant_id", "shift_version_id") REFERENCES "shift_version"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_correction" ADD CONSTRAINT "attendance_correction_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_correction" ADD CONSTRAINT "attendance_correction_tenant_id_employee_id_fkey" FOREIGN KEY ("tenant_id", "employee_id") REFERENCES "employee"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_correction" ADD CONSTRAINT "attendance_correction_tenant_id_attachment_file_id_fkey" FOREIGN KEY ("tenant_id", "attachment_file_id") REFERENCES "file_object"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "overtime_record" ADD CONSTRAINT "overtime_record_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "overtime_record" ADD CONSTRAINT "overtime_record_tenant_id_employee_id_fkey" FOREIGN KEY ("tenant_id", "employee_id") REFERENCES "employee"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ==========================================================================================
-- Hand-written (ARCHITECTURE §10.1): constraints, guards, row-level security and grants.
-- The attendance, shift and overtime permissions already exist (Phase 5 catalogue).
-- ==========================================================================================

-- CHECK constraints --------------------------------------------------------------------------
ALTER TABLE "shift"
  ADD CONSTRAINT "shift_code_check" CHECK ("code" ~ '^[A-Z0-9][A-Z0-9_-]{0,19}$');
ALTER TABLE "shift_version"
  ADD CONSTRAINT "shift_version_shape_check" CHECK (
    jsonb_typeof("segments") = 'array' AND jsonb_array_length("segments") BETWEEN 1 AND 4
    AND jsonb_typeof("breaks") = 'array' AND jsonb_array_length("breaks") <= 6),
  ADD CONSTRAINT "shift_version_minutes_check" CHECK ("scheduled_minutes" BETWEEN 0 AND 1440),
  ADD CONSTRAINT "shift_version_rules_check" CHECK (
    ("grace_late_min" IS NULL OR "grace_late_min" BETWEEN 0 AND 120)
    AND ("grace_early_min" IS NULL OR "grace_early_min" BETWEEN 0 AND 120)
    AND ("min_overtime_min" IS NULL OR "min_overtime_min" BETWEEN 0 AND 240));
ALTER TABLE "rotation_pattern"
  ADD CONSTRAINT "rotation_pattern_code_check" CHECK ("code" ~ '^[A-Z0-9][A-Z0-9_-]{0,19}$'),
  ADD CONSTRAINT "rotation_pattern_days_check" CHECK (
    "cycle_days" BETWEEN 1 AND 62 AND jsonb_typeof("days") = 'array'
    AND jsonb_array_length("days") = "cycle_days");
ALTER TABLE "schedule_assignment"
  ADD CONSTRAINT "schedule_assignment_dates_check" CHECK ("effective_to" IS NULL OR "effective_to" > "effective_from"),
  ADD CONSTRAINT "schedule_assignment_kind_check" CHECK (
    ("kind" = 'fixed_shift' AND "shift_id" IS NOT NULL AND "weekly_template" IS NULL
      AND "rotation_id" IS NULL AND "rotation_anchor_date" IS NULL)
    OR ("kind" = 'weekly' AND "shift_id" IS NULL AND jsonb_typeof("weekly_template") = 'array'
      AND jsonb_array_length("weekly_template") = 7 AND "rotation_id" IS NULL AND "rotation_anchor_date" IS NULL)
    OR ("kind" = 'rotation' AND "shift_id" IS NULL AND "weekly_template" IS NULL
      AND "rotation_id" IS NOT NULL AND "rotation_anchor_date" IS NOT NULL)),
  -- One assignment per employee and layer on any date (DATABASE §3.8).
  ADD CONSTRAINT "schedule_assignment_no_overlap" EXCLUDE USING gist (
    "tenant_id" WITH =, "employee_id" WITH =, "layer" WITH =,
    daterange("effective_from", "effective_to", '[)') WITH &&);
ALTER TABLE "schedule_override"
  ADD CONSTRAINT "schedule_override_reason_check" CHECK (length(btrim("reason")) BETWEEN 1 AND 500);
ALTER TABLE "attendance_event"
  ADD CONSTRAINT "attendance_event_location_check" CHECK (
    ("latitude" IS NULL) = ("longitude" IS NULL)
    AND ("latitude" IS NULL OR ("latitude" BETWEEN -90 AND 90 AND "longitude" BETWEEN -180 AND 180))
    AND ("accuracy_m" IS NULL OR "accuracy_m" >= 0)),
  ADD CONSTRAINT "attendance_event_method_check" CHECK (
    ("method" <> 'qr' OR "qr_station_id" IS NOT NULL)
    AND ("method" <> 'manual' OR length(btrim(coalesce("note", ''))) > 0)
    AND ("method" <> 'correction' OR "correction_id" IS NOT NULL)),
  ADD CONSTRAINT "attendance_event_void_check" CHECK (
    ("voided_at" IS NULL) = ("void_reason" IS NULL)
    AND ("void_reason" IS NULL OR length(btrim("void_reason")) > 0)),
  ADD CONSTRAINT "attendance_event_review_check" CHECK (
    ("review" IS DISTINCT FROM 'accepted') OR "reviewed_at" IS NOT NULL);
ALTER TABLE "attendance_day"
  ADD CONSTRAINT "attendance_day_minutes_check" CHECK (
    "scheduled_minutes" >= 0 AND "worked_minutes" >= 0 AND "late_minutes" >= 0 AND "early_minutes" >= 0
    AND "short_minutes" >= 0 AND "overtime_candidate_minutes" >= 0);
ALTER TABLE "attendance_correction"
  ADD CONSTRAINT "attendance_correction_events_check" CHECK (
    jsonb_typeof("requested_events") = 'array' AND jsonb_array_length("requested_events") BETWEEN 1 AND 12),
  ADD CONSTRAINT "attendance_correction_reason_check" CHECK (length(btrim("reason")) BETWEEN 1 AND 1000);
ALTER TABLE "overtime_record"
  ADD CONSTRAINT "overtime_record_minutes_check" CHECK (
    "candidate_minutes" >= 0 AND "approved_minutes" >= 0
    AND ("requested_minutes" IS NULL OR "requested_minutes" BETWEEN 1 AND 1440)
    AND ("limit_minutes" IS NULL OR "limit_minutes" >= 0)),
  ADD CONSTRAINT "overtime_record_status_check" CHECK (
    ("status" = 'approved' OR "approved_minutes" = 0)
    AND ("status" = 'pending' OR "decided_at" IS NOT NULL));

-- Shift versions (MODULES H): never changed; a version already in effect cannot be deleted,
-- and once a shift has a version, a new one cannot start in the past (the company's date).
CREATE FUNCTION shift_version_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE today date; has_any boolean;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'shift versions cannot be changed; add a new version' USING ERRCODE = 'check_violation';
  END IF;
  SELECT (now() AT TIME ZONE c."timezone")::date INTO today
    FROM "shift" s JOIN "company" c ON c."tenant_id" = s."tenant_id" AND c."id" = s."company_id"
    WHERE s."tenant_id" = (CASE WHEN TG_OP = 'DELETE' THEN OLD."tenant_id" ELSE NEW."tenant_id" END)
      AND s."id" = (CASE WHEN TG_OP = 'DELETE' THEN OLD."shift_id" ELSE NEW."shift_id" END);
  IF TG_OP = 'DELETE' THEN
    IF OLD."effective_from" <= today THEN
      RAISE EXCEPTION 'a shift version already in effect cannot be deleted' USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  SELECT EXISTS (SELECT 1 FROM "shift_version" v WHERE v."tenant_id" = NEW."tenant_id" AND v."shift_id" = NEW."shift_id")
    INTO has_any;
  IF has_any AND NEW."effective_from" < today THEN
    RAISE EXCEPTION 'a new shift version cannot start in the past' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "shift_version_guard" BEFORE INSERT OR UPDATE OR DELETE ON "shift_version"
  FOR EACH ROW EXECUTE FUNCTION shift_version_guard();

-- Punches are append-only (CALCULATIONS §4.2, audit): an event is never deleted, and only
-- its void columns (once) and its review (pending to accepted, once) ever change.
CREATE FUNCTION attendance_event_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'attendance events cannot be deleted; void them' USING ERRCODE = 'check_violation';
  END IF;
  IF (to_jsonb(NEW) - ARRAY['voided_at', 'voided_by', 'void_reason', 'review', 'reviewed_at', 'reviewed_by'])
     IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['voided_at', 'voided_by', 'void_reason', 'review', 'reviewed_at', 'reviewed_by']) THEN
    RAISE EXCEPTION 'attendance events cannot be changed; void them' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."voided_at" IS NOT NULL THEN
    RAISE EXCEPTION 'a voided attendance event cannot be changed' USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."review", NEW."reviewed_at", NEW."reviewed_by") IS DISTINCT FROM (OLD."review", OLD."reviewed_at", OLD."reviewed_by")
     AND NOT (OLD."review" = 'pending' AND NEW."review" = 'accepted') THEN
    RAISE EXCEPTION 'only a pending attendance event can be accepted' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "attendance_event_guard" BEFORE UPDATE OR DELETE ON "attendance_event"
  FOR EACH ROW EXECUTE FUNCTION attendance_event_guard();

-- Payroll lock (CALCULATIONS §4.1): a locked day keeps its figures. Payroll (Phase 11) sets
-- and clears the lock; clearing it is the only change allowed while it is set.
CREATE FUNCTION attendance_day_lock_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."payroll_locked" THEN
      RAISE EXCEPTION 'a payroll-locked attendance day cannot be deleted' USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD."payroll_locked" AND (NEW."payroll_locked"
     OR (to_jsonb(NEW) - ARRAY['payroll_locked', 'version']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['payroll_locked', 'version'])) THEN
    RAISE EXCEPTION 'a payroll-locked attendance day cannot be changed' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "attendance_day_lock_guard" BEFORE UPDATE OR DELETE ON "attendance_day"
  FOR EACH ROW EXECUTE FUNCTION attendance_day_lock_guard();

-- Row-level security ---------------------------------------------------------------------

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'shift', 'shift_version', 'rotation_pattern', 'schedule_assignment', 'schedule_override',
    'attendance_branch', 'attendance_event', 'qr_token_use', 'attendance_day', 'attendance_correction',
    'overtime_record'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
  END LOOP;
END $$;

-- Grants: dmhr_app ----------------------------------------------------------------------
-- Shifts and patterns are deactivated, not deleted. Versions in the future, assignments not
-- yet started, overrides and extra branches can be withdrawn. Punches are append-only: only
-- the void and review columns are writable. QR window uses are written once.

GRANT SELECT, INSERT, UPDATE ON "shift", "rotation_pattern", "attendance_day", "attendance_correction" TO dmhr_app;
GRANT SELECT, INSERT, DELETE ON "shift_version", "attendance_branch" TO dmhr_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "schedule_assignment", "schedule_override", "overtime_record" TO dmhr_app;
GRANT SELECT, INSERT ON "attendance_event", "qr_token_use" TO dmhr_app;
GRANT UPDATE ("voided_at", "voided_by", "void_reason", "review", "reviewed_at", "reviewed_by")
  ON "attendance_event" TO dmhr_app;

-- Grants: dmhr_platform ------------------------------------------------------------------

-- The day-close job (worker): closes attendance days after their close time, so missing
-- punches and absences count (CALCULATIONS §4.1), and keeps overtime candidates in step.
GRANT SELECT ON
  "shift", "shift_version", "rotation_pattern", "schedule_assignment", "schedule_override",
  "attendance_event", "work_calendar", "holiday", "company_setting_version"
  TO dmhr_platform;
GRANT SELECT, INSERT, UPDATE ON "attendance_day" TO dmhr_platform;
GRANT SELECT, INSERT, UPDATE, DELETE ON "overtime_record" TO dmhr_platform;
-- Kiosk display (D49): the paired device finds its station by credential hash, before any
-- tenant is known, and reports when it was last seen.
GRANT SELECT ON "qr_station" TO dmhr_platform;
GRANT UPDATE ("last_seen_at") ON "qr_station" TO dmhr_platform;
