import { addDays, dueReminders, localDate } from "@dmhr/business-logic";
import type { DbClient } from "@dmhr/database";
import { type PermissionCode, can } from "@dmhr/permissions";
import { SYSTEM_TZ } from "../queues";
import { type Audience, type Member, employeeTargets, loadAudience, runningTenants } from "./audience";
import { notifyMember } from "./notify";

/** Probation reminders: 14 days before the end, and on the last day (MODULES E "reminders"). */
export const PROBATION_REMINDER_OFFSETS = [14] as const;

const SENSITIVE_VIEW: Record<string, PermissionCode | null> = {
  normal: null,
  identity: "document.identity.view",
  confidential: "document.confidential.view",
};

const iso = (d: Date) => d.toISOString().slice(0, 10);
const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
const nameAr = (e: { firstNameAr: string; familyNameAr: string }) => `${e.firstNameAr} ${e.familyNameAr}`;
const nameEn = (e: { firstNameEn: string; familyNameEn: string }) => `${e.firstNameEn} ${e.familyNameEn}`;

export type ReminderSummary = { tenants: number; documents: number; probations: number; notifications: number };

/**
 * The daily reminders (MODULES F AC2, MODULES E): for each document with an expiry, every
 * offset whose day has come is recorded once in document_reminder_log, and only the most
 * urgent is sent (a document added late doesn't send a burst). The log's unique key makes it
 * exactly once per document, expiry date and offset, even if the job runs twice.
 * Recipients: HR who may see the document (the category's sensitive permission included),
 * the employee, and their manager; in the app and by email.
 */
export async function runReminders(db: DbClient, appUrl: string, now = new Date()): Promise<ReminderSummary> {
  const summary: ReminderSummary = { tenants: 0, documents: 0, probations: 0, notifications: 0 };
  for (const tenant of await runningTenants(db)) await remindTenant(db, tenant, appUrl, now, summary);
  return summary;
}

/** One tenant's reminders for the Riyadh day of `now`, added to the summary. */
export async function remindTenant(
  db: DbClient,
  tenant: { id: string; slug: string; defaultLocale: string },
  appUrl: string,
  now: Date,
  summary: ReminderSummary,
): Promise<void> {
  const today = localDate(now, SYSTEM_TZ);
  const audience = await loadAudience(db, tenant);
  summary.tenants += 1;
  if (audience.modules.has("documents")) await documentReminders(db, audience, appUrl, today, summary);
  if (audience.modules.has("employees")) await probationReminders(db, audience, appUrl, today, summary);
}

function recipientsFor(
  audience: Audience,
  target: {
    companyId?: string | null;
    branchId?: string | null;
    departmentPath?: readonly string[];
    employeeId?: string | null;
  },
  hrCodes: PermissionCode[],
  extra: { selfCode: PermissionCode | null; managerEmployeeId: string | null },
): Map<string, { member: Member; role: "hr" | "self" | "manager" }> {
  const out = new Map<string, { member: Member; role: "hr" | "self" | "manager" }>();
  for (const m of audience.members) {
    if (hrCodes.every((c) => can(m.access, c, target))) out.set(m.membershipId, { member: m, role: "hr" });
  }
  for (const m of audience.members) {
    if (out.has(m.membershipId) || !m.employeeId) continue;
    if (extra.selfCode && m.employeeId === target.employeeId && can(m.access, extra.selfCode, target))
      out.set(m.membershipId, { member: m, role: "self" });
    else if (extra.managerEmployeeId && m.employeeId === extra.managerEmployeeId)
      out.set(m.membershipId, { member: m, role: "manager" });
  }
  return out;
}

