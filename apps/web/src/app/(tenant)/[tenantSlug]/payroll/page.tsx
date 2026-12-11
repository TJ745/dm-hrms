import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { EmptyState } from "@/components/page-header";
import { Pager } from "@/components/pager";
import { allows } from "@/server/context";
import { listRuns, runCompanies } from "@/server/dal/payroll/runs";
import { appDb } from "@/server/db";
import { getFormatter } from "@/server/format";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { CompanyPicker } from "../leave/company-picker";
import { RunStatusBadge, pickCompany, pickPeriod } from "./parts";
import { CreateRunDialog } from "./payroll-forms";
import { payrollTabs } from "./tabs";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("payroll"))("runs.title") };
}

/** A company's payroll runs (MODULES J), newest period first. */
export default async function PayrollRunsPage({ params, searchParams }: PageProps<"/[tenantSlug]/payroll">) {
  const { tenantSlug } = await params;
  const ctx = await getTenantContext(tenantSlug);
  if (!payrollTabs(ctx).runs) notFound();
  const db = appDb();
  const t = await getTranslations("payroll.runs");
  const companies = await pageRead(runCompanies(db, ctx));
  if (companies.length === 0) return <EmptyState title={t("noCompany")} />;
  const sp = await searchParams;
  const companyId = pickCompany(sp.companyId, companies);
  const page = Math.max(1, Number(sp.page) || 1);
  const { rows, total } = await pageRead(listRuns(db, ctx, { companyId, page }));
  const ar = (await getLocale()) === "ar";
  const f = await getFormatter();
  const slug = ctx.tenantSlug;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <CompanyPicker
          companies={companies.map((c) => ({ id: c.id, name: ar ? c.nameAr : c.nameEn }))}
          current={companyId}
          href={(id) => `/${slug}/payroll?companyId=${id}`}
          label={t("companies")}
        />
        {allows(ctx, "payroll.run.process") ? (
          <CreateRunDialog slug={slug} companyId={companyId} period={pickPeriod(undefined, ctx)} />
        ) : null}
      </div>
      {rows.length === 0 ? (
        <EmptyState title={t("empty")} body={t("emptyBody")} />
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("period")}</TableHead>
                <TableHead>{t("type")}</TableHead>
                <TableHead>{t("status")}</TableHead>
                <TableHead className="text-end">{t("employees")}</TableHead>
                <TableHead className="text-end">{t("net")}</TableHead>
                <TableHead>{t("created")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell>
                    <Link
                      className="font-medium underline-offset-4 hover:underline"
                      href={`/${slug}/payroll/runs/${r.id}`}
                    >
                      <bdi className="tabular">{r.period}</bdi>
                    </Link>
                  </TableCell>
                  <TableCell>{t(`types.${r.type}`)}</TableCell>
                  <TableCell>
                    <RunStatusBadge status={r.status} />
                  </TableCell>
                  <TableCell className="text-end tabular">{f.number(r.employeeCount)}</TableCell>
                  <TableCell className="text-end tabular">{f.money(r.totalNet)}</TableCell>
                  <TableCell>{f.date(r.createdAt)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <Pager
        page={page}
        hasMore={page * 24 < total}
        href={(p) => `/${slug}/payroll?companyId=${companyId}&page=${p}`}
      />
    </div>
  );
}
