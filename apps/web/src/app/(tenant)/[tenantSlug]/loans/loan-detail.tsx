import "server-only";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import type { LoanDetail } from "@/server/dal/loans/loans";
import { getFormatter } from "@/server/format";
import { StatusBadge } from "../payroll/parts";
import { DisburseDialog, LoanChangeDialog, WithdrawLoanButton } from "./loan-forms";

/** One loan: terms, schedule, repayments and changes; the actions the member may take. */
export async function LoanDetailView({
  slug,
  loan,
  canWithdraw,
}: {
  slug: string;
  loan: LoanDetail;
  canWithdraw: boolean;
}) {
  const t = await getTranslations("loans.detail");
  const tl = await getTranslations("loans.list");
  const f = await getFormatter();
  const ar = (await getLocale()) === "ar";
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h2 className="text-h2 font-semibold">{ar ? loan.typeNameAr : loan.typeNameEn}</h2>
          <p className="text-muted-foreground">
            {ar ? loan.nameAr : loan.nameEn} (<bdi className="tabular">{loan.employeeNumber}</bdi>)
          </p>
          <span className="flex flex-wrap items-center gap-2">
            <StatusBadge status={loan.status} ns="loans.statuses" />
            {loan.workflowInstanceId ? (
              <Link className="underline" href={`/${slug}/approvals/${loan.workflowInstanceId}`}>
                {t("approval")}
              </Link>
            ) : null}
            {loan.hasConsent ? (
              <a className="underline" href={`/${slug}/loans/${loan.id}/consent`} target="_blank" rel="noopener">
                {t("consent")}
              </a>
            ) : null}
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          {canWithdraw && loan.status === "requested" ? <WithdrawLoanButton slug={slug} loanId={loan.id} /> : null}
          {loan.canManage && loan.status === "approved" ? <DisburseDialog slug={slug} loanId={loan.id} /> : null}
          {loan.canManage && loan.status === "active" ? <LoanChangeDialog slug={slug} loanId={loan.id} /> : null}
        </div>
      </div>
      <dl className="grid gap-3 sm:grid-cols-4">
        {(
          [
            ["principal", f.money(loan.principal)],
            ["paid", f.money(loan.paid)],
            ["outstanding", f.money(loan.outstanding)],
            ["installments", f.number(loan.installmentCount)],
            ["firstPeriod", loan.firstPeriod],
            ["disbursedAt", loan.disbursedAt ? f.date(loan.disbursedAt) : "—"],
            ["settledAt", loan.settledAt ? f.date(loan.settledAt) : "—"],
          ] as const
        ).map(([k, v]) => (
          <div key={k} className="rounded-lg border bg-card p-3">
            <dt className="text-caption text-muted-foreground">{t(k)}</dt>
            <dd className="font-semibold tabular">{v}</dd>
          </div>
        ))}
      </dl>
      {loan.reason ? <p>{t("reasonValue", { reason: loan.reason })}</p> : null}
      {loan.disbursementReference ? <p>{t("referenceValue", { reference: loan.disbursementReference })}</p> : null}
      {loan.installments.length > 0 ? (
        <section aria-labelledby="schedule" className="flex flex-col gap-2">
          <h3 id="schedule" className="text-h3 font-semibold">
            {t("schedule")}
          </h3>
          <div className="overflow-x-auto rounded-lg border bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("seq")}</TableHead>
                  <TableHead>{t("period")}</TableHead>
                  <TableHead className="text-end">{t("amount")}</TableHead>
                  <TableHead>{tl("status")}</TableHead>
                  <TableHead>{t("version")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loan.installments.map((i) => (
                  <TableRow key={`${i.version}-${i.seq}`}>
                    <TableCell className="tabular">{f.number(i.seq)}</TableCell>
                    <TableCell className="tabular">{i.period}</TableCell>
                    <TableCell className="text-end tabular">{f.money(i.amount)}</TableCell>
                    <TableCell>
                      <StatusBadge status={i.status} ns="loans.installmentStatuses" />
                    </TableCell>
                    <TableCell className="tabular">{f.number(i.version)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </section>
      ) : null}
      {loan.repayments.length > 0 ? (
        <section aria-labelledby="repayments" className="flex flex-col gap-2">
          <h3 id="repayments" className="text-h3 font-semibold">
            {t("repayments")}
          </h3>
          <ul>
            {loan.repayments.map((r) => (
              <li key={`${r.paidOn}-${r.amount}`}>
                <span className="tabular">{r.paidOn}</span> · <span className="tabular">{f.money(r.amount)}</span>
                {r.reference ? ` · ${r.reference}` : ""}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {loan.changes.length > 0 ? (
        <section aria-labelledby="changes" className="flex flex-col gap-2">
          <h3 id="changes" className="text-h3 font-semibold">
            {t("changes")}
          </h3>
          <ul className="flex flex-col gap-1">
            {loan.changes.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-2">
                <span>{t(`changeKinds.${c.kind}`)}</span>
                <StatusBadge status={c.status} ns="loans.changeStatuses" />
                <span className="text-muted-foreground">{c.reason}</span>
                <span className="text-caption text-muted-foreground">{f.date(c.createdAt)}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
