import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@dmhr/ui/components/card";
import { SETUP_STEPS } from "@dmhr/validation";
import { CheckIcon, CircleIcon } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/page-header";
import { allows, usable } from "@/server/context";
import { myAnnouncements } from "@/server/dal/engagement/announcements";
import { mySummary } from "@/server/dal/engagement/dashboard";
import { leaveBalances } from "@/server/dal/leave/balances";
import { unreadCount } from "@/server/dal/notifications";
import { listMyPayslips } from "@/server/dal/payroll/payslips";
import { canSetUp, setupStatus } from "@/server/dal/organization/setup";
import { countMyOpenTasks } from "@/server/dal/workflow";
import { appDb } from "@/server/db";
import { getFormatter } from "@/server/format";
import { getSession } from "@/server/session";
import { getTenantContext } from "@/server/tenant-context";
import { Day, DateTime } from "@/components/dates";
import { getLocale } from "next-intl/server";
import { DismissChecklist } from "./setup/setup-forms";

/**
 * Home: approvals and notifications for everyone; for employees, their own dashboard (MODULES M:
 * today's attendance, leave balances, pending requests, the latest payslip, announcements and
 * documents about to expire); for managers, a way to their team (MODULES N). Owners land in the
 * setup wizard until the workspace has a company, then see the setup checklist (D42).
 */
