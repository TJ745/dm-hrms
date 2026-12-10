import { addDays } from "@dmhr/business-logic";
import { Badge } from "@dmhr/ui/components/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { ConfirmAction } from "@/components/confirm-action";
import { DateTime, Day } from "@/components/dates";
import type { LeaveBalanceView, LedgerEntryView } from "@/server/dal/leave/balances";
import type { LeaveRequestDetail, LeaveRequestRow } from "@/server/dal/leave/views";
import { getFormatter } from "@/server/format";
import { REQUEST_VARIANT } from "../attendance/parts";
import { withdrawLeaveAction } from "./actions";
import { CancellationDialog, ChangeLeaveDialog } from "./leave-forms";

// Display parts shared by the leave pages (server components).

type Unit = "day" | "half_day" | "hour";

/** A request's status in words; colour only reinforces it. */
export async function LeaveStatus({ status }: { status: string }) {
  const t = await getTranslations("leave.statuses");
  return <Badge variant={REQUEST_VARIANT[status] ?? "neutral"}>{t(status)}</Badge>;
}

/** "3 days", "2.5 hours": an amount in the type's unit, in the reader's digits. */
export async function Amount({ value, unit }: { value: number; unit: Unit }) {
  const t = await getTranslations("leave.amount");
  const f = await getFormatter();
  return (
    <bdi className="tabular">
      {t(unit === "hour" ? "hours" : "days", { count: Math.abs(value), value: f.number(value) })}
    </bdi>
  );
}

/** First and last day, with the half days marked. */
async function Dates({ row }: { row: Pick<LeaveRequestRow, "startDate" | "endDate" | "startHalf" | "endHalf"> }) {
  const t = await getTranslations("leave");
  return (
    <span className="whitespace-nowrap">
      <Day value={row.startDate} />
      {row.startHalf ? <span className="text-caption text-muted-foreground"> ({t("half")})</span> : null}
      {row.endDate !== row.startDate ? (
        <>
          {" – "}
          <Day value={row.endDate} />
          {row.endHalf ? <span className="text-caption text-muted-foreground"> ({t("half")})</span> : null}
        </>
      ) : null}
    </span>
  );
}

