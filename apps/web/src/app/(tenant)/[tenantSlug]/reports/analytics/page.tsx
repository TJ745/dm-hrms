import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/page-header";
import { usable } from "@/server/context";
import { analytics } from "@/server/dal/reports";
import { appDb } from "@/server/db";
import { getFormatter } from "@/server/format";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { type ChartSpec, DashboardCharts } from "./charts";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("reports.analytics"))("title") };
}

/** The workforce dashboard (MODULES Q, D80): the last 12 months, live, with a table view. */
export default async function AnalyticsPage({ params }: PageProps<"/[tenantSlug]/reports/analytics">) {
  const { tenantSlug } = await params;
  const ctx = await getTenantContext(tenantSlug);
  if (!usable(ctx, "report.analytics.view")) notFound();
  const data = await pageRead(analytics(appDb(), ctx));
  const t = await getTranslations("reports.analytics");
  const f = await getFormatter();
  const charts: ChartSpec[] = [
    {
      id: "headcount",
      title: t("headcount"),
      kind: "stacked",
      series: [
        { key: "saudi", label: t("saudi"), slot: 1 },
        { key: "nonSaudi", label: t("nonSaudi"), slot: 2 },
      ],
    },
    {
      id: "saudiPct",
      title: t("saudiPct"),
      kind: "line",
      unit: "%",
      series: [{ key: "saudiPct", label: t("saudiPct"), slot: 1 }],
    },
  ];
  if (data.shows.attendance) {
    charts.push(
      {
        id: "attendance",
        title: t("attendanceRate"),
        kind: "line",
        unit: "%",
        series: [{ key: "attendanceRate", label: t("attendanceRate"), slot: 1 }],
      },
      {
        id: "overtime",
        title: t("overtimeHours"),
        kind: "bar",
        series: [{ key: "overtimeHours", label: t("overtimeHours"), slot: 1 }],
      },
    );
  }
  if (data.shows.leave)
    charts.push({
      id: "leave",
      title: t("leaveDays"),
      kind: "bar",
      series: [{ key: "leaveDays", label: t("leaveDays"), slot: 1 }],
    });
  if (data.shows.payroll)
    charts.push({
      id: "payroll",
      title: t("payrollCost"),
      kind: "bar",
      unit: t("sar"),
      series: [{ key: "payrollCost", label: t("payrollCost"), slot: 1 }],
    });
  const n = (v: number | null) => (v === null ? "—" : f.number(v));
  return (
    <>
      <Link className="text-primary underline-offset-4 hover:underline" href={`/${ctx.tenantSlug}/reports`}>
        {t("back")}
      </Link>
      <PageHeader title={t("title")} description={t("description")} />
      <DashboardCharts months={data.months} charts={charts} />
      <section aria-labelledby="analytics-table" className="flex flex-col gap-2">
        <h2 id="analytics-table" className="text-lg font-semibold">
          {t("table")}
        </h2>
        <div className="overflow-x-auto rounded-lg border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("month")}</TableHead>
                <TableHead className="text-end">{t("headcount")}</TableHead>
                <TableHead className="text-end">{t("saudi")}</TableHead>
                <TableHead className="text-end">{t("nonSaudi")}</TableHead>
                <TableHead className="text-end">{t("saudiPct")}</TableHead>
                {data.shows.attendance ? (
                  <>
                    <TableHead className="text-end">{t("attendanceRate")}</TableHead>
                    <TableHead className="text-end">{t("overtimeHours")}</TableHead>
                  </>
                ) : null}
                {data.shows.leave ? <TableHead className="text-end">{t("leaveDays")}</TableHead> : null}
                {data.shows.payroll ? <TableHead className="text-end">{t("payrollCost")}</TableHead> : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.months.map((m) => (
                <TableRow key={m.month}>
                  <TableCell>
                    <bdi>{m.month}</bdi>
                  </TableCell>
                  <TableCell className="text-end tabular">{f.number(m.headcount)}</TableCell>
                  <TableCell className="text-end tabular">{f.number(m.saudi)}</TableCell>
                  <TableCell className="text-end tabular">{f.number(m.nonSaudi)}</TableCell>
                  <TableCell className="text-end tabular">{n(m.saudiPct)}</TableCell>
                  {data.shows.attendance ? (
                    <>
                      <TableCell className="text-end tabular">{n(m.attendanceRate)}</TableCell>
                      <TableCell className="text-end tabular">{n(m.overtimeHours)}</TableCell>
                    </>
                  ) : null}
                  {data.shows.leave ? <TableCell className="text-end tabular">{n(m.leaveDays)}</TableCell> : null}
                  {data.shows.payroll ? (
                    <TableCell className="text-end tabular">
                      {m.payrollCost === null ? "—" : f.money(m.payrollCost)}
                    </TableCell>
                  ) : null}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </section>
    </>
  );
}
