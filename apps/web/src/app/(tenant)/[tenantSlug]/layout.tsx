import { Alert, AlertDescription } from "@dmhr/ui/components/alert";
import { InfoIcon, LifeBuoyIcon, MegaphoneIcon, TriangleAlertIcon } from "lucide-react";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { LocaleSwitch } from "@/components/locale-switch";
import { MobileNav } from "@/components/shell/mobile-nav";
import type { NavItem } from "@/components/shell/nav";
import { NotificationBell } from "@/components/shell/notification-bell";
import { SidebarNav } from "@/components/shell/sidebar-nav";
import { UserMenu } from "@/components/shell/user-menu";
import { serverEnv } from "@/env";
import { allows, type TenantContext, usable } from "@/server/context";
import { getMaintenanceBanner } from "@/server/dal/banners";
import { isPlatformStaff } from "@/server/dal/platform/context";
import { unreadCount } from "@/server/dal/notifications";
import { countPendingSupportRequests } from "@/server/dal/support";
import { countMyOpenTasks } from "@/server/dal/workflow";
import { appDb } from "@/server/db";
import { getFormatter } from "@/server/format";
import { getSession } from "@/server/session";
import { getTenantContext } from "@/server/tenant-context";
import { reportCatalogue } from "@/server/dal/reports";

const DAY_MS = 86_400_000;

