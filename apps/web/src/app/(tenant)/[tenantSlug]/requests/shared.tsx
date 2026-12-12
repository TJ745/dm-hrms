import "server-only";
import { Badge } from "@dmhr/ui/components/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { DateTime } from "@/components/dates";
import { type TenantContext, usable } from "@/server/context";
import type { HrRequestListRow } from "@/server/dal/engagement/hr-requests";
import { CompanyNav } from "../organization/[companyId]/company-nav";

export const HR_REQUEST_VARIANT = {
  pending: "info",
  approved: "warning",
  fulfilled: "success",
  rejected: "danger",
  cancelled: "neutral",
} as const;

/** The HR request pages the member may open. */
export function requestTabs(ctx: TenantContext) {
  return { queue: usable(ctx, "hr_request.view"), types: usable(ctx, "hr_request.type.manage") };
}

/** The heading and tabs of HR's request pages. */
export async function RequestsHeader({ ctx }: { ctx: TenantContext }) {
  const t = await getTranslations("hrRequests");
  const tabs = requestTabs(ctx);
  const base = `/${ctx.tenantSlug}/requests`;
  const items = [
    ...(tabs.queue ? [{ href: base, label: t("tabs.queue"), exact: true }] : []),
    ...(tabs.types ? [{ href: `${base}/types`, label: t("tabs.types"), exact: false }] : []),
  ];
  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="text-h1 font-semibold">{t("title")}</h1>
        <p className="text-muted-foreground">{t("description")}</p>
      </div>
      {items.length > 1 ? <CompanyNav items={items} label={t("tabsLabel")} /> : null}
    </>
  );
}

export async function HrRequestTable({
  rows,
  href,
  showEmployee,
}: {
  rows: HrRequestListRow[];
  href: (id: string) => string;
  showEmployee: boolean;
}) {
  const t = await getTranslations("hrRequests");
  const ar = (await getLocale()) === "ar";
  return (
    <div className="overflow-x-auto rounded-lg border bg-card">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("fields.type")}</TableHead>
            {showEmployee ? <TableHead>{t("fields.employee")}</TableHead> : null}
            <TableHead>{t("fields.status")}</TableHead>
            <TableHead>{t("fields.submitted")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => (
            <TableRow key={r.id}>
              <TableCell>
                <Link className="font-medium text-primary underline-offset-4 hover:underline" href={href(r.id)}>
                  {ar ? r.typeNameAr : r.typeNameEn}
                </Link>
              </TableCell>
              {showEmployee ? (
                <TableCell>
                  {ar ? r.employeeNameAr : r.employeeNameEn}
                  <bdi className="block font-mono text-caption text-muted-foreground">{r.employeeNumber}</bdi>
                </TableCell>
              ) : null}
              <TableCell>
                <Badge variant={HR_REQUEST_VARIANT[r.status as keyof typeof HR_REQUEST_VARIANT] ?? "neutral"}>
                  {t(`statuses.${r.status}`)}
                </Badge>
              </TableCell>
              <TableCell>
                <DateTime value={r.createdAt} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
