import "server-only";
import { addDays } from "@dmhr/business-logic";
import type { DbClient } from "@dmhr/database";
import { type TenantContext, allows, inTenant, usable } from "../../context";
import { day, iso, todayOf } from "../employees/access";

/**
 * The employee's own dashboard facts (MODULES M) that no other module already serves: today's
 * attendance, requests waiting for a decision and their own documents about to expire. Leave
 * balances, the latest payslip and announcements come from their modules.
 */
export type MySummary = {
  today: string;
  attendance: { status: string; firstIn: Date | null; lastOut: Date | null; lateMinutes: number } | null;
  pendingRequests: number;
  expiringDocuments: { id: string; title: string; categoryAr: string; categoryEn: string; expiryDate: string }[];
};

const ALERT_DAYS = 30;

export async function mySummary(db: DbClient, ctx: TenantContext): Promise<MySummary> {
  const today = todayOf(ctx);
  const employeeId = ctx.employeeId;
  return inTenant(db, ctx, async (tx) => {
    const [attendance, pendingRequests, documents] = await Promise.all([
      employeeId && usable(ctx, "self.attendance.view")
        ? tx.attendanceDay.findFirst({
            where: { tenantId: ctx.tenantId, employeeId, workDate: day(today) },
            select: { status: true, firstIn: true, lastOut: true, lateMinutes: true },
          })
        : null,
      tx.workflowInstance.count({
        where: { tenantId: ctx.tenantId, requesterMembershipId: ctx.membershipId, status: "pending" },
      }),
      employeeId && allows(ctx, "self.document.view") && ctx.access.enabledModules.has("documents")
        ? tx.document.findMany({
            where: {
              tenantId: ctx.tenantId,
              employeeId,
              deletedAt: null,
              expiryDate: { lte: day(addDays(today, ALERT_DAYS)) },
            },
            orderBy: { expiryDate: "asc" },
            take: 10,
            select: { id: true, title: true, expiryDate: true, category: { select: { nameAr: true, nameEn: true } } },
          })
        : [],
    ]);
    return {
      today,
      attendance,
      pendingRequests,
      expiringDocuments: documents.map((d) => ({
        id: d.id,
        title: d.title,
        categoryAr: d.category.nameAr,
        categoryEn: d.category.nameEn,
        expiryDate: iso(d.expiryDate!),
      })),
    };
  });
}