function navFor(ctx: TenantContext, t: (k: string) => string, openTasks: number, supportRequests: number): NavItem[] {
  const base = `/${ctx.tenantSlug}`;
  // A suspended or cancelled workspace: its owners reach billing and export only (PRD §3.3).
  if (ctx.restricted) {
    return [
      { href: `${base}/billing`, label: t("billing"), icon: "billing" },
      { href: `${base}/export`, label: t("export"), icon: "export" },
    ];
  }
  const items: NavItem[] = [
    { href: base, label: t("home"), icon: "home", exact: true },
    { href: `${base}/approvals`, label: t("approvals"), icon: "approvals", count: openTasks },
    { href: `${base}/notifications`, label: t("notifications"), icon: "notifications" },
  ];
  // The employee's own record (D46): only for a member linked to an employee.
  if (ctx.employeeId && allows(ctx, "self.profile.view"))
    items.push({ href: `${base}/me`, label: t("me"), icon: "me" });
  if (allows(ctx, "team.dashboard.view")) items.push({ href: `${base}/team`, label: t("team"), icon: "team" });
  if (ctx.access.enabledModules.has("engagement") && !ctx.restricted)
    items.push({ href: `${base}/announcements`, label: t("announcements"), icon: "announcements" });
  if ((["hr_request.view", "hr_request.type.manage"] as const).some((c) => usable(ctx, c)))
    items.push({ href: `${base}/requests`, label: t("hrRequests"), icon: "hrRequests" });
  // Employees and documents (Phase 8): HR sees the directory, managers their team.
  if (allows(ctx, "employee.view") || allows(ctx, "team.employee.view")) {
    items.push({ href: `${base}/employees`, label: t("employees"), icon: "employees" });
  }
  if (allows(ctx, "document.view")) items.push({ href: `${base}/documents`, label: t("documents"), icon: "documents" });
  // Attendance and shifts (Phase 9): plan modules, so the plan must include them too.
  const attendanceCodes = [
    "attendance.view",
    "team.attendance.view",
    "attendance.manual.create",
    "overtime.view",
  ] as const;
  if (attendanceCodes.some((c) => usable(ctx, c)))
    items.push({ href: `${base}/attendance`, label: t("attendance"), icon: "attendance" });
  if (usable(ctx, "schedule.view") || usable(ctx, "team.schedule.view") || usable(ctx, "shift.manage"))
    items.push({ href: `${base}/shifts`, label: t("shifts"), icon: "shifts" });
  // Leave (Phase 10): requests, the calendar and the leave setup.
  const leaveCodes = [
    "leave.view",
    "team.leave.view",
    "leave.calendar.view",
    "leave.type.manage",
    "leave.policy.manage",
    "leave.balance.adjust",
  ] as const;
  if (leaveCodes.some((c) => usable(ctx, c))) items.push({ href: `${base}/leave`, label: t("leave"), icon: "leave" });
  // Payroll, loans and advances (Phase 11).
  const payrollCodes = ["payroll.view", "payroll.setup.manage"] as const;
  if (payrollCodes.some((c) => usable(ctx, c)))
    items.push({ href: `${base}/payroll`, label: t("payroll"), icon: "payroll" });
  if ((["loan.view", "loan.manage", "loan.type.manage"] as const).some((c) => usable(ctx, c)))
    items.push({ href: `${base}/loans`, label: t("loans"), icon: "loans" });
  // End-of-service and final settlement (Phase 12).
  if ((["settlement.view", "eos.ruleset.manage"] as const).some((c) => usable(ctx, c)))
    items.push({ href: `${base}/settlements`, label: t("settlements"), icon: "settlements" });
  // Reports and analytics (Phase 16): every report the member may run, and the dashboard.
  if (reportCatalogue(ctx).length > 0 || usable(ctx, "report.analytics.view"))
    items.push({ href: `${base}/reports`, label: t("reports"), icon: "reports" });
  // Organization (Phase 7, read-only views D48): the pages for view or manage; the chart for everyone with it.
  const orgAdmin = (
    ["company.view", "branch.view", "kiosk.manage", "org.structure.view", "org.calendar.view"] as const
  ).some((c) => allows(ctx, c));
  if (orgAdmin) items.push({ href: `${base}/organization`, label: t("organization"), icon: "organization" });
  if (allows(ctx, "org.chart.view")) {
    items.push({ href: `${base}/organization/chart`, label: t("orgChart"), icon: "orgChart" });
  }
  if (["user.view", "user.manage", "user.invite", "role.assign"].some((c) => allows(ctx, c as "user.view"))) {
    items.push({ href: `${base}/members`, label: t("members"), icon: "members" });
  }
  if (["role.manage", "role.assign", "user.invite", "user.view"].some((c) => allows(ctx, c as "role.manage"))) {
    items.push({ href: `${base}/roles`, label: t("roles"), icon: "roles" });
  }
  if (allows(ctx, "workflow.definition.manage"))
    items.push({ href: `${base}/workflows`, label: t("workflows"), icon: "workflows" });
  if (allows(ctx, "audit.view")) items.push({ href: `${base}/audit`, label: t("audit"), icon: "audit" });
  if (allows(ctx, "audit.login.view")) items.push({ href: `${base}/access`, label: t("access"), icon: "access" });
  if (allows(ctx, "tenant.billing.manage"))
    items.push({ href: `${base}/billing`, label: t("billing"), icon: "billing" });
  if (allows(ctx, "tenant.data.export")) items.push({ href: `${base}/export`, label: t("export"), icon: "export" });
  if (ctx.isOwner && !ctx.isSupportGrant) {
    items.push({ href: `${base}/support-access`, label: t("supportAccess"), icon: "support", count: supportRequests });
  }
  return items;
}

/**
 * The tenant app shell (DESIGN_SYSTEM §8). The context is resolved once per request: not a
 * member → 404, deactivated or suspended → 403 (ARCHITECTURE §5.2).
 */
