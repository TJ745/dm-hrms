import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { EmptyState } from "@/components/page-header";
import { allows, usable } from "@/server/context";
import { listEmployeeLoans, loanRequestOptions } from "@/server/dal/loans/loans";
import { appDb } from "@/server/db";
import { pageRead } from "@/server/tenant-context";
import { LoanTable } from "../../loans/loan-list";
import { RequestLoanDialog } from "../../loans/loan-forms";
import { loadMe } from "../load";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("me.tabs"))("loans") };
}

/** The employee's own loans and advances, and a new request (MODULES K, D59). */
export default async function MyLoansPage({ params }: PageProps<"/[tenantSlug]/me/loans">) {
  const { tenantSlug } = await params;
  const { ctx, employee } = await loadMe(tenantSlug);
  if (!employee || !usable(ctx, "self.loan.view")) notFound();
  const db = appDb();
  const rows = await pageRead(listEmployeeLoans(db, ctx, employee.id));
  const options = allows(ctx, "self.loan.request") ? await loanRequestOptions(db, ctx).catch(() => null) : null;
  const t = await getTranslations("loans");
  const slug = ctx.tenantSlug;
  return (
    <div className="flex flex-col gap-4">
      {options ? (
        <div className="flex justify-end">
          <RequestLoanDialog slug={slug} options={options} />
        </div>
      ) : null}
      {rows.length === 0 ? (
        <EmptyState title={t("list.mineEmpty")} />
      ) : (
        <LoanTable rows={rows} href={(id) => `/${slug}/me/loans/${id}`} showEmployee={false} />
      )}
    </div>
  );
}
