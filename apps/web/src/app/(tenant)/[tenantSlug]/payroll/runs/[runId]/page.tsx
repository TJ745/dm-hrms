import { Alert, AlertDescription, AlertTitle } from "@dmhr/ui/components/alert";
import { Badge } from "@dmhr/ui/components/badge";
import { Button } from "@dmhr/ui/components/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import { Decimal } from "@dmhr/business-logic";
import { uuid } from "@dmhr/validation";
import { DownloadIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { Pager } from "@/components/pager";
import { REGISTER_PAGE, getRun } from "@/server/dal/payroll/runs";
import { appDb } from "@/server/db";
import { getFormatter } from "@/server/format";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { RunStatusBadge } from "../../parts";
import { AutoRefresh, RunControls } from "../../payroll-forms";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("payroll"))("run.title") };
}

const FLAGS = ["negativeNet", "capExceeded", "noSalary", "noBank"] as const;

/**
 * One run (MODULES J; D57, D60): the checklist before calculating, progress while the worker
 * calculates, then the register, totals by component and social insurance, the comparison with
 * the previous period, and the steps that follow (submit, approve, lock, paid, reversal).
 */
export default async function PayrollRunPage({
  params,
  searchParams,
}: PageProps<"/[tenantSlug]/payroll/runs/[runId]">) {
  const { tenantSlug, runId } = await params;
  if (!uuid.safeParse(runId).success) notFound();
  const ctx = await getTenantContext(tenantSlug);
  const page = Math.max(1, Number((await searchParams).page) || 1);
  const run = await pageRead(getRun(appDb(), ctx, runId, page));
  const t = await getTranslations("payroll.run");
  const tr = await getTranslations("payroll.runs");
  const f = await getFormatter();
  const ar = (await getLocale()) === "ar";
  const slug = ctx.tenantSlug;
  const base = `/${slug}/payroll/runs/${run.id}`;
  const calculating = run.status === "calculating";
  const totals = [
    {
      key: "employees",
      value: f.number(run.employeeCount),
      previous: run.previous ? f.number(run.previous.employeeCount) : null,
    },
    {
      key: "gross",
      value: f.money(run.totals.gross),
      previous: run.previous ? f.money(run.previous.totals.gross) : null,
    },
    {
      key: "deductions",
      value: f.money(run.totals.deductions),
      previous: run.previous ? f.money(run.previous.totals.deductions) : null,
    },
    { key: "net", value: f.money(run.totals.net), previous: run.previous ? f.money(run.previous.totals.net) : null },
    {
      key: "employerCost",
      value: f.money(run.totals.employerCost),
      previous: run.previous ? f.money(run.previous.totals.employerCost) : null,
    },
  ];
  const byType = (type: string) => run.componentTotals.filter((c) => c.lineType === type);
  const si = run.componentTotals.filter((c) => c.code.endsWith("SI_EMPLOYEE") || c.code.endsWith("SI_EMPLOYER"));
  const hasResults = run.calcVersion > 0;
  return (
    <div className="flex flex-col gap-6">
      <AutoRefresh active={calculating} />
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h2 className="text-h2 font-semibold">
            {t("heading", { period: run.period, company: ar ? run.companyNameAr : run.companyNameEn })}
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            <RunStatusBadge status={run.status} />
            <Badge variant="neutral">{tr(`types.${run.type}`)}</Badge>
            {run.reversesRunId ? (
              <Link className="underline" href={`/${slug}/payroll/runs/${run.reversesRunId}`}>
                {t("reverses")}
              </Link>
            ) : null}
            {run.replacesRunId ? (
              <Link className="underline" href={`/${slug}/payroll/runs/${run.replacesRunId}`}>
                {t("replaces")}
              </Link>
            ) : null}
            {run.reversedById ? (
              <Link className="underline" href={`/${slug}/payroll/runs/${run.reversedById}`}>
                {t("reversedBy")}
              </Link>
            ) : null}
            {run.type === "off_cycle" ? (
              <Link
                className="underline"
                href={`/${slug}/payroll/inputs?companyId=${run.companyId}&period=${run.period}&runId=${run.id}`}
              >
                {t("offCycleInputs")}
              </Link>
            ) : null}
            {run.workflowInstanceId ? (
              <Link className="underline" href={`/${slug}/approvals/${run.workflowInstanceId}`}>
                {t("approval")}
              </Link>
            ) : null}
          </div>
          {run.note ? <p className="text-muted-foreground">{run.note}</p> : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <RunControls slug={slug} runId={run.id} status={run.status} type={run.type} can={run.can} />
          {run.can.exportPayment && ["locked", "paid"].includes(run.status) && run.type !== "reversal" ? (
            <Button asChild variant="outline" size="sm">
              <a href={`${base}/payment`}>
                <DownloadIcon aria-hidden />
                {t("paymentExport")}
              </a>
            </Button>
          ) : null}
        </div>
      </div>

      {calculating ? (
        <Alert role="status">
          <AlertTitle>{t("calculating")}</AlertTitle>
          <AlertDescription>
            {t("progress", { done: f.number(run.progressDone), total: f.number(run.progressTotal) })}
          </AlertDescription>
        </Alert>
      ) : null}
      {run.error ? (
        <Alert variant="destructive">
          <AlertTitle>{t("failed")}</AlertTitle>
          <AlertDescription>{(await getTranslations())(run.error)}</AlertDescription>
        </Alert>
      ) : null}
      {run.stale || run.status === "stale" ? (
        <Alert variant="destructive">
          <AlertTitle>{t("stale")}</AlertTitle>
          <AlertDescription>{t("staleBody")}</AlertDescription>
        </Alert>
      ) : null}
      {run.flagged > 0 && run.status === "calculated" ? (
        <Alert variant="destructive">
          <AlertTitle>{t("flagged", { count: run.flagged })}</AlertTitle>
          <AlertDescription>{t("flaggedBody")}</AlertDescription>
        </Alert>
      ) : null}

      {run.checklist ? (
        <section aria-labelledby="checklist" className="flex flex-col gap-2 rounded-lg border bg-card p-4">
          <h3 id="checklist" className="text-h3 font-semibold">
            {t("checklist.title")}
          </h3>
          <ul className="grid gap-1 sm:grid-cols-2">
            <li>{t("checklist.employees", { count: run.checklist.employees })}</li>
            {(
              [
                ["missingSalary", run.checklist.missingSalary.length],
                ["noBank", run.checklist.noBank],
                ["openDays", run.checklist.openDays],
                ["pendingCorrections", run.checklist.pendingCorrections],
                ["pendingOvertime", run.checklist.pendingOvertime],
                ["pendingLeave", run.checklist.pendingLeave],
                ["pendingAdjustments", run.checklist.pendingAdjustments],
              ] as const
            ).map(([key, count]) => (
              <li key={key} className={count > 0 ? "text-warning" : "text-muted-foreground"}>
                {t(`checklist.${key}`, { count })}
              </li>
            ))}
          </ul>
          {run.checklist.missingSalary.length > 0 ? (
            <ul className="flex flex-wrap gap-2">
              {run.checklist.missingSalary.map((e) => (
                <li key={e.id}>
                  <Link className="underline" href={`/${slug}/employees/${e.id}/pay`}>
                    {ar ? e.nameAr : e.nameEn} (<bdi className="tabular">{e.number}</bdi>)
                  </Link>
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}

      {hasResults ? (
        <>
          <section aria-labelledby="totals" className="flex flex-col gap-2">
            <h3 id="totals" className="text-h3 font-semibold">
              {t("totals")}
            </h3>
            <dl className="grid gap-3 sm:grid-cols-5">
              {totals.map((x) => (
                <div key={x.key} className="rounded-lg border bg-card p-3">
                  <dt className="text-caption text-muted-foreground">{t(`total.${x.key}`)}</dt>
                  <dd className="text-h3 font-semibold tabular">{x.value}</dd>
                  {x.previous !== null ? (
                    <dd className="text-caption text-muted-foreground">
                      {t("previousValue", { period: run.previous!.period, value: x.previous })}
                    </dd>
                  ) : null}
                </div>
              ))}
            </dl>
          </section>

          <section aria-labelledby="components" className="grid gap-4 lg:grid-cols-3">
            <h3 id="components" className="sr-only">
              {t("byComponent")}
            </h3>
            {(["earning", "deduction", "employer_cost"] as const).map((type) => (
              <div key={type} className="rounded-lg border bg-card">
                <h4 className="border-b px-3 py-2 font-medium">{t(`lineTypes.${type}`)}</h4>
                <Table>
                  <TableBody>
                    {byType(type).map((c) => (
                      <TableRow key={c.code}>
                        <TableCell>{ar ? c.labelAr : c.labelEn}</TableCell>
                        <TableCell className="text-end tabular">{f.money(c.amount)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            ))}
          </section>

          {si.length > 0 ? (
            <section aria-labelledby="si" className="flex flex-col gap-2">
              <h3 id="si" className="text-h3 font-semibold">
                {t("siTotals")}
              </h3>
              <ul className="flex flex-wrap gap-4">
                {si.map((c) => (
                  <li key={c.code}>
                    {ar ? c.labelAr : c.labelEn}: <span className="font-medium tabular">{f.money(c.amount)}</span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <section aria-labelledby="register" className="flex flex-col gap-2">
            <h3 id="register" className="text-h3 font-semibold">
              {t("register")}
            </h3>
            <div className="overflow-x-auto rounded-lg border bg-card">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("employee")}</TableHead>
                    <TableHead className="text-end">{t("total.gross")}</TableHead>
                    <TableHead className="text-end">{t("total.deductions")}</TableHead>
                    <TableHead className="text-end">{t("total.net")}</TableHead>
                    {run.previous ? <TableHead className="text-end">{t("change")}</TableHead> : null}
                    <TableHead>{t("flags")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {run.register.map((r) => {
                    const change = r.previousNet !== null ? new Decimal(r.net).minus(r.previousNet).toFixed(2) : null;
                    return (
                      <TableRow key={r.employeeId}>
                        <TableCell>
                          <Link
                            className="underline-offset-4 hover:underline"
                            href={`${base}/employees/${r.employeeId}`}
                          >
                            {ar ? r.nameAr : r.nameEn}
                          </Link>
                          <bdi className="block font-mono text-caption text-muted-foreground">{r.number}</bdi>
                        </TableCell>
                        <TableCell className="text-end tabular">{f.money(r.gross)}</TableCell>
                        <TableCell className="text-end tabular">{f.money(r.deductions)}</TableCell>
                        <TableCell className="text-end font-medium tabular">{f.money(r.net)}</TableCell>
                        {run.previous ? (
                          <TableCell className="text-end tabular">
                            {change === null ? t("new") : f.money(change)}
                          </TableCell>
                        ) : null}
                        <TableCell>
                          <span className="flex flex-wrap gap-1">
                            {FLAGS.filter((k) => r.flags[k]).map((k) => (
                              <Badge
                                key={k}
                                variant={
                                  k === "negativeNet" || k === "capExceeded"
                                    ? r.overrideReason
                                      ? "neutral"
                                      : "danger"
                                    : "warning"
                                }
                              >
                                {t(`flag.${k}`)}
                              </Badge>
                            ))}
                            {r.overrideReason ? <Badge variant="info">{t("overridden")}</Badge> : null}
                          </span>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
            <Pager page={page} hasMore={page * REGISTER_PAGE < run.registerTotal} href={(p) => `${base}?page=${p}`} />
          </section>
        </>
      ) : null}
    </div>
  );
}
