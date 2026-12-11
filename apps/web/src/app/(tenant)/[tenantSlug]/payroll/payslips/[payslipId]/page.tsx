import { uuid } from "@dmhr/validation";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { getPayslip } from "@/server/dal/payroll/payslips";
import { appDb } from "@/server/db";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { PayslipPage } from "../../payslip-page";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("payroll.payslip"))("title") };
}

/** A payslip as payroll staff see it (with employer costs). */
export default async function StaffPayslipPage({ params }: PageProps<"/[tenantSlug]/payroll/payslips/[payslipId]">) {
  const { tenantSlug, payslipId } = await params;
  if (!uuid.safeParse(payslipId).success) notFound();
  const ctx = await getTenantContext(tenantSlug);
  const slip = await pageRead(getPayslip(appDb(), ctx, payslipId));
  return <PayslipPage slug={ctx.tenantSlug} slip={slip} />;
}
