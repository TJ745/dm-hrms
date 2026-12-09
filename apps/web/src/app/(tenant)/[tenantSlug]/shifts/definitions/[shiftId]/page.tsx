import { addDays } from "@dmhr/business-logic";
import { Badge } from "@dmhr/ui/components/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import { uuid } from "@dmhr/validation";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { Day } from "@/components/dates";
import { PageHeader } from "@/components/page-header";
import { getShift } from "@/server/dal/attendance/shifts";
import { may, todayOf } from "@/server/dal/employees/access";
import { appDb } from "@/server/db";
import { getFormatter } from "@/server/format";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { shiftTabs } from "../../load";
import { DeleteVersionButton, ShiftEditDialog, ShiftVersionDialog } from "../../shift-forms";
import { VersionTimes } from "../version";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("shifts"))("detail.title") };
}

/** One shift and its versions: each change of times or rules starts on a date (MODULES H). */
export default async function ShiftPage({ params }: PageProps<"/[tenantSlug]/shifts/definitions/[shiftId]">) {
  const { tenantSlug, shiftId } = await params;
  if (!uuid.safeParse(shiftId).success) notFound();
  const ctx = await getTenantContext(tenantSlug);
  if (!shiftTabs(ctx).definitions) notFound();
  const shift = await pageRead(getShift(appDb(), ctx, shiftId));
  const t = await getTranslations("shifts");
  const ar = (await getLocale()) === "ar";
  const f = await getFormatter();
  const today = todayOf(ctx);
  const canManage = may(ctx, "shift.manage", { companyId: shift.companyId });
  const rule = (v: number | null) =>
    v === null ? t("detail.companySetting") : t("detail.minutes", { n: f.number(v) });
  return (
    <>
      <Link className="text-primary underline-offset-4 hover:underline" href={`/${ctx.tenantSlug}/shifts/definitions`}>
        {t("detail.back")}
      </Link>
      <PageHeader
        title={
          <>
            <bdi>{shift.code}</bdi> · {ar ? shift.nameAr : shift.nameEn}
          </>
        }
        description={t(`form.types.${shift.type}`)}
        actions={
          <>
            <Badge variant={shift.active ? "success" : "neutral"}>
              {shift.active ? t("list.active") : t("list.inactive")}
            </Badge>
            {canManage ? <ShiftEditDialog slug={ctx.tenantSlug} shift={shift} /> : null}
            {canManage ? (
              <ShiftVersionDialog slug={ctx.tenantSlug} shiftId={shift.id} type={shift.type} min={addDays(today, 1)} />
            ) : null}
          </>
        }
      />
      <section aria-labelledby="versions-h" className="flex flex-col gap-3">
        <h2 id="versions-h" className="text-h3 font-semibold">
          {t("detail.versions")}
        </h2>
        <p className="text-muted-foreground">{t("detail.versionsHint")}</p>
        <div className="overflow-x-auto rounded-lg border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("detail.from")}</TableHead>
                <TableHead>{t("detail.times")}</TableHead>
                <TableHead>{t("detail.graceLate")}</TableHead>
                <TableHead>{t("detail.graceEarly")}</TableHead>
                <TableHead>{t("detail.graceMode")}</TableHead>
                <TableHead>{t("detail.minOvertime")}</TableHead>
                <TableHead>{t("detail.earlyCheckin")}</TableHead>
                <TableHead>
                  <span className="sr-only">{t("detail.actions")}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shift.versions.map((v) => (
                <TableRow key={v.id} className="align-top">
                  <TableCell className="whitespace-nowrap">
                    <Day value={v.effectiveFrom} />
                    {v.inEffect ? (
                      <Badge variant="success" className="ms-2">
                        {t("detail.inEffect")}
                      </Badge>
                    ) : v.future ? (
                      <Badge variant="info" className="ms-2">
                        {t("detail.upcoming")}
                      </Badge>
                    ) : null}
                  </TableCell>
                  <TableCell>
                    <VersionTimes version={v} />
                  </TableCell>
                  <TableCell>{rule(v.graceLateMin)}</TableCell>
                  <TableCell>{rule(v.graceEarlyMin)}</TableCell>
                  <TableCell>
                    {v.graceMode ? t(`form.graceModes.${v.graceMode}`) : t("detail.companySetting")}
                  </TableCell>
                  <TableCell>{rule(v.minOvertimeMin)}</TableCell>
                  <TableCell>
                    {v.earlyCheckinCounts === null
                      ? t("detail.companySetting")
                      : v.earlyCheckinCounts
                        ? t("form.yes")
                        : t("form.no")}
                  </TableCell>
                  <TableCell>
                    {canManage && v.future && shift.versions.length > 1 ? (
                      <DeleteVersionButton
                        slug={ctx.tenantSlug}
                        versionId={v.id}
                        label={f.date(new Date(`${v.effectiveFrom}T12:00:00Z`))}
                      />
                    ) : null}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </section>
    </>
  );
}
