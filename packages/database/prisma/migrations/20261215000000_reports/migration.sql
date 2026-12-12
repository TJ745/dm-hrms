-- Phase 16: reports and analytics (Module Q; D77–D80).
-- Report exports built by the worker as the requesting member, kept 7 days.
-- CreateEnum
CREATE TYPE "report_export_format" AS ENUM ('xlsx', 'pdf');

-- CreateEnum
CREATE TYPE "report_export_status" AS ENUM ('queued', 'running', 'ready', 'failed', 'expired');

-- AlterEnum
ALTER TYPE "file_purpose" ADD VALUE 'report_export';

-- CreateTable
CREATE TABLE "report_export" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "report_code" TEXT NOT NULL,
    "format" "report_export_format" NOT NULL,
    "params" JSONB NOT NULL,
    "locale" TEXT NOT NULL,
    "status" "report_export_status" NOT NULL DEFAULT 'queued',
    "row_count" INTEGER,
    "file_id" UUID,
    "error" TEXT,
    "started_at" TIMESTAMPTZ,
    "finished_at" TIMESTAMPTZ,
    "expires_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "report_export_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "report_export_tenant_id_membership_id_created_at_idx" ON "report_export"("tenant_id", "membership_id", "created_at");

-- CreateIndex
CREATE INDEX "report_export_status_expires_at_idx" ON "report_export"("status", "expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "report_export_tenant_id_id_key" ON "report_export"("tenant_id", "id");

-- AddForeignKey
ALTER TABLE "report_export" ADD CONSTRAINT "report_export_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_export" ADD CONSTRAINT "report_export_tenant_id_membership_id_fkey" FOREIGN KEY ("tenant_id", "membership_id") REFERENCES "tenant_membership"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_export" ADD CONSTRAINT "report_export_tenant_id_file_id_fkey" FOREIGN KEY ("tenant_id", "file_id") REFERENCES "file_object"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Checks
ALTER TABLE "report_export"
  ADD CONSTRAINT "report_export_report_code_check" CHECK ("report_code" ~ '^[a-z]+\.[a-zA-Z]{2,40}$'),
  ADD CONSTRAINT "report_export_locale_check" CHECK ("locale" IN ('ar', 'en')),
  ADD CONSTRAINT "report_export_ready_check" CHECK ("status" <> 'ready' OR ("file_id" IS NOT NULL AND "expires_at" IS NOT NULL));

-- Row-level security (class T)
ALTER TABLE "report_export" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "report_export" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "report_export"
  USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant());

-- The web app records requests and serves downloads; the worker builds exports as the member
-- through the app role, so RLS applies to every report query (ARCHITECTURE §30).
GRANT SELECT, INSERT, UPDATE ON "report_export" TO dmhr_app;
-- The hourly sweep expires old exports across tenants and deletes their files.
GRANT SELECT ON "report_export" TO dmhr_platform;
GRANT UPDATE ("status", "updated_at") ON "report_export" TO dmhr_platform;
