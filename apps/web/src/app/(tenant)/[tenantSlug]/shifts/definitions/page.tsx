import { Badge } from "@dmhr/ui/components/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { EmptyState } from "@/components/page-header";
import { attendanceOptions } from "@/server/dal/attendance/options";
import { listShifts } from "@/server/dal/attendance/shifts";
import { todayOf } from "@/server/dal/employees/access";
import { appDb } from "@/server/db";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { shiftTabs } from "../load";
import { ShiftCreateDialog } from "../shift-forms";
import { VersionTimes } from "./version";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("shifts"))("tabs.shifts") };
}

/** The shifts of the companies in the member's reach (MODULES H). */
export default async function ShiftDefinitionsPage({ params }: PageProps<"/[tenantSlug]/shifts/definitions">) {
  const { tenantSlug } = await params;
  const ctx = await getTenantContext(tenantSlug);
  if (!shiftTabs(ctx).definitions) notFound();
  const db = appDb();
  const [shifts, manage] = await pageRead(
    Promise.all([listShifts(db, ctx), attendanceOptions(db, ctx, ["shift.manage"])]),
  );
  const t = await getTranslations("shifts");
  const ar = (await getLocale()) === "ar";
  const companyName = new Map(manage.companies.map((c) => [c.id, ar ? c.nameAr : c.nameEn]));
  const create =
    manage.companies.length > 0 ? (
      <ShiftCreateDialog slug={ctx.tenantSlug} companies={manage.companies} today={todayOf(ctx)} />
    ) : null;
  return (
    <div className="flex flex-col gap-4">
      {create ? <div className="flex justify-end">{create}</div> : null}
      {shifts.length === 0 ? (
        <EmptyState title={t("list.empty")} body={t("list.emptyBody")} />
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("list.code")}</TableHead>
                <TableHead>{t("list.name")}</TableHead>
                <TableHead>{t("list.type")}</TableHead>
                <TableHead>{t("list.times")}</TableHead>
                {companyName.size > 1 ? <TableHead>{t("list.company")}</TableHead> : null}
                <TableHead>{t("list.status")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shifts.map((s) => (
                <TableRow key={s.id}>
                  <TableCell>
                    <Link
                      className="font-medium text-primary underline-offset-4 hover:underline"
                      href={`/${ctx.tenantSlug}/shifts/definitions/${s.id}`}
                    >
                      <bdi>{s.code}</bdi>
                    </Link>
                  </TableCell>
                  <TableCell>{ar ? s.nameAr : s.nameEn}</TableCell>
                  <TableCell>{t(`form.types.${s.type}`)}</TableCell>
                  <TableCell>{s.current ? <VersionTimes version={s.current} /> : "—"}</TableCell>
                  {companyName.size > 1 ? <TableCell>{companyName.get(s.companyId) ?? "—"}</TableCell> : null}
                  <TableCell>
                    <Badge variant={s.active ? "success" : "neutral"}>
                      {s.active ? t("list.active") : t("list.inactive")}
                    </Badge>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}