async function documentReminders(db: DbClient, audience: Audience, appUrl: string, today: string, s: ReminderSummary) {
  const t = audience.tenantId;
  // Anything inside the longest window (365 days) or already expired and not yet handled.
  const docs = await db.document.findMany({
    where: {
      tenantId: t,
      deletedAt: null,
      expiryDate: { not: null, lte: new Date(`${addDays(today, 365)}T00:00:00Z`) },
      category: { tracksExpiry: true },
      OR: [{ employeeId: null }, { employee: { deletedAt: null, status: { not: "exited" } } }],
    },
    select: {
      id: true,
      title: true,
      expiryDate: true,
      ownerType: true,
      employeeId: true,
      companyId: true,
      category: { select: { nameAr: true, nameEn: true, sensitivity: true, reminderOffsets: true } },
      employee: { select: { firstNameAr: true, familyNameAr: true, firstNameEn: true, familyNameEn: true } },
      company: { select: { nameAr: true, nameEn: true } },
      reminders: { select: { expiryDate: true, offsetDays: true } },
    },
  });
  const due = docs.flatMap((d) => {
    const expiry = iso(d.expiryDate!);
    const sent = new Set(d.reminders.filter((r) => iso(r.expiryDate) === expiry).map((r) => r.offsetDays));
    const r = dueReminders(expiry, today, d.category.reminderOffsets, sent);
    return r.record.length > 0 ? [{ d, expiry, ...r }] : [];
  });
  if (due.length === 0) return;
  const targets = await employeeTargets(
    db,
    t,
    due.flatMap((x) => (x.d.employeeId ? [x.d.employeeId] : [])),
    today,
  );

  for (const { d, expiry, send, record } of due) {
    const sens = SENSITIVE_VIEW[d.category.sensitivity] ?? null;
    const hrCodes: PermissionCode[] = ["document.view", ...(sens ? [sens] : [])];
    const pos = d.employeeId ? targets.get(d.employeeId) : undefined;
    const target = d.employeeId ? (pos ?? { employeeId: d.employeeId }) : { companyId: d.companyId };
    const recipients = recipientsFor(audience, target, hrCodes, {
      selfCode: "self.document.view",
      managerEmployeeId: pos?.managerEmployeeId ?? null,
    });
    await db.$transaction(async (tx) => {
      const logged = await tx.documentReminderLog.createMany({
        data: record.map((offsetDays) => ({ tenantId: t, documentId: d.id, expiryDate: d.expiryDate!, offsetDays })),
        skipDuplicates: true,
      });
      // Another run got here first: it sent the reminder.
      if (logged.count < record.length || send === null) return;
      const days = daysBetween(today, expiry);
      const expired = days < 0;
      const eventCode = expired ? "documents.expired" : days === 0 ? "documents.expiresToday" : "documents.expiring";
      const owner = d.employee
        ? { ownerAr: nameAr(d.employee), ownerEn: nameEn(d.employee) }
        : { ownerAr: d.company?.nameAr ?? "", ownerEn: d.company?.nameEn ?? "" };
      const params = {
        title: d.title,
        categoryAr: d.category.nameAr,
        categoryEn: d.category.nameEn,
        ...owner,
        expiryDate: expiry,
        days: Math.abs(days),
      };
      for (const { member, role } of recipients.values()) {
        const linkPath =
          role === "self"
            ? "/me/documents"
            : d.employeeId
              ? `/employees/${d.employeeId}/documents`
              : `/documents/company/${d.companyId}`;
        await notifyMember(tx, t, member, {
          eventCode,
          params,
          entityType: "document",
          entityId: d.id,
          linkPath,
          email: {
            template: expired || days === 0 ? "document_expired" : "document_expiring",
            link: `${appUrl}/${audience.slug}${linkPath}`,
          },
        });
        s.notifications += 1;
      }
      s.documents += 1;
    });
  }
}

async function probationReminders(db: DbClient, audience: Audience, appUrl: string, today: string, s: ReminderSummary) {
  const t = audience.tenantId;
  const periods = await db.employmentPeriod.findMany({
    where: {
      tenantId: t,
      exitDate: null,
      noticeGivenOn: null,
      probationEndDate: {
        gte: new Date(`${today}T00:00:00Z`),
        lte: new Date(`${addDays(today, Math.max(...PROBATION_REMINDER_OFFSETS))}T00:00:00Z`),
      },
      employee: { deletedAt: null, status: "probation" },
    },
    select: {
      id: true,
      employeeId: true,
      probationEndDate: true,
      employee: { select: { firstNameAr: true, familyNameAr: true, firstNameEn: true, familyNameEn: true } },
      reminders: { select: { probationEndDate: true, offsetDays: true } },
    },
  });
  const due = periods.flatMap((p) => {
    const end = iso(p.probationEndDate!);
    const sent = new Set(p.reminders.filter((r) => iso(r.probationEndDate) === end).map((r) => r.offsetDays));
    const r = dueReminders(end, today, PROBATION_REMINDER_OFFSETS, sent);
    return r.record.length > 0 ? [{ p, end, ...r }] : [];
  });
  if (due.length === 0) return;
  const targets = await employeeTargets(
    db,
    t,
    due.map((x) => x.p.employeeId),
    today,
  );
  for (const { p, end, send, record } of due) {
    const pos = targets.get(p.employeeId);
    if (!pos) continue;
    const recipients = recipientsFor(audience, pos, ["employee.lifecycle.manage"], {
      selfCode: null,
      managerEmployeeId: pos.managerEmployeeId,
    });
    await db.$transaction(async (tx) => {
      const logged = await tx.probationReminderLog.createMany({
        data: record.map((offsetDays) => ({
          tenantId: t,
          periodId: p.id,
          probationEndDate: p.probationEndDate!,
          offsetDays,
        })),
        skipDuplicates: true,
      });
      if (logged.count < record.length || send === null) return;
      const linkPath = `/employees/${p.employeeId}/employment`;
      const params = {
        employeeAr: nameAr(p.employee),
        employeeEn: nameEn(p.employee),
        probationEndDate: end,
        days: daysBetween(today, end),
      };
      for (const { member } of recipients.values()) {
        await notifyMember(tx, t, member, {
          eventCode: "employees.probationEnding",
          params,
          entityType: "employee",
          entityId: p.employeeId,
          linkPath,
          email: { template: "probation_ending", link: `${appUrl}/${audience.slug}${linkPath}` },
        });
        s.notifications += 1;
      }
      s.probations += 1;
    });
  }
}
