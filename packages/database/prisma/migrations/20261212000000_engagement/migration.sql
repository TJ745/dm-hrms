-- Phase 13: employee and manager portals (MODULES M, N; D65–D68). HR requests and announcements
-- (DATABASE §3.15); profile change requests are employee events (D65).

-- CreateEnum
CREATE TYPE "hr_request_status" AS ENUM ('pending', 'approved', 'fulfilled', 'rejected', 'cancelled');

-- AlterEnum
ALTER TYPE "file_purpose" ADD VALUE 'hr_request_response';

-- DropIndex
DROP INDEX "employee_event_pending_key";

-- CreateTable
CREATE TABLE "hr_request_type" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name_ar" TEXT NOT NULL,
    "name_en" TEXT NOT NULL,
    "description_ar" TEXT,
    "description_en" TEXT,
    "form_schema" JSONB NOT NULL,
    "requires_response_file" BOOLEAN NOT NULL DEFAULT true,
    "preset_code" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_by" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "hr_request_type_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hr_request" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "type_id" UUID NOT NULL,
    "payload" JSONB NOT NULL,
    "status" "hr_request_status" NOT NULL DEFAULT 'pending',
    "workflow_instance_id" UUID,
    "requested_by" UUID NOT NULL,
    "response_file_id" UUID,
    "response_note" TEXT,
    "fulfilled_by" UUID,
    "fulfilled_at" TIMESTAMPTZ,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "hr_request_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "announcement" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "title_ar" TEXT NOT NULL,
    "title_en" TEXT NOT NULL,
    "body_ar" TEXT NOT NULL,
    "body_en" TEXT NOT NULL,
    "audience" JSONB NOT NULL,
    "publish_at" TIMESTAMPTZ NOT NULL,
    "expires_at" TIMESTAMPTZ,
    "requires_ack" BOOLEAN NOT NULL DEFAULT false,
    "notified_at" TIMESTAMPTZ,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_by" UUID NOT NULL,
    "updated_by" UUID,
    "deleted_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "announcement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "announcement_ack" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "announcement_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "acked_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "announcement_ack_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "hr_request_type_tenant_id_id_key" ON "hr_request_type"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "hr_request_type_tenant_id_company_id_code_key" ON "hr_request_type"("tenant_id", "company_id", "code");

-- CreateIndex
CREATE INDEX "hr_request_tenant_id_employee_id_created_at_idx" ON "hr_request"("tenant_id", "employee_id", "created_at");

