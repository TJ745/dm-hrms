import { Table, TableBody, TableCell, TableRow } from "@dmhr/ui/components/table";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { EmptyState } from "@/components/page-header";
import { allows, usable } from "@/server/context";
import { todayOf } from "@/server/dal/employees/access";
import { listEmployeePayslips } from "@/server/dal/payroll/payslips";
import { getEmployeePay } from "@/server/dal/payroll/salary";
import { listComponents, listStructures } from "@/server/dal/payroll/setup";
import { provisionPreview } from "@/server/dal/settlements/settlements";
import { appDb } from "@/server/db";
import { DomainError } from "@/server/result";
import { getFormatter } from "@/server/format";
import { pageRead } from "@/server/tenant-context";
import { PayslipTable } from "../../../payroll/payslip-table";
import { RequestAdjustmentDialog, SetSalaryDialog, SiMembershipDialog } from "../../../payroll/payroll-forms";
import { loadEmployee } from "../load";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("employees.tabs"))("pay") };
}

/**
 * One employee's pay (MODULES J; D58): salary history and social-insurance membership for
 * salary viewers, payslips for payroll staff. Salaries are set from a date with a reason.
 */
export default async function EmployeePayPage({ params }: PageProps<"/[tenantSlug]/employees/[employeeId]/pay">) {
  const { tenantSlug, employeeId } = await params;
  const { ctx, employee } = await loadEmployee(tenantSlug, employeeId);
  if (!employee.can.pay) notFound();
  const db = appDb();
  const pay = await pageRead(getEmployeePay(db, ctx, employee.id));
  const t = await getTranslations("payroll.salary");
  const ts = await getTranslations("payroll.siMember");
  const f = await getFormatter();
  const ar = (await getLocale()) === "ar";
  const slug = ctx.tenantSlug;
  const today = todayOf(ctx);
  const needsSetup = (pay.canManage || allows(ctx, "payroll.adjustment.manage")) && pay.companyId;
  const [structures, components] = needsSetup
    ? await Promise.all([
        pageRead(listStructures(db, ctx, pay.companyId!)),
        pageRead(listComponents(db, ctx, pay.companyId!)),
      ])
    : [[], []];
  const payslips = pay.canViewPayslips ? await pageRead(listEmployeePayslips(db, ctx, employee.id)) : [];
  // "If this employee left today" (MODULES L), for settlement viewers whose scope covers them.
  const provision = usable(ctx, "settlement.view")
    ? await provisionPreview(db, ctx, employee.id).catch((error: unknown) => {
        if (error instanceof DomainError) return null;
        throw error;
      })
    : null;
  const tp = await getTranslations("settlements.provision");
  const name = (c: { nameAr: string; nameEn: string; code: string }) => `${ar ? c.nameAr : c.nameEn} (${c.code})`;
  const current = pay.salaries.find((s) => s.effectiveTo === null || s.effectiveTo > today) ?? null;
  return (
    <div className="flex flex-col gap-6">
      {pay.canViewSalary ? (
        <>
          <section aria-labelledby="salary" className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id="salary" className="text-h3 font-semibold">
                {t("title")}
              </h2>
              {pay.canManage && pay.companyId ? (
                <SetSalaryDialog
                  slug={slug}
                  employeeId={employee.id}
                  today={today}
                  current={current ? current.lines.map((l) => ({ componentId: l.componentId, amount: l.amount })) : []}
                  choices={{
                    structures: structures
                      .filter((s) => s.active)
                      .map((s) => ({ id: s.id, label: ar ? s.nameAr : s.nameEn, lines: s.lines })),
                    components: components
                      .filter((c) => c.nature === "fixed" && c.active)
                      .map((c) => ({ value: c.id, label: name(c) })),
                  }}
                />
              ) : null}
            </div>
            {pay.salaries.length === 0 ? (
              <EmptyState title={t("none")} />
            ) : (
              <ul className="flex flex-col gap-3">
                {pay.salaries.map((s) => (
                  <li key={s.id} className="rounded-lg border bg-card p-3">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <span className="font-medium">
                        {t("range", { from: s.effectiveFrom, to: s.effectiveTo ?? t("open") })}
                      </span>
                      <span className="font-semibold tabular">{f.money(s.total)}</span>
                    </div>
                    <Table>
                      <TableBody>
                        {s.lines.map((l) => (
                          <TableRow key={l.componentId}>
                            <TableCell>{ar ? l.nameAr : l.nameEn}</TableCell>
                            <TableCell className="text-end tabular">{f.money(l.amount)}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                    <p className="text-caption text-muted-foreground">{t("reasonValue", { reason: s.reason })}</p>
                  </li>
                ))}
              </ul>
            )}
          </section>
          {pay.si ? (
            <section aria-labelledby="si" className="flex flex-col gap-2 rounded-lg border bg-card p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 id="si" className="text-h3 font-semibold">
                  {ts("title")}
                </h2>
                {pay.canManage ? (
                  <SiMembershipDialog
                    slug={slug}
                    employeeId={employee.id}
                    registeredOn={pay.si.registeredOn}
                    exempt={pay.si.exempt}
                  />
                ) : null}
              </div>
              <dl className="grid gap-2 sm:grid-cols-3">
                <div>
                  <dt className="text-caption text-muted-foreground">{ts("registeredOn")}</dt>
                  <dd className="tabular">{pay.si.registeredOn ?? ts("hireDate")}</dd>
                </div>
                <div>
                  <dt className="text-caption text-muted-foreground">{ts("exempt")}</dt>
                  <dd>{pay.si.exempt ? ts("yes") : ts("no")}</dd>
                </div>
                <div>
                  <dt className="text-caption text-muted-foreground">{ts("group")}</dt>
                  <dd>{pay.si.nationality === "SA" ? ts("saudi") : ts("nonSaudi")}</dd>
                </div>
              </dl>
            </section>
          ) : null}
        </>
      ) : null}
      {provision ? (
        <section aria-labelledby="provision" className="flex flex-col gap-3">
          <h2 id="provision" className="text-h3 font-semibold">
            {tp("title")}
          </h2>
          <p className="text-muted-foreground">
            {tp("hint", { date: f.date(new Date(`${provision.asOf}T12:00:00Z`)) })}
          </p>
          <dl className="grid gap-3 sm:grid-cols-4">
            {(
              [
                [
                  "service",
                  tp("serviceValue", {
                    years: f.number(provision.service.years),
                    months: f.number(provision.service.months),
                    days: f.number(provision.service.days),
                  }),
                ],
                ["wage", f.money(provision.wage)],
                ["award", f.money(provision.award)],
                ["resignation", f.money(provision.resignation)],
              ] as const
            ).map(([k, v]) => (
              <div key={k} className="rounded-lg border bg-card p-3">
                <dt className="text-caption text-muted-foreground">{tp(k)}</dt>
                <dd className="font-semibold tabular">{v}</dd>
              </div>
            ))}
          </dl>
        </section>
      ) : null}
      {pay.canViewPayslips ? (
        <section aria-labelledby="payslips" className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="payslips" className="text-h3 font-semibold">
              {t("payslips")}
            </h2>
            {allows(ctx, "payroll.adjustment.manage") && pay.companyId ? (
              <RequestAdjustmentDialog
                slug={slug}
                employeeId={employee.id}
                period={today.slice(0, 7)}
                components={components.filter((c) => c.active).map((c) => ({ value: c.id, label: name(c) }))}
              />
            ) : null}
          </div>
          {payslips.length === 0 ? (
            <EmptyState title={t("noPayslips")} />
          ) : (
            <PayslipTable slug={slug} rows={payslips} href={(id) => `/${slug}/payroll/payslips/${id}`} showPublished />
          )}
        </section>
      ) : null}
    </div>
  );
}
