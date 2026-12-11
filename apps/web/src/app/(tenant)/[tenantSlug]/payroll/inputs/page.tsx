import { Badge } from "@dmhr/ui/components/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import { uuid } from "@dmhr/validation";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { EmptyState } from "@/components/page-header";
import { allows } from "@/server/context";
import { inputOptions, listInputs } from "@/server/dal/payroll/inputs";
import { runCompanies } from "@/server/dal/payroll/runs";
import { appDb } from "@/server/db";
import { getFormatter } from "@/server/format";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { CompanyPicker } from "../../leave/company-picker";
import { pickCompany, pickPeriod } from "../parts";
import { PeriodPicker } from "../period-picker";
import { AddInputDialog, DeleteInputButton, ImportInputs } from "../payroll-forms";
import { payrollTabs } from "../tabs";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("payroll"))("inputs.title") };
}

/**
 * Variable inputs of a month (MODULES J): bonuses, commissions and one-off deductions, by hand or
 * from Excel. With `runId`, the inputs of that off-cycle run.
 */
export default async function PayrollInputsPage({ params, searchParams }: PageProps<"/[tenantSlug]/payroll/inputs">) {
  const { tenantSlug } = await params;
  const ctx = await getTenantContext(tenantSlug);
  if (!payrollTabs(ctx).inputs) notFound();
  const db = appDb();
  const t = await getTranslations("payroll.inputs");
  const companies = await pageRead(runCompanies(db, ctx));
  if (companies.length === 0) return <EmptyState title={t("noCompany")} />;
  const sp = await searchParams;
  const companyId = pickCompany(sp.companyId, companies);
  const period = pickPeriod(sp.period, ctx);
  const runId = typeof sp.runId === "string" && uuid.safeParse(sp.runId).success ? sp.runId : undefined;
  const rows = await pageRead(listInputs(db, ctx, { companyId, period, runId }));
  const canManage = allows(ctx, "payroll.input.manage");
  const options = canManage ? await pageRead(inputOptions(db, ctx, companyId, period)) : null;
  const ar = (await getLocale()) === "ar";
  const f = await getFormatter();
  const slug = ctx.tenantSlug;
  return (
    <div className="flex flex-col gap-4">
      <CompanyPicker
        companies={companies.map((c) => ({ id: c.id, name: ar ? c.nameAr : c.nameEn }))}
        current={companyId}
        href={(id) => `/${slug}/payroll/inputs?companyId=${id}&period=${period}`}
        label={t("companies")}
      />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <PeriodPicker
          action={`/${slug}/payroll/inputs`}
          period={period}
          hidden={{ companyId, ...(runId ? { runId } : {}) }}
        />
        {options ? (
          <AddInputDialog
            slug={slug}
            companyId={companyId}
            period={period}
            runId={runId}
            employees={options.employees.map((e) => ({
              value: e.id,
              label: `${e.number} · ${ar ? e.nameAr : e.nameEn}`,
            }))}
            components={options.components.map((c) => ({
              value: c.id,
              label: `${ar ? c.nameAr : c.nameEn} (${c.code})`,
            }))}
          />
        ) : null}
      </div>
      {runId ? <p className="text-muted-foreground">{t("offCycleNote")}</p> : null}
      {rows.length === 0 ? (
        <EmptyState title={t("empty")} body={t("emptyBody")} />
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("employee")}</TableHead>
                <TableHead>{t("component")}</TableHead>
                <TableHead className="text-end">{t("amount")}</TableHead>
                <TableHead>{t("note")}</TableHead>
                <TableHead>{t("source")}</TableHead>
                {canManage ? (
                  <TableHead>
                    <span className="sr-only">{t("actions")}</span>
                  </TableHead>
                ) : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell>
                    {ar ? r.nameAr : r.nameEn}
                    <bdi className="block font-mono text-caption text-muted-foreground">{r.employeeNumber}</bdi>
                  </TableCell>
                  <TableCell>
                    {ar ? r.componentNameAr : r.componentNameEn}{" "}
                    <Badge variant={r.kind === "earning" ? "success" : "warning"}>{t(`kinds.${r.kind}`)}</Badge>
                  </TableCell>
                  <TableCell className="text-end tabular">{f.money(r.amount)}</TableCell>
                  <TableCell>{r.note}</TableCell>
                  <TableCell>{t(`sources.${r.source}`)}</TableCell>
                  {canManage ? (
                    <TableCell className="text-end">
                      <DeleteInputButton
                        slug={slug}
                        inputId={r.id}
                        label={`${ar ? r.nameAr : r.nameEn} · ${r.componentCode}`}
                      />
                    </TableCell>
                  ) : null}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {canManage && !runId ? (
        <ImportInputs
          slug={slug}
          companyId={companyId}
          period={period}
          templateHref={`/${slug}/payroll/inputs/template`}
        />
      ) : null}
    </div>
  );
}
