import "server-only";
// Approval handlers of every request type (leave, attendance, loans…), as on the web.
import "../dal/subjects";
import { withUser } from "@dmhr/database";
import {
  correctionInput,
  correctionUploadInput,
  documentUploadInput,
  hrRequestSubmitInput,
  leaveRequestInput,
  leaveUploadInput,
  loanRequestInput,
  loanUploadInput,
  mobileDaysQuery,
  mobileDecisionInput,
  mobileLeaveCancelInput,
  mobileMonthQuery,
  mobilePageQuery,
  mobileReadInput,
  notificationPreferenceInput,
  punchInput,
  pushDeviceInput,
} from "@dmhr/validation";
import { type TenantContext, allows, enabledModulesOf } from "../context";
import { appDb } from "../db";
import { myCorrections, requestCorrectionUpload, submitCorrection } from "../dal/attendance/corrections";
import { myDays, myToday } from "../dal/attendance/days";
import { punch } from "../dal/attendance/punches";
import {
  confirmDocumentUpload,
  documentLink,
  listEmployeeDocuments,
  requestDocumentUpload,
} from "../dal/documents";
import { acknowledgeAnnouncement, myAnnouncements } from "../dal/engagement/announcements";
import { mySummary } from "../dal/engagement/dashboard";
import {
  listMyHrRequests,
  requestableHrRequestTypes,
  submitHrRequest,
  withdrawHrRequest,
} from "../dal/engagement/hr-requests";
import { teamDashboard } from "../dal/engagement/team";
import { leaveBalances } from "../dal/leave/balances";
import {
  requestLeaveCancellation,
  requestLeaveUpload,
  submitLeaveRequest,
  withdrawLeaveRequest,
} from "../dal/leave/requests";
import { employeeLeaveRequests, leaveCalendar, requestableTypes } from "../dal/leave/views";
import { listEmployeeLoans, loanRequestOptions, requestConsentUpload, requestLoan } from "../dal/loans/loans";
import { myPreferences, setMyPreference } from "../dal/notification-preferences";
import { listNotifications, markNotificationsRead, unreadCount } from "../dal/notifications";
import { listMyPayslips, payslipPdfUrl } from "../dal/payroll/payslips";
import { registerPushDevice, removePushDevice } from "../dal/push-devices";
import { countMyOpenTasks, decideTask, getInstance, listMyOpenTasks } from "../dal/workflow";
import { DomainError } from "../result";
import { parse } from "./http";

/**
 * The mobile API's routes (API_AND_SERVER_ACTIONS §5.2). Each calls the same DAL function as
 * the web page or Server Action, so permissions, row-level security, audit and validation are
 * the web's. Paths are relative to `/api/mobile/v1`; tenant routes are under `/t/{tenantSlug}`.
 */

export type Method = "GET" | "POST" | "PUT" | "DELETE";

export type UserCall = { userId: string; req: Request; params: Record<string, string>; body: unknown };
export type TenantCall = UserCall & { ctx: TenantContext; query: URLSearchParams; ip: string | null };

type UserRoute = { method: Method; path: string; tenant: false; handler: (c: UserCall) => Promise<unknown> };
type TenantRoute = { method: Method; path: string; tenant: true; handler: (c: TenantCall) => Promise<unknown> };
export type Route = UserRoute | TenantRoute;

const db = () => appDb();
const queryOf = (q: URLSearchParams) => Object.fromEntries(q.entries());

/** Employee-only screens need the member's own employee record. */
function ownEmployee(ctx: TenantContext): string {
  if (!ctx.employeeId) throw new DomainError("NOT_FOUND");
  return ctx.employeeId;
}

