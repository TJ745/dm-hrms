import { PROBATION_MAX_DAYS, probationEnd } from "@dmhr/business-logic";
import { Alert, AlertDescription } from "@dmhr/ui/components/alert";
import { Badge } from "@dmhr/ui/components/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import { InfoIcon } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import type * as React from "react";
import { Day } from "@/components/dates";
import {
  employeeChoices,
  getEmployeeRelations,
  getEmploymentHistory,
  placementOptions,
} from "@/server/dal/employees/employees";
import { lifecycleState } from "@/server/dal/employees/lifecycle";
import { appDb } from "@/server/db";
import { getFormatter } from "@/server/format";
import { pageRead } from "@/server/tenant-context";
import { Section, WorkSummary } from "../../record-sections";
import { loadEmployee } from "../load";
import {
  ChangeDialog,
  ConfirmationDialog,
  ContractDialog,
  ExitDialog,
  ExtensionDialog,
  RehireDialog,
  WithdrawChangeButton,
} from "../lifecycle-controls";

const EVENT_VARIANT = {
  draft: "neutral",
  pending: "info",
  approved: "info",
  applied: "success",
  rejected: "danger",
  cancelled: "neutral",
} as const;

/** The employment tab: today's placement, lifecycle actions, the effective-dated history and contracts. */
export default async function EmploymentPage({ params }: PageProps<"/[tenantSlug]/employees/[employeeId]/employment">) {
  const { tenantSlug, employeeId } = await params;
  const { ctx, employee } = await loadEmployee(tenantSlug, employeeId);
  if (employee.level !== "full") notFound();
  const db = appDb();
  const manage = employee.can.lifecycle;
  const [history, relations, state, options, managers] = await pageRead(
    Promise.all([
      getEmploymentHistory(db, ctx, employee.id),
      getEmployeeRelations(db, ctx, employee.id),
      manage ? lifecycleState(db, ctx, employee.id) : Promise.resolve(null),
      manage ? placementOptions(db, ctx, "employee.lifecycle.manage") : Promise.resolve(null),
      manage ? employeeChoices(db, ctx, ["employee.lifecycle.manage"]) : Promise.resolve(null),
    ]),
  );
  const t = await getTranslations("employees");
  const ar = (await getLocale()) === "ar";
  const f = await getFormatter();
  const slug = ctx.tenantSlug;
  const today = history.today;
  const name = (n: { nameAr: string; nameEn: string } | null) => (n ? (ar ? n.nameAr : n.nameEn) : "—");
  const choices = options && managers ? { ...options, managers } : null;
  const latestRecord = history.records[0];
  const activeContract = relations.contracts.find((c) => c.status === "active");

  let actions: React.ReactNode = null;
  if (state && choices) {
    const busy = state.pending !== null;
    actions = (
      <>
        {!busy && state.onProbation && state.probationEndDate && state.hireDate ? (
          <>
            <ConfirmationDialog slug={slug} employeeId={employee.id} today={today} />
            <ExtensionDialog
              slug={slug}
              employeeId={employee.id}
              probationEndDate={state.probationEndDate}
              probationEndLabel={f.date(new Date(`${state.probationEndDate}T00:00:00Z`))}
              maxEndDate={probationEnd(state.hireDate, PROBATION_MAX_DAYS) ?? state.probationEndDate}
            />
          </>
        ) : null}
        {!busy && !state.exited && employee.place ? (
          <ChangeDialog
            slug={slug}
            employeeId={employee.id}
            choices={choices}
            current={employee.place.ids}
            today={today}
          />
        ) : null}
        {!busy && !state.exited && !state.leaving ? (
          <ExitDialog slug={slug} employeeId={employee.id} today={today} />
        ) : null}
        {state.exited ? (
          <RehireDialog
            slug={slug}
            employeeId={employee.id}
            choices={choices}
            previous={latestRecord?.ids}
            today={today}
          />
        ) : null}
      </>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {state?.pending ? (
        <Alert>
          <InfoIcon aria-hidden />
          <AlertDescription>
            {t("lifecycle.pendingNotice", { type: t(`eventTypes.${state.pending.type}`) })}{" "}
            <Link
              className="font-medium text-primary underline-offset-4 hover:underline"
              href={`/${slug}/employees/events/${state.pending.id}`}
            >
              {t("lifecycle.viewRequest")}
            </Link>
          </AlertDescription>
        </Alert>
      ) : null}
      <WorkSummary employee={employee} actions={actions} />

      <Section title={t("history.title")} description={t("history.description")}>
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("history.from")}</TableHead>
                <TableHead>{t("history.to")}</TableHead>
                <TableHead>{t("fields.company")}</TableHead>
                <TableHead>{t("fields.branch")}</TableHead>
                <TableHead>{t("fields.department")}</TableHead>
                <TableHead>{t("fields.designation")}</TableHead>
                <TableHead>{t("fields.grade")}</TableHead>
                <TableHead>{t("fields.manager")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {history.records.map((r) => {
                const current = r.effectiveFrom <= today && (!r.effectiveTo || r.effectiveTo > today);
                return (
                  <TableRow key={r.id} aria-current={current ? "true" : undefined}>
                    <TableCell className="whitespace-nowrap">
                      <Day value={r.effectiveFrom} />
                      {current ? (
                        <Badge variant="success" className="ms-2">
                          {t("history.current")}
                        </Badge>
                      ) : r.effectiveFrom > today ? (
                        <Badge variant="info" className="ms-2">
                          {t("history.scheduled")}
                        </Badge>
                      ) : null}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      {/* effectiveTo is the next record's first day: the last day is the one before. */}
                      {r.effectiveTo ? <Day value={dayBefore(r.effectiveTo)} /> : "—"}
                    </TableCell>
                    <TableCell>{name(r.company)}</TableCell>
                    <TableCell>{name(r.branch)}</TableCell>
                    <TableCell>{name(r.department)}</TableCell>
                    <TableCell>{name(r.designation)}</TableCell>
                    <TableCell>{name(r.grade)}</TableCell>
                    <TableCell>{r.manager ? (ar ? r.manager.nameAr : r.manager.nameEn) : "—"}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      </Section>

      <Section title={t("history.events")}>
        {history.events.length === 0 ? (
          <p className="text-muted-foreground">{t("history.noEvents")}</p>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("history.effective")}</TableHead>
                  <TableHead>{t("history.event")}</TableHead>
                  <TableHead>{t("fields.status")}</TableHead>
                  <TableHead>{t("lifecycle.note")}</TableHead>
                  {manage ? <TableHead className="text-end">{t("actions")}</TableHead> : null}
                </TableRow>
              </TableHeader>
              <TableBody>
                {history.events.map((e, i) => {
                  const withdrawable =
                    manage &&
                    (e.type === "promotion" || e.type === "transfer") &&
                    e.status === "applied" &&
                    e.effectiveDate > today &&
                    !history.events
                      .slice(0, i)
                      .some((x) => x.status === "applied" && x.effectiveDate > e.effectiveDate);
                  return (
                    <TableRow key={e.id}>
                      <TableCell className="whitespace-nowrap">
                        <Day value={e.effectiveDate} />
                      </TableCell>
                      <TableCell>
                        <Link
                          className="text-primary underline-offset-4 hover:underline"
                          href={`/${slug}/employees/events/${e.id}`}
                        >
                          {t(`eventTypes.${e.type}`)}
                        </Link>
                      </TableCell>
                      <TableCell>
                        <Badge variant={EVENT_VARIANT[e.status]}>{t(`eventStatuses.${e.status}`)}</Badge>
                      </TableCell>
                      <TableCell className="max-w-80 truncate">{e.note ?? "—"}</TableCell>
                      {manage ? (
                        <TableCell className="text-end">
                          {withdrawable ? <WithdrawChangeButton slug={slug} eventId={e.id} /> : null}
                        </TableCell>
                      ) : null}
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </Section>

      <Section
        title={t("contracts.title")}
        actions={
          manage && activeContract && !state?.exited ? (
            <ContractDialog
              slug={slug}
              employeeId={employee.id}
              today={today}
              current={{
                contractType: activeContract.type,
                contractEndDate: activeContract.endDate,
                probationDays: activeContract.probationDays,
                noticeDaysEmployee: activeContract.noticeDaysEmployee,
                noticeDaysEmployer: activeContract.noticeDaysEmployer,
              }}
            />
          ) : null
        }
      >
        {relations.contracts.length === 0 ? (
          <p className="text-muted-foreground">{t("contracts.empty")}</p>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("fields.contractType")}</TableHead>
                  <TableHead>{t("contracts.startDate")}</TableHead>
                  <TableHead>{t("fields.contractEndDate")}</TableHead>
                  <TableHead>{t("fields.probationDays")}</TableHead>
                  <TableHead>{t("contracts.notice")}</TableHead>
                  <TableHead>{t("fields.status")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {relations.contracts.map((c) => (
                  <TableRow key={c.id}>
                    <TableCell>{t(`contractTypes.${c.type}`)}</TableCell>
                    <TableCell>
                      <Day value={c.startDate} />
                    </TableCell>
                    <TableCell>
                      <Day value={c.endDate} />
                    </TableCell>
                    <TableCell className="tabular">{f.number(c.probationDays)}</TableCell>
                    <TableCell className="tabular">
                      {t("contracts.noticeDays", {
                        employee: f.number(c.noticeDaysEmployee),
                        employer: f.number(c.noticeDaysEmployer),
                      })}
                    </TableCell>
                    <TableCell>
                      <Badge variant={c.status === "active" ? "success" : "neutral"}>
                        {t(`contracts.statuses.${c.status}`)}
                      </Badge>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </Section>
    </div>
  );
}

function dayBefore(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}