export default async function TenantLayout({ children, params }: LayoutProps<"/[tenantSlug]">) {
  const { tenantSlug } = await params;
  const ctx = await getTenantContext(tenantSlug);
  const session = (await getSession())!;
  const [unread, openTasks, supportRequests, maintenance, staff, t, tShell, f, locale] = await Promise.all([
    unreadCount(appDb(), ctx),
    ctx.restricted ? Promise.resolve(0) : countMyOpenTasks(appDb(), ctx),
    countPendingSupportRequests(appDb(), ctx),
    getMaintenanceBanner(),
    isPlatformStaff(),
    getTranslations("nav"),
    getTranslations("shell"),
    getFormatter(),
    getLocale(),
  ]);
  const items = navFor(ctx, t, openTasks, supportRequests);
  const billingHref = `/${ctx.tenantSlug}/billing`;
  const pastDue = ctx.entitlements?.status === "past_due" && allows(ctx, "tenant.billing.manage");
  const daysLeft =
    ctx.tenantStatus === "trialing" && ctx.trialEndsAt
      ? Math.max(0, Math.ceil((ctx.trialEndsAt.getTime() - ctx.now().getTime()) / DAY_MS))
      : null;

  return (
    <div className="flex min-h-dvh">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:start-2 focus:top-2 focus:z-50 focus:rounded-md focus:bg-card focus:px-3 focus:py-2"
      >
        {tShell("skipToContent")}
      </a>
      <aside className="hidden w-60 shrink-0 flex-col gap-6 bg-sidebar px-3 py-5 lg:flex">
        <div className="px-3">
          <p className="text-caption text-teal-300">{tShell("product")}</p>
          <p className="truncate font-semibold text-white" title={ctx.tenantName}>
            {ctx.tenantName}
          </p>
        </div>
        <SidebarNav items={items} label={tShell("navLabel")} />
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 items-center gap-2 border-b bg-card px-4 lg:px-7">
          <MobileNav
            items={items}
            title={ctx.tenantName}
            labels={{ open: tShell("openNav"), close: tShell("closeNav"), nav: tShell("navLabel") }}
          />
          <p className="truncate font-semibold lg:hidden">{ctx.tenantName}</p>
          <div className="ms-auto flex items-center gap-1">
            <LocaleSwitch />
            <NotificationBell
              slug={ctx.tenantSlug}
              unread={unread}
              realtimeUrl={serverEnv().NEXT_PUBLIC_REALTIME_URL}
              labels={{ title: tShell("notifications"), unread: tShell("unreadNotifications", { count: unread }) }}
            />
            <UserMenu
              name={session.user.name}
              email={session.user.email}
              labels={{
                menu: tShell("userMenu"),
                account: tShell("account"),
                switchWorkspace: tShell("switchWorkspace"),
                signOut: tShell("signOut"),
                platform: staff ? tShell("platformConsole") : undefined,
              }}
            />
          </div>
        </header>
        {maintenance ? (
          <Alert variant="info" className="rounded-none border-x-0 border-t-0">
            <MegaphoneIcon aria-hidden />
            <AlertDescription>{locale === "ar" ? maintenance.messageAr : maintenance.messageEn}</AlertDescription>
          </Alert>
        ) : null}
        {ctx.supportGrant ? (
          <Alert variant="warning" className="rounded-none border-x-0 border-t-0">
            <LifeBuoyIcon aria-hidden />
            <AlertDescription>
              {tShell("supportSession", { until: f.dateTime(ctx.supportGrant.endsAt) })}
            </AlertDescription>
          </Alert>
        ) : null}
        {ctx.restricted ? (
          <Alert variant="warning" role="alert" className="rounded-none border-x-0 border-t-0">
            <TriangleAlertIcon aria-hidden />
            <AlertDescription>
              {ctx.tenantStatus === "cancelled" ? tShell("cancelledOwner") : tShell("suspendedOwner")}
            </AlertDescription>
          </Alert>
        ) : pastDue ? (
          <Alert variant="warning" role="alert" className="rounded-none border-x-0 border-t-0">
            <TriangleAlertIcon aria-hidden />
            <AlertDescription>
              {tShell.rich("pastDue", {
                link: (chunks) => (
                  <Link href={billingHref} className="underline">
                    {chunks}
                  </Link>
                ),
              })}
            </AlertDescription>
          </Alert>
        ) : daysLeft !== null ? (
          <Alert variant="info" className="rounded-none border-x-0 border-t-0">
            <InfoIcon aria-hidden />
            <AlertDescription>{tShell("trial", { days: daysLeft })}</AlertDescription>
          </Alert>
        ) : null}
        <main id="main" className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col gap-6 px-4 py-6 lg:px-7">
          {children}
        </main>
      </div>
    </div>
  );
}
