import { LOAN_STATUSES } from "@dmhr/validation";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { EmptyState } from "@/components/page-header";
import { Pager } from "@/components/pager";
import { LOANS_PAGE, listLoans } from "@/server/dal/loans/loans";
import { appDb } from "@/server/db";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { LoanTable } from "./loan-list";
import { loanTabs } from "./tabs";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("loans"))("title") };
}

/** Loans and advances of the employees in the member's scope (MODULES K). */
export default async function LoansPage({ params, searchParams }: PageProps<"/[tenantSlug]/loans">) {
  const { tenantSlug } = await params;
  const ctx = await getTenantContext(tenantSlug);
  if (!loanTabs(ctx).list) notFound();
  const sp = await searchParams;
  const status =
    typeof sp.status === "string" && (LOAN_STATUSES as readonly string[]).includes(sp.status) ? sp.status : null;
  const page = Math.max(1, Number(sp.page) || 1);
  const { rows, total } = await pageRead(listLoans(appDb(), ctx, { status, page }));
  const t = await getTranslations("loans");
  const slug = ctx.tenantSlug;
  const qs = (s: string | null, p = 1) => `/${slug}/loans?${s ? `status=${s}&` : ""}page=${p}`;
  return (
    <div className="flex flex-col gap-4">
      <nav aria-label={t("list.filter")}>
        <ul className="flex flex-wrap gap-2">
          {[null, ...LOAN_STATUSES].map((s) => (
            <li key={s ?? "all"}>
              <Link
                href={qs(s)}
                aria-current={s === status ? "page" : undefined}
                className={`inline-flex rounded-md border px-3 py-1.5 ${s === status ? "border-primary font-medium" : "bg-card hover:bg-muted"}`}
              >
                {s ? t(`statuses.${s}`) : t("list.all")}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      {rows.length === 0 ? (
        <EmptyState title={t("list.empty")} />
      ) : (
        <LoanTable rows={rows} href={(id) => `/${slug}/loans/${id}`} showEmployee />
      )}
      <Pager page={page} hasMore={page * LOANS_PAGE < total} href={(p) => qs(status, p)} />
    </div>
  );
}
