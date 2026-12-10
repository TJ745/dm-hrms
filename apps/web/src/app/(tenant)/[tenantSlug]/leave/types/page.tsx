import { Badge } from "@dmhr/ui/components/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import { uuid } from "@dmhr/validation";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { EmptyState } from "@/components/page-header";
import { allows } from "@/server/context";
import { leaveCompanyOptions, listLeaveTypes } from "@/server/dal/leave/types";
import { appDb } from "@/server/db";
import { getFormatter } from "@/server/format";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { CompanyPicker } from "../company-picker";
import { CreateLeaveTypeDialog, EditLeaveTypeDialog } from "../leave-forms";
import { Amount } from "../parts";
import { leaveTabs } from "../tabs";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("leave"))("types.title") };
}

/** A company's leave types (MODULES I): the Saudi presets (D54) and its own. */
export default async function LeaveTypesPage({ params, searchParams }: PageProps<"/[tenantSlug]/leave/types">) {
  const { tenantSlug } = await params;
  const ctx = await getTenantContext(tenantSlug);
  if (!leaveTabs(ctx).types) notFound();
  const db = appDb();
  const companies = await pageRead(leaveCompanyOptions(db, ctx));
  const t = await getTranslations("leave.types");
  if (companies.length === 0) return <EmptyState title={t("noCompany")} />;
  const asked = (await searchParams).companyId;
  const companyId =
    typeof asked === "string" && uuid.safeParse(asked).success && companies.some((c) => c.id === asked)
      ? asked
      : companies[0]!.id;
  const types = await pageRead(listLeaveTypes(db, ctx, { companyId }));
  const ar = (await getLocale()) === "ar";
  const f = await getFormatter();
  const slug = ctx.tenantSlug;
  // The DAL checks the company too; this only decides which buttons to show.
  const canManage = allows(ctx, "leave.type.manage");
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <CompanyPicker
          companies={companies.map((c) => ({ id: c.id, name: ar ? c.nameAr : c.nameEn }))}
          current={companyId}
          href={(id) => `/${slug}/leave/types?companyId=${id}`}
          label={t("companies")}
        />
        {canManage ? <CreateLeaveTypeDialog slug={slug} companyId={companyId} /> : null}
      </div>
      {types.length === 0 ? (
        <EmptyState title={t("empty")} />
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("name")}</TableHead>
                <TableHead>{t("category")}</TableHead>
                <TableHead>{t("unit")}</TableHead>
                <TableHead>{t("pay")}</TableHead>
                <TableHead>{t("rules")}</TableHead>
                <TableHead>{t("status")}</TableHead>
                {canManage ? (
                  <TableHead>
                    <span className="sr-only">{t("actions")}</span>
                  </TableHead>
                ) : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {types.map((lt) => {
                const label = ar ? lt.nameAr : lt.nameEn;
                const rules: string[] = [];
                if (lt.usesBalance) rules.push(t("rule.balance"));
                if (lt.requiresAttachment) rules.push(t("rule.attachment"));
                if (!lt.allowAdvance) rules.push(t("rule.noAdvance"));
                if (lt.gender) rules.push(t(`genders.${lt.gender}`));
                if (lt.minServiceMonths) rules.push(t("rule.service", { months: f.number(lt.minServiceMonths) }));
                if (lt.oncePerEmployment) rules.push(t("rule.once"));
                return (
                  <TableRow key={lt.id} className="align-top">
                    <TableCell>
                      <span className="flex flex-col">
                        <span>{label}</span>
                        <bdi className="font-mono text-caption text-muted-foreground">{lt.code}</bdi>
                      </span>
                    </TableCell>
                    <TableCell>{t(`categories.${lt.category}`)}</TableCell>
                    <TableCell>
                      {t(`units.${lt.unit}`)}
                      <span className="block text-caption text-muted-foreground">{t(`countings.${lt.counting}`)}</span>
                    </TableCell>
                    <TableCell className="tabular">
                      {lt.tiers.length > 0
                        ? lt.tiers.map((x) => `${f.number(x.days)} × ${f.number(x.percent)}%`).join(" · ")
                        : `${f.number(lt.paidPercent)}%`}
                    </TableCell>
                    <TableCell>
                      <ul className="flex flex-col gap-0.5">
                        {rules.map((r) => (
                          <li key={r}>{r}</li>
                        ))}
                        {lt.maxPerRequest ? (
                          <li>
                            {t("rule.maxPerRequest")} <Amount value={lt.maxPerRequest} unit={lt.unit} />
                          </li>
                        ) : null}
                        {lt.maxPerYear ? (
                          <li>
                            {t("rule.maxPerYear")} <Amount value={lt.maxPerYear} unit={lt.unit} />
                          </li>
                        ) : null}
                      </ul>
                    </TableCell>
                    <TableCell>
                      <Badge variant={lt.active ? "success" : "neutral"}>
                        {lt.active ? t("active") : t("inactive")}
                      </Badge>
                    </TableCell>
                    {canManage ? (
                      <TableCell className="text-end">
                        <EditLeaveTypeDialog slug={slug} type={lt} label={label} />
                      </TableCell>
                    ) : null}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}
