import { uuid } from "@dmhr/validation";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { getLoan } from "@/server/dal/loans/loans";
import { appDb } from "@/server/db";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { LoanDetailView } from "../loan-detail";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("loans.detail"))("title") };
}

export default async function LoanPage({ params }: PageProps<"/[tenantSlug]/loans/[loanId]">) {
  const { tenantSlug, loanId } = await params;
  if (!uuid.safeParse(loanId).success) notFound();
  const ctx = await getTenantContext(tenantSlug);
  const loan = await pageRead(getLoan(appDb(), ctx, loanId));
  return <LoanDetailView slug={ctx.tenantSlug} loan={loan} canWithdraw={false} />;
}
