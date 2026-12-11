import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { EmptyState } from "@/components/page-header";
import { usable } from "@/server/context";
import { listMyPayslips } from "@/server/dal/payroll/payslips";
import { mySettlements } from "@/server/dal/settlements/settlements";
import { appDb } from "@/server/db";
import { getFormatter } from "@/server/format";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { PayslipTable } from "../../payroll/payslip-table";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("me.tabs"))("payslips") };
}

/**
 * The employee's own published payslips (MODULES J) and final settlement statements (MODULES L).
 * An employee who has left keeps this page, and only this one, for the company's set period.
 */
export default async function MyPayslipsPage({ params }: PageProps<"/[tenantSlug]/me/payslips">) {
  const { tenantSlug } = await params;
  const ctx = await getTenantContext(tenantSlug);
  if (!ctx.employeeId || !usable(ctx, "self.payslip.view")) notFound();
  const db = appDb();
  const [rows, settlements] = await Promise.all([pageRead(listMyPayslips(db, ctx)), pageRead(mySettlements(db, ctx))]);
  const t = await getTranslations("payroll.payslip");
  const ts = await getTranslations("settlements.mine");
  const f = await getFormatter();
  const slug = ctx.tenantSlug;
  return (
    <div className="flex flex-col gap-6">
      {settlements.length > 0 ? (
        <section aria-labelledby="my-settlement" className="flex flex-col gap-2">
          <h2 id="my-settlement" className="text-h3 font-semibold">
            {ts("title")}
          </h2>
          <ul className="flex flex-col gap-2">
            {settlements.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center gap-3 rounded-lg border bg-card p-3">
                <span>{ts("lastDay", { date: f.date(new Date(`${s.lastWorkingDay}T12:00:00Z`)) })}</span>
                <span className="font-semibold tabular">{f.money(s.total)}</span>
                {s.hasStatement ? (
                  <Link className="underline" href={`/${slug}/settlements/${s.id}/statement`}>
                    {ts("download")}
                  </Link>
                ) : (
                  <span className="text-caption text-muted-foreground">{ts("pending")}</span>
                )}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {rows.length === 0 ? (
        <EmptyState title={t("none")} />
      ) : (
        <PayslipTable slug={slug} rows={rows} href={(id) => `/${slug}/me/payslips/${id}`} />
      )}
    </div>
  );
}