/** What the app shows to this member (D74: one app, screens by permission). */
async function context(ctx: TenantContext) {
  const can = (code: Parameters<typeof allows>[1]) => allows(ctx, code);
  const [openTasks, unread] = await Promise.all([countMyOpenTasks(db(), ctx), unreadCount(db(), ctx)]);
  const team = can("team.dashboard.view");
  return {
    tenant: { slug: ctx.tenantSlug, name: ctx.tenantName, status: ctx.tenantStatus },
    membershipId: ctx.membershipId,
    employeeId: ctx.employeeId,
    isOwner: ctx.isOwner,
    modules: [...enabledModulesOf(ctx.entitlements)],
    can: {
      punch: can("self.attendance.punch"),
      attendance: can("self.attendance.view"),
      correction: can("self.attendance.correction"),
      leave: can("self.leave.view"),
      leaveRequest: can("self.leave.request"),
      payslips: can("self.payslip.view"),
      documents: can("self.document.view"),
      uploadRequested: can("self.document.upload_requested"),
      hrRequests: can("self.hr_request.submit"),
      loans: can("self.loan.view"),
      loanRequest: can("self.loan.request"),
      team,
      teamLeave: can("team.leave.view") || can("leave.calendar.view"),
      // Approving comes from tasks, not a permission (PERMISSIONS §6): the tab shows for team
      // leads and anyone with something to approve.
      approvals: team || openTasks > 0,
    },
    openTasks,
    unread,
  };
}

const decide =
  (decision: "approved" | "rejected" | "changes_requested") =>
  async ({ ctx, params, body }: TenantCall) => {
    const { comment } = parse(mobileDecisionInput, body);
    if (decision !== "approved" && !comment) {
      throw new DomainError("VALIDATION", undefined, undefined, { comment: ["errors.validation.required"] });
    }
    return decideTask(db(), ctx, { taskId: params.taskId!, decision, comment: comment ?? null });
  };

