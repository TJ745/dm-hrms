import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { EmptyState } from "@/components/page-header";
import { listEmployeeLoans, loanRequestOptions } from "@/server/dal/loans/loans";
import { appDb } from "@/server/db";
import { pageRead } from "@/server/tenant-context";
import { LoanTable } from "../../../loans/loan-list";
import { RequestLoanDialog } from "../../../loans/loan-forms";
import { loadEmployee } from "../load";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("employees.tabs"))("loans") };
}

/** One employee's loans and advances; a `loan.manage` holder can request one on their behalf. */
export default async function EmployeeLoansPage({ params }: PageProps<"/[tenantSlug]/employees/[employeeId]/loans">) {
  const { tenantSlug, employeeId } = await params;
  const { ctx, employee } = await loadEmployee(tenantSlug, employeeId);
  if (!employee.can.loans) notFound();
  const db = appDb();
  const rows = await pageRead(listEmployeeLoans(db, ctx, employee.id));
  const options = await loanRequestOptions(db, ctx, employee.id).catch(() => null);
  const t = await getTranslations("loans.list");
  const slug = ctx.tenantSlug;
  return (
    <div className="flex flex-col gap-4">
      {options && employee.status !== "exited" ? (
        <div className="flex justify-end">
          <RequestLoanDialog slug={slug} options={options} onBehalf />
        </div>
      ) : null}
      {rows.length === 0 ? (
        <EmptyState title={t("empty")} />
      ) : (
        <LoanTable rows={rows} href={(id) => `/${slug}/loans/${id}`} showEmployee={false} />
      )}
    </div>
  );
}
