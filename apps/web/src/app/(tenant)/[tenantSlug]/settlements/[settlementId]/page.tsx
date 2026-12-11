import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import { uuid } from "@dmhr/validation";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { todayOf } from "@/server/dal/employees/access";
import { type SettlementLineView, getSettlement } from "@/server/dal/settlements/settlements";
import { appDb } from "@/server/db";
import { type Formatter, getFormatter } from "@/server/format";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { SettlementStatusBadge, calendarDay } from "../parts";
import {
  LockSettlementButton,
  ManualLineDialog,
  OverrideDialog,
  PaidDialog,
  RecalculateDialog,
  RemoveLineButton,
  ReverseSettlementDialog,
  SubmitSettlementButton,
  WithdrawSettlementButton,
} from "../settlement-forms";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("settlements.detail"))("title") };
}

type T = Awaited<ReturnType<typeof getTranslations<"settlements.details">>>;
type Inputs = Record<string, unknown>;

/** What a line was calculated from (MODULES L: every line keeps its inputs). */
function lineDetail(line: SettlementLineView, t: T, f: Formatter, ar: boolean): string[] {
  const i = line.inputs as Inputs;
  const money = (v: unknown) => f.money(String(v));
  switch (line.kind) {
    case "unpaid_salary": {
      const months = (i.months as { period: string; gross: string; deductions: string; net: string }[]) ?? [];
      if (months.length === 0) return [t("noUnpaidSalary")];
      return months.map((m) =>
        t("salaryMonth", {
          period: m.period,
          gross: money(m.gross),
          deductions: money(m.deductions),
          net: money(m.net),
        }),
      );
    }
    case "eos":
      return [
        t("eos", {
          wage: money(i.wage),
          years: f.number(Number(Number(i.serviceYears).toFixed(4))),
          full: money(i.fullAward),
          factor: f.number(Number(Number(i.factor).toFixed(4))),
        }),
      ];
    case "leave_encashment":
      return [t("encashment", { days: f.number(Number(Number(i.unusedDays).toFixed(4))), base: money(i.base) })];
    case "notice_compensation":
      return [
        i.by
          ? t(i.by === "employee" ? "noticeEmployee" : "noticeEmployer", {
              unserved: f.number(Number(i.unservedDays)),
              required: f.number(Number(i.requiredDays)),
              wage: money(i.wage),
            })
          : t("noNotice"),
      ];
    case "loan_recovery": {
      const loans = (i.loans as { nameAr: string; nameEn: string; balance: string }[]) ?? [];
      if (loans.length === 0) return [t("noLoans")];
      return loans.map((l) => `${ar ? l.nameAr : l.nameEn}: ${money(l.balance)}`);
    }
    default:
      return [];
  }
}