-- CreateIndex
CREATE INDEX "hr_request_tenant_id_status_created_at_idx" ON "hr_request"("tenant_id", "status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "hr_request_tenant_id_id_key" ON "hr_request"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "announcement_tenant_id_publish_at_idx" ON "announcement"("tenant_id", "publish_at");

-- CreateIndex
CREATE INDEX "announcement_unnotified_idx" ON "announcement"("publish_at") WHERE ((notified_at IS NULL) AND (deleted_at IS NULL));

-- CreateIndex
CREATE UNIQUE INDEX "announcement_tenant_id_id_key" ON "announcement"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "announcement_ack_tenant_id_id_key" ON "announcement_ack"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "announcement_ack_tenant_id_announcement_id_membership_id_key" ON "announcement_ack"("tenant_id", "announcement_id", "membership_id");

-- CreateIndex
CREATE UNIQUE INDEX "employee_event_pending_key" ON "employee_event"("tenant_id", "employee_id") WHERE ((status = ANY (ARRAY['pending'::employee_event_status, 'approved'::employee_event_status])) AND (type <> 'profile_change'::employee_event_type));

-- CreateIndex
CREATE UNIQUE INDEX "employee_event_profile_change_pending_key" ON "employee_event"("tenant_id", "employee_id", "type") WHERE ((type = 'profile_change'::employee_event_type) AND (status = 'pending'::employee_event_status));

-- AddForeignKey
ALTER TABLE "hr_request_type" ADD CONSTRAINT "hr_request_type_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_request_type" ADD CONSTRAINT "hr_request_type_tenant_id_company_id_fkey" FOREIGN KEY ("tenant_id", "company_id") REFERENCES "company"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_request" ADD CONSTRAINT "hr_request_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_request" ADD CONSTRAINT "hr_request_tenant_id_company_id_fkey" FOREIGN KEY ("tenant_id", "company_id") REFERENCES "company"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_request" ADD CONSTRAINT "hr_request_tenant_id_employee_id_fkey" FOREIGN KEY ("tenant_id", "employee_id") REFERENCES "employee"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_request" ADD CONSTRAINT "hr_request_tenant_id_type_id_fkey" FOREIGN KEY ("tenant_id", "type_id") REFERENCES "hr_request_type"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_request" ADD CONSTRAINT "hr_request_tenant_id_response_file_id_fkey" FOREIGN KEY ("tenant_id", "response_file_id") REFERENCES "file_object"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "announcement" ADD CONSTRAINT "announcement_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "announcement_ack" ADD CONSTRAINT "announcement_ack_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "announcement_ack" ADD CONSTRAINT "announcement_ack_tenant_id_announcement_id_fkey" FOREIGN KEY ("tenant_id", "announcement_id") REFERENCES "announcement"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "announcement_ack" ADD CONSTRAINT "announcement_ack_tenant_id_membership_id_fkey" FOREIGN KEY ("tenant_id", "membership_id") REFERENCES "tenant_membership"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Checks ---------------------------------------------------------------------------------

ALTER TABLE "hr_request_type"
  ADD CONSTRAINT "hr_request_type_code_check" CHECK ("code" ~ '^[a-z0-9_]{2,40}$'),
  ADD CONSTRAINT "hr_request_type_name_check" CHECK (char_length("name_ar") BETWEEN 1 AND 120 AND char_length("name_en") BETWEEN 1 AND 120),
  ADD CONSTRAINT "hr_request_type_version_check" CHECK ("version" >= 1);
ALTER TABLE "hr_request"
  ADD CONSTRAINT "hr_request_fulfilled_check" CHECK (("status" = 'fulfilled') = ("fulfilled_at" IS NOT NULL)),
  ADD CONSTRAINT "hr_request_note_check" CHECK ("response_note" IS NULL OR char_length("response_note") BETWEEN 1 AND 1000),
  ADD CONSTRAINT "hr_request_version_check" CHECK ("version" >= 1);
ALTER TABLE "announcement"
  ADD CONSTRAINT "announcement_title_check" CHECK (char_length("title_ar") BETWEEN 1 AND 200 AND char_length("title_en") BETWEEN 1 AND 200),
  ADD CONSTRAINT "announcement_body_check" CHECK (char_length("body_ar") BETWEEN 1 AND 5000 AND char_length("body_en") BETWEEN 1 AND 5000),
  ADD CONSTRAINT "announcement_dates_check" CHECK ("expires_at" IS NULL OR "expires_at" > "publish_at"),
  ADD CONSTRAINT "announcement_version_check" CHECK ("version" >= 1);

-- Preset HR request types for companies that already exist (D66) ----------------------------
-- New companies get them when created. Kept in step with HR_REQUEST_PRESETS (@dmhr/validation).

ALTER TABLE "company" NO FORCE ROW LEVEL SECURITY;

INSERT INTO "hr_request_type" ("tenant_id", "id", "company_id", "code", "name_ar", "name_en", "form_schema",
  "requires_response_file", "preset_code", "updated_at")
SELECT c."tenant_id", gen_random_uuid(), c."id", p.code, p.name_ar, p.name_en, p.form_schema::jsonb, p.response, p.code, now()
FROM "company" c
CROSS JOIN (VALUES
  ('salary_certificate', 'شهادة راتب', 'Salary certificate',
   '{"fields": [{"key": "addressedTo", "kind": "text", "labelAr": "الجهة الموجّه إليها", "labelEn": "Addressed to", "required": true}, {"key": "purpose", "kind": "text", "labelAr": "الغرض", "labelEn": "Purpose", "required": false}]}',
   true),
  ('experience_letter', 'شهادة خبرة', 'Experience letter',
   '{"fields": [{"key": "addressedTo", "kind": "text", "labelAr": "الجهة الموجّه إليها", "labelEn": "Addressed to", "required": false}, {"key": "language", "kind": "select", "labelAr": "اللغة", "labelEn": "Language", "required": true, "options": [{"value": "ar", "labelAr": "العربية", "labelEn": "Arabic"}, {"value": "en", "labelAr": "الإنجليزية", "labelEn": "English"}]}]}',
   true),
  ('general_request', 'طلب عام', 'General request',
   '{"fields": [{"key": "details", "kind": "textarea", "labelAr": "التفاصيل", "labelEn": "Details", "required": true}]}',
   false)
) AS p(code, name_ar, name_en, form_schema, response)
WHERE NOT EXISTS (
  SELECT 1 FROM "hr_request_type" x WHERE x."tenant_id" = c."tenant_id" AND x."company_id" = c."id" AND x."code" = p.code);

ALTER TABLE "company" FORCE ROW LEVEL SECURITY;

-- Row-level security ---------------------------------------------------------------------

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['hr_request_type', 'hr_request', 'announcement', 'announcement_ack'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
  END LOOP;
END $$;

-- Grants: dmhr_app ----------------------------------------------------------------------
-- Types are deactivated, requests cancelled and announcements soft-deleted: nothing is deleted.
-- Acknowledgements are only added.

GRANT SELECT, INSERT, UPDATE ON "hr_request_type", "hr_request", "announcement" TO dmhr_app;
GRANT SELECT, INSERT ON "announcement_ack" TO dmhr_app;

-- Grants: dmhr_platform ------------------------------------------------------------------
-- The worker notifies an announcement's audience once it is published (MODULES P).
GRANT SELECT, UPDATE ("notified_at", "updated_at") ON "announcement" TO dmhr_platform;
