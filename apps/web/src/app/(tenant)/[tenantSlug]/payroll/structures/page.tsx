import { Badge } from "@dmhr/ui/components/badge";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { EmptyState } from "@/components/page-header";
import { allows } from "@/server/context";
import { listComponents, listStructures, payrollCompanyOptions } from "@/server/dal/payroll/setup";
import { appDb } from "@/server/db";
import { getFormatter } from "@/server/format";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { CompanyPicker } from "../../leave/company-picker";
import { pickCompany } from "../parts";
import { CreateStructureDialog, EditStructureDialog } from "../payroll-forms";
import { payrollTabs } from "../tabs";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("payroll"))("structures.title") };
}

/** Salary structures: templates that fill a salary's lines (amounts, or a percentage of another line). */
export default async function PayrollStructuresPage({
  params,
  searchParams,
}: PageProps<"/[tenantSlug]/payroll/structures">) {
  const { tenantSlug } = await params;
  const ctx = await getTenantContext(tenantSlug);
  if (!payrollTabs(ctx).structures) notFound();
  const db = appDb();
  const t = await getTranslations("payroll.structures");
  const companies = await pageRead(payrollCompanyOptions(db, ctx));
  if (companies.length === 0) return <EmptyState title={t("noCompany")} />;
  const companyId = pickCompany((await searchParams).companyId, companies);
  const [structures, components] = await Promise.all([
    pageRead(listStructures(db, ctx, companyId)),
    pageRead(listComponents(db, ctx, companyId)),
  ]);
  const ar = (await getLocale()) === "ar";
  const f = await getFormatter();
  const slug = ctx.tenantSlug;
  const canManage = allows(ctx, "payroll.setup.manage");
  const name = (id: string | null) => {
    const c = components.find((x) => x.id === id);
    return c ? (ar ? c.nameAr : c.nameEn) : "";
  };
  const fixed = components
    .filter((c) => c.nature === "fixed" && c.active)
    .map((c) => ({ value: c.id, label: `${ar ? c.nameAr : c.nameEn} (${c.code})` }));
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <CompanyPicker
          companies={companies.map((c) => ({ id: c.id, name: ar ? c.nameAr : c.nameEn }))}
          current={companyId}
          href={(id) => `/${slug}/payroll/structures?companyId=${id}`}
          label={t("companies")}
        />
        {canManage ? <CreateStructureDialog slug={slug} companyId={companyId} components={fixed} /> : null}
      </div>
      {structures.length === 0 ? (
        <EmptyState title={t("empty")} />
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {structures.map((s) => {
            const label = ar ? s.nameAr : s.nameEn;
            return (
              <li key={s.id} className="flex flex-col gap-2 rounded-lg border bg-card p-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h2 className="font-semibold">{label}</h2>
                    <bdi className="font-mono text-caption text-muted-foreground">{s.code}</bdi>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant={s.active ? "success" : "neutral"}>{s.active ? t("active") : t("inactive")}</Badge>
                    {canManage ? (
                      <EditStructureDialog slug={slug} structure={s} components={fixed} label={label} />
                    ) : null}
                  </div>
                </div>
                <ul className="flex flex-col gap-1">
                  {s.lines.map((l) => (
                    <li key={l.componentId}>
                      {name(l.componentId)}:{" "}
                      {l.calc === "amount"
                        ? t("lineAmount")
                        : t("linePercent", { percent: f.number(l.percent ?? 0), of: name(l.ofComponentId) })}
                    </li>
                  ))}
                </ul>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