/** One final settlement: the exit, the service, every line with its inputs, and the actions. */
export default async function SettlementPage({ params }: PageProps<"/[tenantSlug]/settlements/[settlementId]">) {
  const { tenantSlug, settlementId } = await params;
  if (!uuid.safeParse(settlementId).success) notFound();
  const ctx = await getTenantContext(tenantSlug);
  const s = await pageRead(getSettlement(appDb(), ctx, settlementId));
  const t = await getTranslations("settlements.detail");
  const tf = await getTranslations("settlements.fields");
  const tk = await getTranslations("settlements.lineKinds");
  const td = await getTranslations("settlements.details");
  const te = await getTranslations("employees.exitTypes");
  const f = await getFormatter();
  const ar = (await getLocale()) === "ar";
  const slug = ctx.tenantSlug;
  const name = ar ? s.nameAr : s.nameEn;
  const date = (v: string | null) => (v ? f.date(calendarDay(v)) : "—");
  const service = t("serviceValue", {
    years: f.number(s.service.years),
    months: f.number(s.service.months),
    days: f.number(s.service.days),
  });
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h2 className="text-h2 font-semibold">{t("heading", { name })}</h2>
          <p className="text-muted-foreground">
            <bdi className="tabular">{s.employeeNumber}</bdi> · {ar ? s.companyNameAr : s.companyNameEn}
          </p>
          <span className="flex flex-wrap items-center gap-2">
            <SettlementStatusBadge status={s.status} />
            {s.workflowInstanceId ? (
              <Link className="underline" href={`/${slug}/approvals/${s.workflowInstanceId}`}>
                {t("approval")}
              </Link>
            ) : null}
            {s.hasStatement ? (
              <a className="underline" href={`/${slug}/settlements/${s.id}/statement`}>
                {t("statement")}
              </a>
            ) : s.status === "locked" || s.status === "paid" ? (
              <span className="text-caption text-muted-foreground">{t("statementPending")}</span>
            ) : null}
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          {s.can.calculate ? (
            <RecalculateDialog
              slug={slug}
              settlementId={s.id}
              resignation={s.exit.exitType === "resignation"}
              art87={s.exit.art87}
              art87Reason={s.exit.art87Reason}
            />
          ) : null}
          {s.can.calculate ? <ManualLineDialog slug={slug} settlementId={s.id} /> : null}
          {s.can.submit ? <SubmitSettlementButton slug={slug} settlementId={s.id} /> : null}
          {s.can.withdraw ? <WithdrawSettlementButton slug={slug} settlementId={s.id} /> : null}
          {s.can.lock ? <LockSettlementButton slug={slug} settlementId={s.id} /> : null}
          {s.can.pay ? <PaidDialog slug={slug} settlementId={s.id} today={todayOf(ctx)} /> : null}
          {s.can.reverse ? <ReverseSettlementDialog slug={slug} settlementId={s.id} /> : null}
        </div>
      </div>
      <dl className="grid gap-3 sm:grid-cols-4">
        {(
          [
            ["hireDate", date(s.exit.hireDate)],
            ["noticeGivenOn", date(s.exit.noticeGivenOn)],
            ["lastWorkingDay", date(s.exit.lastWorkingDay)],
            ["exitType", te(s.exit.exitType) + (s.exit.art87 ? ` · ${t("art87")}` : "")],
            ["service", service],
            ["serviceYears", f.number(Number(s.service.serviceYears))],
            ["excludedDays", f.number(s.service.excludedDays)],
            ["eosWage", f.money(s.eosWage)],
            ["ruleSet", `${ar ? s.ruleSet.nameAr : s.ruleSet.nameEn} (${date(s.ruleSet.effectiveFrom)})`],
            ["calculatedAt", f.dateTime(s.calculatedAt)],
          ] as const
        ).map(([k, v]) => (
          <div key={k} className="rounded-lg border bg-card p-3">
            <dt className="text-caption text-muted-foreground">{tf(k)}</dt>
            <dd className="font-semibold tabular">{v}</dd>
          </div>
        ))}
      </dl>
      {s.exit.art87 && s.exit.art87Reason ? <p>{t("art87Value", { reason: s.exit.art87Reason })}</p> : null}
      {s.exit.reason ? <p>{t("exitReasonValue", { reason: s.exit.reason })}</p> : null}
      <section aria-labelledby="lines" className="flex flex-col gap-2">
        <h3 id="lines" className="text-h3 font-semibold">
          {t("lines")}
        </h3>
        <div className="overflow-x-auto rounded-lg border bg-card">
          <Table aria-labelledby="lines">
            <TableHeader>
              <TableRow>
                <TableHead>{t("line")}</TableHead>
                <TableHead className="text-end">{t("calculated")}</TableHead>
                <TableHead className="text-end">{t("amount")}</TableHead>
                <TableHead>
                  <span className="sr-only">{tf("actions")}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {s.lines.map((l) => {
                const label = l.description ? `${tk(l.kind)}: ${l.description}` : tk(l.kind);
                const manual = l.kind === "manual_earning" || l.kind === "manual_deduction";
                return (
                  <TableRow key={l.id}>
                    <TableCell>
                      <div className="font-medium">{label}</div>
                      {lineDetail(l, td, f, ar).map((d) => (
                        <div key={d} className="text-caption text-muted-foreground">
                          {d}
                        </div>
                      ))}
                      {l.overridden ? (
                        <div className="text-caption text-warning">
                          {t("overridden", { reason: l.overrideReason ?? "" })}
                        </div>
                      ) : null}
                    </TableCell>
                    <TableCell className="text-end tabular">{f.money(l.calculatedAmount)}</TableCell>
                    <TableCell className="text-end font-semibold tabular">{f.money(l.amount)}</TableCell>
                    <TableCell className="text-end">
                      {s.can.override && !manual ? (
                        <OverrideDialog slug={slug} settlementId={s.id} lineId={l.id} amount={l.amount} label={label} />
                      ) : null}
                      {s.can.calculate && manual ? (
                        <RemoveLineButton slug={slug} settlementId={s.id} lineId={l.id} label={label} />
                      ) : null}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
            <TableFooter>
              <TableRow>
                <TableCell className="font-semibold">{t("total")}</TableCell>
                <TableCell />
                <TableCell className="text-end font-semibold tabular">{f.money(s.total)}</TableCell>
                <TableCell />
              </TableRow>
            </TableFooter>
          </Table>
        </div>
        <p className="text-caption text-muted-foreground">{t("signHint")}</p>
      </section>
      {s.paidAt ? <p>{t("paidValue", { date: date(s.paidOn), reference: s.paymentReference ?? "—" })}</p> : null}
      {s.reversedAt ? (
        <p>{t("reversedValue", { date: f.dateTime(s.reversedAt), reason: s.reversalReason ?? "" })}</p>
      ) : null}
    </div>
  );
}
