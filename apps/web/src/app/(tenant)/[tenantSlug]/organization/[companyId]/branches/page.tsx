import { Badge } from "@dmhr/ui/components/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import { can } from "@dmhr/permissions";
import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { EmptyState } from "@/components/page-header";
import { allows } from "@/server/context";
import { listBranches } from "@/server/dal/organization/branches";
import { calendarOptions } from "@/server/dal/organization/options";
import { appDb } from "@/server/db";
import { getFormatter } from "@/server/format";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { BranchDialog } from "../../branch-dialog";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("organization.tabs"))("branches") };
}

/** A company's branches (MODULES B), within the member's reach. */
export default async function BranchesPage({ params }: PageProps<"/[tenantSlug]/organization/[companyId]/branches">) {
  const { tenantSlug, companyId } = await params;
  const ctx = await getTenantContext(tenantSlug);
  const t = await getTranslations("organization");
  const ar = (await getLocale()) === "ar";
  const f = await getFormatter();
  const branches = await pageRead(listBranches(appDb(), ctx, companyId));
  const canCreate = allows(ctx, "branch.manage") && can(ctx.access, "branch.manage", { companyId });
  const calendars = canCreate ? await calendarOptions(appDb(), ctx, companyId) : [];
  const name = (o: { nameAr: string; nameEn: string }) => (ar ? o.nameAr : o.nameEn);
  const base = `/${ctx.tenantSlug}/organization/${companyId}/branches`;

  return (
    <section aria-labelledby="branches-h" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="branches-h" className="text-h2 font-semibold">
          {t("tabs.branches")}
        </h2>
        {canCreate ? (
          <BranchDialog
            slug={ctx.tenantSlug}
            companyId={companyId}
            calendars={calendars.map((c) => ({ value: c.id, label: name(c) }))}
          />
        ) : null}
      </div>
      {branches.length === 0 ? (
        <EmptyState title={t("branch.emptyTitle")} body={t("branch.emptyBody")} />
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("fields.code")}</TableHead>
                <TableHead>{t("branch.name")}</TableHead>
                <TableHead className="text-end">{t("branch.geofences")}</TableHead>
                <TableHead className="text-end">{t("branch.qrStations")}</TableHead>
                <TableHead>{t("status")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {branches.map((b) => (
                <TableRow key={b.id}>
                  <TableCell>
                    <bdi>{b.code}</bdi>
                  </TableCell>
                  <TableCell>
                    <Link
                      className="font-medium text-primary underline-offset-4 hover:underline"
                      href={`${base}/${b.id}`}
                    >
                      {name(b)}
                    </Link>
                  </TableCell>
                  <TableCell className="text-end tabular">{f.number(b.geofenceCount)}</TableCell>
                  <TableCell className="text-end tabular">{f.number(b.qrStationCount)}</TableCell>
                  <TableCell>
                    <Badge variant={b.active ? "success" : "neutral"}>{b.active ? t("isActive") : t("inactive")}</Badge>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </section>
  );
}