export async function RequestsTable({
  rows,
  hrefOf,
  showEmployee,
}: {
  rows: LeaveRequestRow[];
  hrefOf: (row: LeaveRequestRow) => string;
  showEmployee: boolean;
}) {
  const t = await getTranslations("leave.requests");
  const ar = (await getLocale()) === "ar";
  return (
    <div className="overflow-x-auto rounded-lg border bg-card">
      <Table>
        <TableHeader>
          <TableRow>
            {showEmployee ? <TableHead>{t("employee")}</TableHead> : null}
            <TableHead>{t("type")}</TableHead>
            <TableHead>{t("dates")}</TableHead>
            <TableHead>{t("amount")}</TableHead>
            <TableHead>{t("status")}</TableHead>
            <TableHead>
              <span className="sr-only">{t("open")}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => (
            <TableRow key={r.id}>
              {showEmployee ? (
                <TableCell>
                  <span className="flex flex-col">
                    <span>{ar ? r.nameAr : r.nameEn}</span>
                    <bdi className="text-caption text-muted-foreground tabular">{r.employeeNumber}</bdi>
                  </span>
                </TableCell>
              ) : null}
              <TableCell>{ar ? r.typeNameAr : r.typeNameEn}</TableCell>
              <TableCell>
                <Dates row={r} />
              </TableCell>
              <TableCell>
                <Amount value={r.amount} unit={r.unit} />
              </TableCell>
              <TableCell>
                <span className="flex flex-wrap gap-1">
                  <LeaveStatus status={r.status} />
                  {r.cancellationPending ? <Badge variant="warning">{t("cancellationPending")}</Badge> : null}
                </span>
              </TableCell>
              <TableCell className="text-end">
                <Link className="text-primary underline-offset-4 hover:underline" href={hrefOf(r)}>
                  {t("view")}
                  <span className="sr-only">
                    {" "}
                    {ar ? r.typeNameAr : r.typeNameEn} {r.startDate}
                  </span>
                </Link>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

/** Balances per leave type: what the year holds, what is waiting for approval, and what can be asked for. */
export async function BalancesTable({
  rows,
  ledgerHref,
}: {
  rows: LeaveBalanceView[];
  /** A link to the type's history, when shown. */
  ledgerHref?: (row: LeaveBalanceView) => string;
}) {
  const t = await getTranslations("leave.balances");
  const ar = (await getLocale()) === "ar";
  return (
    <div className="overflow-x-auto rounded-lg border bg-card">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("type")}</TableHead>
            <TableHead>{t("year")}</TableHead>
            <TableHead>{t("balance")}</TableHead>
            <TableHead>{t("pending")}</TableHead>
            <TableHead>{t("available")}</TableHead>
            <TableHead>{t("taken")}</TableHead>
            {ledgerHref ? (
              <TableHead>
                <span className="sr-only">{t("history")}</span>
              </TableHead>
            ) : null}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((b) => (
            <TableRow key={b.leaveTypeId}>
              <TableCell>{ar ? b.nameAr : b.nameEn}</TableCell>
              <TableCell className="whitespace-nowrap">
                {b.yearStart ? (
                  <>
                    <Day value={b.yearStart} /> – <Day value={b.yearEnd} />
                  </>
                ) : (
                  "—"
                )}
              </TableCell>
              <TableCell>{b.usesBalance ? <Amount value={b.balance} unit={b.unit} /> : "—"}</TableCell>
              <TableCell>{b.usesBalance ? <Amount value={b.pending} unit={b.unit} /> : "—"}</TableCell>
              <TableCell className="font-medium">
                {b.usesBalance ? <Amount value={b.available} unit={b.unit} /> : t("noBalance")}
              </TableCell>
              <TableCell>
                {/* Taken this leave year: usage less reversals for balance types. */}
                <Amount value={b.usesBalance ? -b.breakdown.used || 0 : b.taken} unit={b.unit} />
              </TableCell>
              {ledgerHref ? (
                <TableCell className="text-end">
                  {b.usesBalance ? (
                    <Link className="text-primary underline-offset-4 hover:underline" href={ledgerHref(b)}>
                      {t("history")}
                      <span className="sr-only"> {ar ? b.nameAr : b.nameEn}</span>
                    </Link>
                  ) : null}
                </TableCell>
              ) : null}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

/** The ledger of one type: every posting that explains the balance, newest first. */
export async function LedgerTable({ entries, unit }: { entries: LedgerEntryView[]; unit: Unit }) {
  const t = await getTranslations("leave.ledger");
  return (
    <div className="overflow-x-auto rounded-lg border bg-card">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("date")}</TableHead>
            <TableHead>{t("year")}</TableHead>
            <TableHead>{t("kind")}</TableHead>
            <TableHead>{t("amount")}</TableHead>
            <TableHead>{t("note")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {entries.map((e) => (
            <TableRow key={e.id}>
              <TableCell className="whitespace-nowrap">
                <Day value={e.entryDate} />
              </TableCell>
              <TableCell className="whitespace-nowrap">
                <Day value={e.leaveYearStart} />
              </TableCell>
              <TableCell>{t(`kinds.${e.kind}`)}</TableCell>
              <TableCell className={e.amount < 0 ? "text-danger" : undefined}>
                <Amount value={e.amount} unit={unit} />
              </TableCell>
              <TableCell className="max-w-md">{e.note ?? "—"}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

/** One request: what was asked, each counted day with its pay, cancellations and what can be done now. */
export async function RequestDetailView({ slug, detail }: { slug: string; detail: LeaveRequestDetail }) {
  const t = await getTranslations("leave.detail");
  const tr = await getTranslations("leave.requests");
  const ar = (await getLocale()) === "ar";
  const f = await getFormatter();
  const fields: [string, React.ReactNode][] = [
    [
      tr("employee"),
      <>
        {ar ? detail.nameAr : detail.nameEn} · <bdi className="tabular">{detail.employeeNumber}</bdi>
      </>,
    ],
    [tr("type"), ar ? detail.typeNameAr : detail.typeNameEn],
    [tr("dates"), <Dates key="d" row={detail} />],
    [tr("amount"), <Amount key="a" value={detail.amount} unit={detail.unit} />],
    [tr("status"), <LeaveStatus key="s" status={detail.status} />],
  ];
  if (detail.reason) fields.push([t("reason"), detail.reason]);
  if (detail.contact) fields.push([t("contact"), detail.contact]);
  if (detail.delegate) fields.push([t("delegate"), <bdi key="dl">{detail.delegate}</bdi>]);
  if (detail.attachmentName) fields.push([t("attachment"), <bdi key="at">{detail.attachmentName}</bdi>]);
  if (detail.originalEndDate) fields.push([t("originalEnd"), <Day key="oe" value={detail.originalEndDate} />]);
  if (detail.changeReason) fields.push([t("changeReason"), detail.changeReason]);
  const anyAction = detail.can.withdraw || detail.can.requestCancellation || detail.can.change;
  return (
    <div className="flex flex-col gap-6">
      <dl className="grid max-w-3xl gap-x-6 gap-y-3 sm:grid-cols-[12rem_1fr]">
        {fields.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-muted-foreground">{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>

      {anyAction ? (
        <div className="flex flex-wrap gap-2">
          {detail.can.withdraw ? (
            <ConfirmAction
              action={withdrawLeaveAction.bind(null, slug, detail.id)}
              trigger={t("withdraw")}
              title={t("withdrawTitle")}
              body={t("withdrawBody")}
              confirm={t("withdraw")}
              pending={t("withdrawing")}
              done={t("withdrawn")}
              destructive
            />
          ) : null}
          {detail.can.requestCancellation ? <CancellationDialog slug={slug} requestId={detail.id} /> : null}
          {detail.can.change ? (
            <ChangeLeaveDialog
              slug={slug}
              requestId={detail.id}
              min={detail.startDate}
              max={addDays(detail.endDate, -1)}
            />
          ) : null}
        </div>
      ) : null}

      {detail.days.length > 0 ? (
        <section aria-labelledby="days-h" className="flex flex-col gap-3">
          <h2 id="days-h" className="text-h3 font-semibold">
            {t("days")}
          </h2>
          <div className="max-w-2xl overflow-x-auto rounded-lg border bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("day")}</TableHead>
                  <TableHead>{t("counted")}</TableHead>
                  <TableHead>{t("pay")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {detail.days.map((d) => (
                  <TableRow key={d.date}>
                    <TableCell className="whitespace-nowrap">
                      <Day value={d.date} />
                    </TableCell>
                    <TableCell>
                      <Amount value={d.amount} unit={detail.unit} />
                    </TableCell>
                    <TableCell className="tabular">
                      {d.payPercent === null ? "—" : t("percent", { value: f.number(d.payPercent) })}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </section>
      ) : null}

      {detail.cancellations.length > 0 ? (
        <section aria-labelledby="canc-h" className="flex flex-col gap-3">
          <h2 id="canc-h" className="text-h3 font-semibold">
            {t("cancellations")}
          </h2>
          <ul className="flex max-w-3xl flex-col gap-2">
            {detail.cancellations.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-2 rounded-md border bg-card p-3">
                <LeaveStatus status={c.status} />
                <span className="text-caption text-muted-foreground">
                  <DateTime value={c.createdAt} />
                </span>
                <span className="basis-full">{c.reason}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
