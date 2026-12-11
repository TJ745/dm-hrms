import { uuid } from "@dmhr/validation";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { usable } from "@/server/context";
import { getPayslip } from "@/server/dal/payroll/payslips";
import { appDb } from "@/server/db";
import { pageRead } from "@/server/tenant-context";
import { PayslipPage } from "../../../payroll/payslip-page";
import { loadMe } from "../../load";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("payroll.payslip"))("title") };
}

/** One of the employee's payslips; opening it is recorded (first view). */
export default async function MyPayslipPage({ params }: PageProps<"/[tenantSlug]/me/payslips/[payslipId]">) {
  const { tenantSlug, payslipId } = await params;
  if (!uuid.safeParse(payslipId).success) notFound();
  const { ctx, employee } = await loadMe(tenantSlug);
  if (!employee || !usable(ctx, "self.payslip.view")) notFound();
  const slip = await pageRead(getPayslip(appDb(), ctx, payslipId));
  return <PayslipPage slug={ctx.tenantSlug} slip={slip} />;
}
