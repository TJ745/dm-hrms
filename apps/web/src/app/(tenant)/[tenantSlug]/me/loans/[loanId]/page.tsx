import { uuid } from "@dmhr/validation";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { usable } from "@/server/context";
import { getLoan } from "@/server/dal/loans/loans";
import { appDb } from "@/server/db";
import { pageRead } from "@/server/tenant-context";
import { LoanDetailView } from "../../../loans/loan-detail";
import { loadMe } from "../../load";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("loans.detail"))("title") };
}

export default async function MyLoanPage({ params }: PageProps<"/[tenantSlug]/me/loans/[loanId]">) {
  const { tenantSlug, loanId } = await params;
  if (!uuid.safeParse(loanId).success) notFound();
  const { ctx, employee } = await loadMe(tenantSlug);
  if (!employee || !usable(ctx, "self.loan.view")) notFound();
  const loan = await pageRead(getLoan(appDb(), ctx, loanId));
  return <LoanDetailView slug={ctx.tenantSlug} loan={loan} canWithdraw={loan.own} />;
}
