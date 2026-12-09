import { Badge } from "@dmhr/ui/components/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { EmptyState } from "@/components/page-header";
import { attendanceOptions } from "@/server/dal/attendance/options";
import { listRotations, listShifts } from "@/server/dal/attendance/shifts";
import { may } from "@/server/dal/employees/access";
import { appDb } from "@/server/db";
import { getFormatter } from "@/server/format";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { shiftTabs } from "../load";
import { RotationDialog } from "../shift-forms";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("shifts"))("tabs.rotations") };
}

/** Rotation patterns (MODULES H): a cycle of days, each a shift or a rest day. */
export default async function RotationsPage({ params }: PageProps<"/[tenantSlug]/shifts/rotations">) {
  const { tenantSlug } = await params;
  const ctx = await getTenantContext(tenantSlug);
  if (!shiftTabs(ctx).definitions) notFound();
  const db = appDb();
  const [rotations, shifts, manage] = await pageRead(
    Promise.all([listRotations(db, ctx), listShifts(db, ctx), attendanceOptions(db, ctx, ["shift.manage"])]),
  );
  const t = await getTranslations("shifts.rotations");
  const ar = (await getLocale()) === "ar";
  const f = await getFormatter();
  const slug = ctx.tenantSlug;
  const codeOf = new Map(shifts.map((s) => [s.id, s.code]));
  const choices = shifts.map((s) => ({
    id: s.id,
    companyId: s.companyId,
    code: s.code,
    nameAr: s.nameAr,
    nameEn: s.nameEn,
    active: s.active,
  }));
  return (
    <div className="flex flex-col gap-4">
      {manage.companies.length > 0 ? (
        <div className="flex justify-end">
          <RotationDialog slug={slug} companies={manage.companies} shifts={choices} />
        </div>
      ) : null}
      {rotations.length === 0 ? (
        <EmptyState title={t("empty")} body={t("emptyBody")} />
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("code")}</TableHead>
                <TableHead>{t("name")}</TableHead>
                <TableHead>{t("cycle")}</TableHead>
                <TableHead>{t("pattern")}</TableHead>
                <TableHead>{t("statusHead")}</TableHead>
                <TableHead>
                  <span className="sr-only">{t("actions")}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rotations.map((r) => (
                <TableRow key={r.id} className="align-top">
                  <TableCell>
                    <bdi className="font-medium">{r.code}</bdi>
                  </TableCell>
                  <TableCell>{ar ? r.nameAr : r.nameEn}</TableCell>
                  <TableCell className="tabular">{t("cycleLength", { days: f.number(r.days.length) })}</TableCell>
                  <TableCell>
                    <ol className="flex flex-wrap gap-1" aria-label={t("pattern")}>
                      {r.days.map((d, i) => (
                        <li key={i} className="rounded-sm border px-1.5 text-caption">
                          <bdi>{d ? (codeOf.get(d) ?? "?") : t("rest")}</bdi>
                        </li>
                      ))}
                    </ol>
                  </TableCell>
                  <TableCell className="flex flex-wrap gap-1">
                    <Badge variant={r.active ? "success" : "neutral"}>{r.active ? t("active") : t("inactive")}</Badge>
                    {r.inUse ? <Badge variant="info">{t("inUse")}</Badge> : null}
                  </TableCell>
                  <TableCell>
                    {may(ctx, "shift.manage", { companyId: r.companyId }) ? (
                      <RotationDialog slug={slug} companies={manage.companies} shifts={choices} rotation={r} />
                    ) : null}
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
