import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { EmptyState } from "@/components/page-header";
import { usable } from "@/server/context";
import { listMyPayslips } from "@/server/dal/payroll/payslips";
import { appDb } from "@/server/db";
import { pageRead } from "@/server/tenant-context";
import { PayslipTable } from "../../payroll/payslip-table";
import { loadMe } from "../load";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("me.tabs"))("payslips") };
}

/** The employee's own published payslips (MODULES J). */
export default async function MyPayslipsPage({ params }: PageProps<"/[tenantSlug]/me/payslips">) {
  const { tenantSlug } = await params;
  const { ctx, employee } = await loadMe(tenantSlug);
  if (!employee || !usable(ctx, "self.payslip.view")) notFound();
  const rows = await pageRead(listMyPayslips(appDb(), ctx));
  const t = await getTranslations("payroll.payslip");
  if (rows.length === 0) return <EmptyState title={t("none")} />;
  return <PayslipTable slug={ctx.tenantSlug} rows={rows} href={(id) => `/${ctx.tenantSlug}/me/payslips/${id}`} />;
}
