import { Badge } from "@dmhr/ui/components/badge";
import { uuid } from "@dmhr/validation";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { allows } from "@/server/context";
import { getRunEmployee } from "@/server/dal/payroll/runs";
import { appDb } from "@/server/db";
import { getFormatter } from "@/server/format";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { PayLines } from "../../../../payslip-view";
import { OverrideDialog } from "../../../../payroll-forms";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("payroll"))("run.employeeTitle") };
}

/** One employee's result in a run, with how each line was calculated (review drill-down). */
export default async function RunEmployeePage({
  params,
}: PageProps<"/[tenantSlug]/payroll/runs/[runId]/employees/[employeeId]">) {
  const { tenantSlug, runId, employeeId } = await params;
  if (!uuid.safeParse(runId).success || !uuid.safeParse(employeeId).success) notFound();
  const ctx = await getTenantContext(tenantSlug);
  const d = await pageRead(getRunEmployee(appDb(), ctx, runId, employeeId));
  const t = await getTranslations("payroll.run");
  const f = await getFormatter();
  const ar = (await getLocale()) === "ar";
  const slug = ctx.tenantSlug;
  const flagged = d.flags.negativeNet || d.flags.capExceeded;
  const snap = d.snapshot as { fraction?: string; absences?: number; overtimeMinutes?: number; workingDays?: number };
  return (
    <div className="flex flex-col gap-4">
      <Link className="underline" href={`/${slug}/payroll/runs/${d.runId}`}>
        {t("back", { period: d.period })}
      </Link>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-h2 font-semibold">
          {ar ? d.nameAr : d.nameEn} (<bdi className="tabular">{d.number}</bdi>)
        </h2>
        {flagged && d.status === "calculated" && allows(ctx, "payroll.run.process") ? (
          <OverrideDialog slug={slug} runId={d.runId} employeeId={d.employeeId} current={d.overrideReason} />
        ) : null}
      </div>
      <ul className="flex flex-wrap gap-2">
        {(["negativeNet", "capExceeded", "noSalary", "noBank"] as const)
          .filter((k) => d.flags[k])
          .map((k) => (
            <li key={k}>
              <Badge variant="warning">{t(`flag.${k}`)}</Badge>
            </li>
          ))}
      </ul>
      {d.overrideReason ? <p>{t("overrideReason", { reason: d.overrideReason })}</p> : null}
      <dl className="grid gap-2 sm:grid-cols-4">
        {snap.fraction !== undefined ? (
          <div>
            <dt className="text-caption text-muted-foreground">{t("snapshot.fraction")}</dt>
            <dd className="tabular">{snap.fraction}</dd>
          </div>
        ) : null}
        {snap.absences !== undefined ? (
          <div>
            <dt className="text-caption text-muted-foreground">{t("snapshot.absences")}</dt>
            <dd className="tabular">{f.number(snap.absences)}</dd>
          </div>
        ) : null}
        {snap.overtimeMinutes !== undefined ? (
          <div>
            <dt className="text-caption text-muted-foreground">{t("snapshot.overtime")}</dt>
            <dd className="tabular">{f.number(Math.round((snap.overtimeMinutes / 60) * 100) / 100)}</dd>
          </div>
        ) : null}
        {snap.workingDays !== undefined ? (
          <div>
            <dt className="text-caption text-muted-foreground">{t("snapshot.workingDays")}</dt>
            <dd className="tabular">{f.number(snap.workingDays)}</dd>
          </div>
        ) : null}
      </dl>
      <PayLines
        lines={d.lines}
        gross={d.gross}
        deductions={d.deductions}
        net={d.net}
        employerCost={d.employerCost}
        showTrace
      />
    </div>
  );
}
