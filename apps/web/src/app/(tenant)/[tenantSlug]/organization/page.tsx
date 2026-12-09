import { Badge } from "@dmhr/ui/components/badge";
import { Button } from "@dmhr/ui/components/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import { PlusIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { EmptyState, PageHeader } from "@/components/page-header";
import { can } from "@dmhr/permissions";
import { allows } from "@/server/context";
import { companyOptions, listCompanies } from "@/server/dal/organization/companies";
import { appDb } from "@/server/db";
import { getFormatter } from "@/server/format";
import { getTenantContext } from "@/server/tenant-context";
import { companyTabs } from "./tabs";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("organization"))("title") };
}

/**
 * Companies (MODULES B). Profile and settings admins see the full list; members who manage
 * only branches, structure or calendars pick a company from the ones in their reach.
 */
export default async function OrganizationPage({ params }: PageProps<"/[tenantSlug]/organization">) {
  const { tenantSlug } = await params;
  const ctx = await getTenantContext(tenantSlug);
  const t = await getTranslations("organization");
  const ar = (await getLocale()) === "ar";
  const f = await getFormatter();
  const base = `/${ctx.tenantSlug}/organization`;
  const admin = allows(ctx, "company.profile.manage") || allows(ctx, "company.settings.manage");
  if (companyTabs(ctx).length === 0) redirect(allows(ctx, "org.chart.view") ? `${base}/chart` : `/${ctx.tenantSlug}`);
  // Creating a company needs the permission tenant-wide.
  const canCreate = allows(ctx, "company.profile.manage") && can(ctx.access, "company.profile.manage", {});
  const name = (o: { nameAr: string; nameEn: string }) => (ar ? o.nameAr : o.nameEn);

  const companies = admin ? await listCompanies(appDb(), ctx) : null;
  const options = admin ? [] : await companyOptions(appDb(), ctx);

  return (
    <>
      <PageHeader
        title={t("title")}
        description={t("description")}
        actions={
          canCreate ? (
            <Button asChild>
              <Link href={`${base}/new`}>
                <PlusIcon aria-hidden />
                {t("company.add")}
              </Link>
            </Button>
          ) : null
        }
      />
      {companies ? (
        companies.length === 0 ? (
          <EmptyState title={t("company.emptyTitle")} body={t("company.emptyBody")} />
        ) : (
          <div className="overflow-x-auto rounded-lg border bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("company.name")}</TableHead>
                  <TableHead>{t("company.crNumber")}</TableHead>
                  <TableHead>{t("company.prefix")}</TableHead>
                  <TableHead className="text-end">{t("company.branches")}</TableHead>
                  <TableHead className="text-end">{t("company.departments")}</TableHead>
                  <TableHead>{t("status")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {companies.map((c) => (
                  <TableRow key={c.id}>
                    <TableCell>
                      <Link
                        className="font-medium text-primary underline-offset-4 hover:underline"
                        href={`${base}/${c.id}`}
                      >
                        {name(c)}
                      </Link>
                    </TableCell>
                    <TableCell>
                      <bdi className="tabular">{c.crNumber}</bdi>
                    </TableCell>
                    <TableCell>
                      <bdi>{c.employeeNumberPrefix}</bdi>
                    </TableCell>
                    <TableCell className="text-end tabular">{f.number(c.branchCount)}</TableCell>
                    <TableCell className="text-end tabular">{f.number(c.departmentCount)}</TableCell>
                    <TableCell>
                      <Badge variant={c.active ? "success" : "neutral"}>
                        {c.active ? t("isActive") : t("inactive")}
                      </Badge>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )
      ) : options.length === 0 ? (
        <EmptyState title={t("company.emptyTitle")} body={t("company.noneInReach")} />
      ) : (
        <ul className="flex flex-col divide-y rounded-lg border bg-card">
          {options.map((c) => (
            <li key={c.id} className="flex items-center justify-between gap-3 px-4 py-3">
              <Link className="font-medium text-primary underline-offset-4 hover:underline" href={`${base}/${c.id}`}>
                {name(c)}
              </Link>
              {c.active ? null : <Badge variant="neutral">{t("inactive")}</Badge>}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
