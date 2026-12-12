import { Badge } from "@dmhr/ui/components/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { EmptyState } from "@/components/page-header";
import { hrRequestCompanies, listHrRequestTypes } from "@/server/dal/engagement/hr-requests";
import { appDb } from "@/server/db";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { CompanyPicker } from "../../leave/company-picker";
import { pickCompany } from "../../payroll/parts";
import { CreateHrRequestTypeDialog, EditHrRequestTypeDialog } from "../request-forms";
import { RequestsHeader, requestTabs } from "../shared";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("hrRequests.types"))("title") };
}

/** A company's HR request types (MODULES M, D66): the presets and the ones HR added. */
export default async function HrRequestTypesPage({ params, searchParams }: PageProps<"/[tenantSlug]/requests/types">) {
  const { tenantSlug } = await params;
  const ctx = await getTenantContext(tenantSlug);
  if (!requestTabs(ctx).types) notFound();
  const db = appDb();
  const t = await getTranslations("hrRequests.types");
  const companies = await pageRead(hrRequestCompanies(db, ctx));
  const header = <RequestsHeader ctx={ctx} />;
  if (companies.length === 0)
    return (
      <>
        {header}
        <EmptyState title={t("noCompany")} />
      </>
    );
  const companyId = pickCompany((await searchParams).companyId, companies);
  const types = await pageRead(listHrRequestTypes(db, ctx, companyId));
  const ar = (await getLocale()) === "ar";
  const slug = ctx.tenantSlug;
  return (
    <>
      {header}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <CompanyPicker
          companies={companies.map((c) => ({ id: c.id, name: ar ? c.nameAr : c.nameEn }))}
          current={companyId}
          href={(id) => `/${slug}/requests/types?companyId=${id}`}
          label={t("companies")}
        />
        <CreateHrRequestTypeDialog slug={slug} companyId={companyId} />
      </div>
      {types.length === 0 ? (
        <EmptyState title={t("empty")} />
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("name")}</TableHead>
                <TableHead>{t("fields")}</TableHead>
                <TableHead>{t("response")}</TableHead>
                <TableHead>{t("status")}</TableHead>
                <TableHead>
                  <span className="sr-only">{t("actions")}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {types.map((rt) => {
                const label = ar ? rt.nameAr : rt.nameEn;
                return (
                  <TableRow key={rt.id} className="align-top">
                    <TableCell>
                      {label}
                      <bdi className="block font-mono text-caption text-muted-foreground">{rt.code}</bdi>
                    </TableCell>
                    <TableCell>
                      {rt.formSchema.fields.length === 0 ? (
                        t("noFields")
                      ) : (
                        <ul>
                          {rt.formSchema.fields.map((f) => (
                            <li key={f.key}>
                              {ar ? f.labelAr : f.labelEn}{" "}
                              <span className="text-caption text-muted-foreground">({t(`kinds.${f.kind}`)})</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </TableCell>
                    <TableCell>{rt.requiresResponseFile ? t("responseFile") : t("responseNone")}</TableCell>
                    <TableCell>
                      <Badge variant={rt.active ? "success" : "neutral"}>
                        {rt.active ? t("active") : t("inactive")}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-end">
                      <EditHrRequestTypeDialog slug={slug} type={rt} label={label} />
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
    </>
  );
}