export default async function TenantHome({ params }: PageProps<"/[tenantSlug]">) {
  const { tenantSlug } = await params;
  const ctx = await getTenantContext(tenantSlug);
  const session = (await getSession())!;
  const setup = canSetUp(ctx) && !ctx.restricted ? await setupStatus(appDb(), ctx) : null;
  if (setup?.needsCompany) redirect(`/${ctx.tenantSlug}/setup`);
  const showChecklist = setup && !setup.dismissed && SETUP_STEPS.some((s) => !setup.done[s]);
  const t = await getTranslations("home");
  const ts = await getTranslations("setup");
  const f = await getFormatter();
  const [tasks, unread] = await Promise.all([
    ctx.restricted ? Promise.resolve(0) : countMyOpenTasks(appDb(), ctx),
    unreadCount(appDb(), ctx),
  ]);
  const base = `/${ctx.tenantSlug}`;
  const db = appDb();
  const employee = !ctx.restricted && ctx.employeeId !== null && allows(ctx, "self.profile.view");
  const quiet = <T,>(p: Promise<T>, fallback: T) => p.catch(() => fallback);
  const [summary, balances, payslips, announcements] = employee
    ? await Promise.all([
        quiet(mySummary(db, ctx), null),
        usable(ctx, "self.leave.view") ? quiet(leaveBalances(db, ctx, null), []) : Promise.resolve([]),
        usable(ctx, "self.payslip.view") ? quiet(listMyPayslips(db, ctx), []) : Promise.resolve([]),
        ctx.access.enabledModules.has("engagement") ? quiet(myAnnouncements(db, ctx, 3), []) : Promise.resolve([]),
      ])
    : [null, [], [], []];
  const ar = (await getLocale()) === "ar";
  const latestPayslip = payslips[0] ?? null;
  return (
    <>
      <PageHeader
        title={t("greeting", { name: session.user.name })}
        description={t("description", { workspace: ctx.tenantName })}
      />
      {showChecklist ? (
        <Card>
          <CardHeader>
            <CardTitle>
              <h2>{ts("checklistTitle")}</h2>
            </CardTitle>
            <CardDescription>{ts("checklistDescription")}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <ul className="flex flex-col gap-2">
              {SETUP_STEPS.map((s) => (
                <li key={s} className="flex items-center gap-2">
                  {setup.done[s] ? (
                    <CheckIcon className="size-4 text-success" aria-hidden />
                  ) : (
                    <CircleIcon className="size-4 text-muted-foreground" aria-hidden />
                  )}
                  <Link className="text-primary underline-offset-4 hover:underline" href={`${base}/setup?step=${s}`}>
                    {ts(`steps.${s}`)}
                  </Link>
                  <span className="sr-only">{setup.done[s] ? ts("stepDone") : ts("stepOpen")}</span>
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap gap-2">
              <Link className="text-primary underline-offset-4 hover:underline" href={`${base}/setup`}>
                {ts("resume")}
              </Link>
              <DismissChecklist slug={ctx.tenantSlug} dismissed={false} />
            </div>
          </CardContent>
        </Card>
      ) : null}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle>
              <h2>{t("approvalsTitle")}</h2>
            </CardTitle>
            <CardDescription>
              {tasks > 0 ? t("approvalsWaiting", { count: tasks }) : t("approvalsNone")}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <p className="text-display font-semibold tabular">{f.number(tasks)}</p>
            <Link className="text-primary underline-offset-4 hover:underline" href={`${base}/approvals`}>
              {t("openApprovals")}
            </Link>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>
              <h2>{t("notificationsTitle")}</h2>
            </CardTitle>
            <CardDescription>
              {unread > 0 ? t("notificationsUnread", { count: unread }) : t("notificationsNone")}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <p className="text-display font-semibold tabular">{f.number(unread)}</p>
            <Link className="text-primary underline-offset-4 hover:underline" href={`${base}/notifications`}>
              {t("openNotifications")}
            </Link>
          </CardContent>
        </Card>
        {employee && summary ? (
          <Card>
            <CardHeader>
              <CardTitle>
                <h2>{t("my.requestsTitle")}</h2>
              </CardTitle>
              <CardDescription>{t("my.requestsPending", { count: summary.pendingRequests })}</CardDescription>
            </CardHeader>
            <CardContent>
              <p className="text-display font-semibold tabular">{f.number(summary.pendingRequests)}</p>
              <Link className="text-primary underline-offset-4 hover:underline" href={`${base}/approvals?tab=requests`}>
                {t("my.openRequests")}
              </Link>
            </CardContent>
          </Card>
        ) : null}
        {allows(ctx, "team.dashboard.view") && !ctx.restricted ? (
          <Card>
            <CardHeader>
              <CardTitle>
                <h2>{t("teamTitle")}</h2>
              </CardTitle>
              <CardDescription>{t("teamDescription")}</CardDescription>
            </CardHeader>
            <CardContent>
              <Link className="text-primary underline-offset-4 hover:underline" href={`${base}/team`}>
                {t("openTeam")}
              </Link>
            </CardContent>
          </Card>
        ) : null}
      </div>
      {employee && summary ? (
        <div className="grid gap-4 lg:grid-cols-2">
          {usable(ctx, "self.attendance.view") ? (
            <Card>
              <CardHeader>
                <CardTitle>
                  <h2>{t("my.attendanceTitle")}</h2>
                </CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-1">
                {summary.attendance ? (
                  <>
                    <p className="font-medium">{t(`my.dayStatus.${summary.attendance.status}`)}</p>
                    {summary.attendance.firstIn ? (
                      <p className="text-muted-foreground">
                        {t("my.firstIn")} <DateTime value={summary.attendance.firstIn} />
                      </p>
                    ) : null}
                    {summary.attendance.lateMinutes > 0 ? (
                      <p className="text-warning">{t("my.late", { minutes: summary.attendance.lateMinutes })}</p>
                    ) : null}
                  </>
                ) : (
                  <p className="text-muted-foreground">{t("my.noPunch")}</p>
                )}
                <Link className="text-primary underline-offset-4 hover:underline" href={`${base}/me/attendance`}>
                  {t("my.openAttendance")}
                </Link>
              </CardContent>
            </Card>
          ) : null}
          {balances.length > 0 ? (
            <Card>
              <CardHeader>
                <CardTitle>
                  <h2>{t("my.leaveTitle")}</h2>
                </CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-1">
                <ul className="flex flex-col gap-1">
                  {balances
                    .filter((b) => b.usesBalance)
                    .slice(0, 4)
                    .map((b) => (
                      <li key={b.leaveTypeId} className="flex justify-between gap-3">
                        <span>{ar ? b.nameAr : b.nameEn}</span>
                        <span className="tabular">{f.number(b.available)}</span>
                      </li>
                    ))}
                </ul>
                <Link className="text-primary underline-offset-4 hover:underline" href={`${base}/me/leave`}>
                  {t("my.openLeave")}
                </Link>
              </CardContent>
            </Card>
          ) : null}
          {latestPayslip ? (
            <Card>
              <CardHeader>
                <CardTitle>
                  <h2>{t("my.payslipTitle")}</h2>
                </CardTitle>
                <CardDescription>
                  <bdi dir="ltr">{latestPayslip.period}</bdi>
                </CardDescription>
              </CardHeader>
              <CardContent>
                <Link
                  className="text-primary underline-offset-4 hover:underline"
                  href={`${base}/me/payslips/${latestPayslip.id}`}
                >
                  {t("my.openPayslip")}
                </Link>
              </CardContent>
            </Card>
          ) : null}
          {summary.expiringDocuments.length > 0 ? (
            <Card>
              <CardHeader>
                <CardTitle>
                  <h2>{t("my.documentsTitle")}</h2>
                </CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-1">
                <ul className="flex flex-col gap-1">
                  {summary.expiringDocuments.map((d) => (
                    <li key={d.id}>
                      {ar ? d.categoryAr : d.categoryEn} · {d.title} ·{" "}
                      <span className={d.expiryDate < summary.today ? "text-danger" : "text-warning"}>
                        <Day value={d.expiryDate} />
                      </span>
                    </li>
                  ))}
                </ul>
                <Link className="text-primary underline-offset-4 hover:underline" href={`${base}/me/documents`}>
                  {t("my.openDocuments")}
                </Link>
              </CardContent>
            </Card>
          ) : null}
          {announcements.length > 0 ? (
            <Card className="lg:col-span-2">
              <CardHeader>
                <CardTitle>
                  <h2>{t("my.announcementsTitle")}</h2>
                </CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                <ul className="flex flex-col gap-3">
                  {announcements.map((a) => (
                    <li key={a.id} className="flex flex-col gap-0.5">
                      <span className="font-medium">{ar ? a.titleAr : a.titleEn}</span>
                      <span className="line-clamp-2 text-muted-foreground">{ar ? a.bodyAr : a.bodyEn}</span>
                      {a.requiresAck && !a.acked ? <span className="text-warning">{t("my.needsAck")}</span> : null}
                    </li>
                  ))}
                </ul>
                <Link className="text-primary underline-offset-4 hover:underline" href={`${base}/announcements`}>
                  {t("my.openAnnouncements")}
                </Link>
              </CardContent>
            </Card>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