export const ROUTES: Route[] = [
  // ---- Account (no workspace) --------------------------------------------------------
  {
    method: "GET",
    path: "/me",
    tenant: false,
    handler: ({ userId }) =>
      withUser(db(), userId, async (tx) => {
        const user = await tx.user.findUniqueOrThrow({
          where: { id: userId },
          select: { id: true, name: true, email: true, locale: true, digitPreference: true, showHijri: true },
        });
        const memberships = await tx.tenantMembership.findMany({
          where: { userId, status: "active", isSupportGrant: false, tenant: { status: { not: "purged" } } },
          orderBy: { createdAt: "asc" },
          select: { tenant: { select: { slug: true, name: true, status: true, defaultLocale: true } } },
        });
        return { user, tenants: memberships.map((m) => m.tenant) };
      }),
  },
  {
    method: "POST",
    path: "/push-devices",
    tenant: false,
    handler: ({ userId, body }) => registerPushDevice(db(), userId, parse(pushDeviceInput, body)),
  },
  {
    method: "DELETE",
    path: "/push-devices/:token",
    tenant: false,
    handler: async ({ userId, params }) => {
      await removePushDevice(db(), userId, params.token!);
      return null;
    },
  },

  // ---- Workspace -----------------------------------------------------------------------
  { method: "GET", path: "/context", tenant: true, handler: ({ ctx }) => context(ctx) },
  { method: "GET", path: "/dashboard", tenant: true, handler: ({ ctx }) => mySummary(db(), ctx) },

  // Attendance (MODULES G): GPS or a scanned kiosk QR; the server checks the geofence and time.
  {
    method: "POST",
    path: "/attendance/punch",
    tenant: true,
    handler: ({ ctx, body, ip }) => {
      const input = parse(punchInput, body);
      return punch(db(), ctx, input, { method: input.qrToken ? "qr" : "gps", ip });
    },
  },
  { method: "GET", path: "/attendance/today", tenant: true, handler: ({ ctx }) => myToday(db(), ctx) },
  {
    method: "GET",
    path: "/attendance/days",
    tenant: true,
    handler: ({ ctx, query }) => myDays(db(), ctx, parse(mobileDaysQuery, queryOf(query))),
  },
  { method: "GET", path: "/attendance/corrections", tenant: true, handler: ({ ctx }) => myCorrections(db(), ctx) },
  {
    method: "POST",
    path: "/attendance/corrections",
    tenant: true,
    handler: ({ ctx, body }) => submitCorrection(db(), ctx, parse(correctionInput, body)),
  },
  // Attachments: the app uploads to the returned link, then sends the file ID with the request.
  {
    method: "POST",
    path: "/attendance/corrections/uploads",
    tenant: true,
    handler: ({ ctx, body }) => requestCorrectionUpload(db(), ctx, parse(correctionUploadInput, body)),
  },

  // Leave (MODULES I)
  { method: "GET", path: "/leave/balances", tenant: true, handler: ({ ctx }) => leaveBalances(db(), ctx, null) },
  { method: "GET", path: "/leave/types", tenant: true, handler: ({ ctx }) => requestableTypes(db(), ctx, null) },
  {
    method: "GET",
    path: "/leave/requests",
    tenant: true,
    handler: ({ ctx }) => employeeLeaveRequests(db(), ctx, null),
  },
  {
    method: "POST",
    path: "/leave/requests",
    tenant: true,
    handler: ({ ctx, body }) => submitLeaveRequest(db(), ctx, parse(leaveRequestInput, body)),
  },
  {
    method: "POST",
    path: "/leave/uploads",
    tenant: true,
    // Only for oneself: the app never requests on behalf of someone.
    handler: ({ ctx, body }) => {
      const { employeeId: _ignored, ...input } = parse(leaveUploadInput, body);
      return requestLeaveUpload(db(), ctx, input);
    },
  },
  {
    method: "POST",
    path: "/leave/requests/:id/cancel",
    tenant: true,
    // Pending: withdrawn at once. Approved: a cancellation request with a reason (D53).
    handler: async ({ ctx, params, body }) => {
      const { reason } = parse(mobileLeaveCancelInput, body);
      if (!reason) {
        await withdrawLeaveRequest(db(), ctx, params.id!);
        return { status: "withdrawn" };
      }
      return requestLeaveCancellation(db(), ctx, { requestId: params.id!, reason });
    },
  },
  {
    method: "GET",
    path: "/leave/calendar",
    tenant: true,
    handler: ({ ctx, query }) => leaveCalendar(db(), ctx, parse(mobileMonthQuery, queryOf(query))),
  },

  // Payslips (MODULES J): the PDF opens through a short-lived link.
  { method: "GET", path: "/payslips", tenant: true, handler: ({ ctx }) => listMyPayslips(db(), ctx) },
  {
    method: "GET",
    path: "/payslips/:id/download-url",
    tenant: true,
    handler: async ({ ctx, params }) => ({ url: await payslipPdfUrl(db(), ctx, params.id!) }),
  },

  // Documents (MODULES F): view mine, upload one HR asked for.
  {
    method: "GET",
    path: "/documents",
    tenant: true,
    handler: ({ ctx }) => listEmployeeDocuments(db(), ctx, ownEmployee(ctx)),
  },
  {
    method: "GET",
    path: "/documents/versions/:versionId/download-url",
    tenant: true,
    handler: ({ ctx, params }) => documentLink(db(), ctx, { versionId: params.versionId!, disposition: "inline" }),
  },
  {
    method: "POST",
    path: "/uploads",
    tenant: true,
    handler: ({ ctx, body }) => requestDocumentUpload(db(), ctx, parse(documentUploadInput, body)),
  },
  {
    method: "POST",
    path: "/uploads/:fileId/confirm",
    tenant: true,
    handler: ({ ctx, params, body }) =>
      confirmDocumentUpload(db(), ctx, parse(documentUploadInput, body), params.fileId!),
  },

  // HR requests (MODULES M, D66)
  {
    method: "GET",
    path: "/hr-requests/types",
    tenant: true,
    handler: ({ ctx }) => requestableHrRequestTypes(db(), ctx),
  },
  { method: "GET", path: "/hr-requests", tenant: true, handler: ({ ctx }) => listMyHrRequests(db(), ctx) },
  {
    method: "POST",
    path: "/hr-requests",
    tenant: true,
    handler: ({ ctx, body }) => submitHrRequest(db(), ctx, parse(hrRequestSubmitInput, body)),
  },
  {
    method: "POST",
    path: "/hr-requests/:id/withdraw",
    tenant: true,
    handler: async ({ ctx, params }) => {
      await withdrawHrRequest(db(), ctx, params.id!);
      return null;
    },
  },

  // Loans (MODULES K)
  {
    method: "GET",
    path: "/loans",
    tenant: true,
    handler: ({ ctx }) => listEmployeeLoans(db(), ctx, ownEmployee(ctx)),
  },
  { method: "GET", path: "/loans/options", tenant: true, handler: ({ ctx }) => loanRequestOptions(db(), ctx, null) },
  {
    method: "POST",
    path: "/loans",
    tenant: true,
    handler: ({ ctx, body }) => requestLoan(db(), ctx, parse(loanRequestInput, body)),
  },
  {
    method: "POST",
    path: "/loans/uploads",
    tenant: true,
    handler: ({ ctx, body }) => requestConsentUpload(db(), ctx, parse(loanUploadInput, body)),
  },

  // Approvals (MODULES O): the member's own tasks only.
  { method: "GET", path: "/approvals", tenant: true, handler: ({ ctx }) => listMyOpenTasks(db(), ctx) },
  {
    method: "GET",
    path: "/approvals/instances/:instanceId",
    tenant: true,
    handler: ({ ctx, params }) => getInstance(db(), ctx, params.instanceId!),
  },
  { method: "POST", path: "/approvals/:taskId/approve", tenant: true, handler: decide("approved") },
  { method: "POST", path: "/approvals/:taskId/reject", tenant: true, handler: decide("rejected") },
  { method: "POST", path: "/approvals/:taskId/request-changes", tenant: true, handler: decide("changes_requested") },

  // Team (MODULES N): the reporting line only.
  { method: "GET", path: "/team/today", tenant: true, handler: ({ ctx }) => teamDashboard(db(), ctx) },

  // Notifications (MODULES P)
  {
    method: "GET",
    path: "/notifications",
    tenant: true,
    handler: ({ ctx, query }) => listNotifications(db(), ctx, parse(mobilePageQuery, queryOf(query))),
  },
  {
    method: "POST",
    path: "/notifications/read",
    tenant: true,
    handler: ({ ctx, body }) => markNotificationsRead(db(), ctx, parse(mobileReadInput, body)),
  },
  {
    method: "GET",
    path: "/notification-preferences",
    tenant: true,
    handler: ({ ctx }) => myPreferences(db(), ctx),
  },
  {
    method: "PUT",
    path: "/notification-preferences",
    tenant: true,
    handler: async ({ ctx, body }) => {
      await setMyPreference(db(), ctx, parse(notificationPreferenceInput, body));
      return null;
    },
  },

  // Announcements (MODULES M)
  { method: "GET", path: "/announcements", tenant: true, handler: ({ ctx }) => myAnnouncements(db(), ctx) },
  {
    method: "POST",
    path: "/announcements/:id/ack",
    tenant: true,
    handler: async ({ ctx, params }) => {
      await acknowledgeAnnouncement(db(), ctx, params.id!);
      return null;
    },
  },
];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Finds the route for a method and path (segments after `/api/mobile/v1`). */
export function match(
  method: string,
  segments: readonly string[],
): { route: Route; params: Record<string, string>; slug: string | null } | null {
  let slug: string | null = null;
  let rest = segments;
  if (segments[0] === "t") {
    if (!segments[1]) return null;
    slug = segments[1];
    rest = segments.slice(2);
  }
  for (const route of ROUTES) {
    if (route.method !== method || route.tenant !== (slug !== null)) continue;
    const parts = route.path.split("/").slice(1);
    if (parts.length !== rest.length) continue;
    const params: Record<string, string> = {};
    let ok = true;
    for (const [i, part] of parts.entries()) {
      const value = rest[i]!;
      if (part.startsWith(":")) {
        // IDs are UUIDs; anything else can't exist (and never reaches the database).
        if (value.length === 0 || value.length > 200 || (part !== ":token" && !UUID.test(value))) {
          ok = false;
          break;
        }
        params[part.slice(1)] = value;
      } else if (part !== value) {
        ok = false;
        break;
      }
    }
    if (ok) return { route, params, slug };
  }
  return null;
}
