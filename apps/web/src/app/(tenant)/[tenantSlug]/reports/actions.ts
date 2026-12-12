"use server";

import "server-only";
import { exportRequestSchema } from "@dmhr/reports";
import { getLocale } from "next-intl/server";
import { startReportExport } from "@/server/dal/reports";
import { appDb } from "@/server/db";
import { formObject, withoutEmpty } from "@/server/form-data";
import { tenantAction } from "@/server/tenant-action";

// Reports (API_AND_SERVER_ACTIONS §4 "Reports", Phase 16). The DAL checks report.export, the
// report's own permission and module, and audits the request; the worker builds the file (D79).

export async function startReportExportAction(slug: string, _prev: unknown, fd: FormData) {
  const locale = (await getLocale()) === "ar" ? "ar" : "en";
  const input = withoutEmpty(formObject(fd), ["companyId", "branchId", "departmentId", "groupBy"]);
  return tenantAction(
    slug,
    exportRequestSchema,
    input,
    (ctx, d) => startReportExport(appDb(), ctx, { ...d, locale }),
    "/reports",
  );
}
