import "server-only";
import { type DayPlan, parseQrToken, planDay, verifyQrToken, workDateForPunch } from "@dmhr/attendance";
import { type Fence, checkFences, instantAt, parseClock } from "@dmhr/business-logic";
import type { DbClient, Tx } from "@dmhr/database";
import type { ManualPunchInput, PunchInput } from "@dmhr/validation";
import { audit } from "../../audit";
import { type TenantContext, inTenant } from "../../context";
import { DomainError } from "../../result";
import { openSecret } from "../../secrets";
import { day, iso } from "../employees/access";
import { isUniqueViolation } from "../organization/scope";
import { assertNotLocked, managedEmployee, recalculate, selfEmployeeId } from "./access";

/**
 * Punches (MODULES G, CALCULATIONS §4.2). The server's clock is the punch time; the device's
 * is kept for reference. Every check happens here, whatever the device:
 * - the company allows the method (web check-in is off unless switched on, D49);
 * - break punches only when the company counts breaks by punches;
 * - a repeat of the same punch inside the duplicate window is ignored;
 * - GPS and web punches are checked against the geofences of the branches the employee may
 *   punch at; outside, or from a mock location, they are refused or flagged for HR, as the
 *   company's settings say. A flagged punch doesn't count until HR accepts it;
 * - a kiosk QR token must be signed by a station of an allowed branch, be current (this
 *   window or the one before), and not used before by the same employee.
 */

export type PunchMethod = "web" | "gps" | "qr";

const METHOD_SETTING = { web: "web", gps: "mobile_gps", qr: "qr_kiosk" } as const;

export type PunchOutcome =
  | { status: "recorded"; eventId: string; workDate: string; type: PunchInput["type"]; at: Date; flagged: boolean }
  | { status: "duplicate"; workDate: string; type: PunchInput["type"]; at: Date };

export type PunchMeta = { method: PunchMethod; ip: string | null };

/** The member punches for themself (self.attendance.punch). */
export async function punch(
  db: DbClient,
  ctx: TenantContext,
  input: PunchInput,
  meta: PunchMeta,
): Promise<PunchOutcome> {
  const employeeId = selfEmployeeId(ctx, "self.attendance.punch");
  return inTenant(db, ctx, async (tx) => {
    // One punch at a time per employee: the duplicate check and the insert can't interleave.
    await tx.$queryRaw`SELECT id FROM employee WHERE tenant_id = ${ctx.tenantId}::uuid AND id = ${employeeId}::uuid FOR UPDATE`;
    const employee = await tx.employee.findFirst({
      where: { tenantId: ctx.tenantId, id: employeeId, deletedAt: null },
    });
    if (!employee) throw new DomainError("BUSINESS_RULE", "errors.attendance.noEmployee");
    const now = ctx.now();
    const { workDate, plan } = await workDateForPunch(tx, {
      tenantId: ctx.tenantId,
      employeeId,
      type: input.type,
      at: now,
    });
    if (!plan.employed || !plan.branchId) throw new DomainError("BUSINESS_RULE", "errors.attendance.notEmployed");

    const settings = plan.settings;
    if (!settings.allowedMethods.includes(METHOD_SETTING[meta.method]))
      throw new DomainError("BUSINESS_RULE", "errors.attendance.methodNotAllowed");
    if ((input.type === "break_start" || input.type === "break_end") && settings.breakMode !== "PUNCHED")
      throw new DomainError("BUSINESS_RULE", "errors.attendance.breaksNotPunched");
    await assertNotLocked(tx, ctx.tenantId, employeeId, workDate, workDate);

    if (settings.duplicatePunchWindowMinutes > 0) {
      const since = new Date(now.getTime() - settings.duplicatePunchWindowMinutes * 60_000);
      const repeat = await tx.attendanceEvent.findFirst({
        where: { tenantId: ctx.tenantId, employeeId, type: input.type, voidedAt: null, occurredAt: { gte: since } },
        select: { id: true },
      });
      if (repeat) return { status: "duplicate", workDate, type: input.type, at: now };
    }

    const branchIds = await punchBranches(tx, ctx.tenantId, employeeId, plan);
    const place =
      meta.method === "qr"
        ? await checkQr(tx, ctx, employeeId, input, branchIds, now)
        : await checkLocation(tx, ctx, input, plan, branchIds);
    let flagged = place.outOfFence;

    const mock = meta.method === "gps" ? input.mockLocation : null;
    if (mock) {
      if (settings.mockLocation === "REJECT") throw new DomainError("BUSINESS_RULE", "errors.attendance.mockLocation");
      flagged = true;
    }

    const event = await tx.attendanceEvent.create({
      data: {
        tenantId: ctx.tenantId,
        employeeId,
        workDate: day(workDate),
        type: input.type,
        occurredAt: now,
        deviceTime: input.deviceTime ? new Date(input.deviceTime) : null,
        method: meta.method,
        latitude: input.latitude,
        longitude: input.longitude,
        accuracyM: input.accuracyM === null ? null : Math.round(input.accuracyM),
        mockLocation: mock,
        outOfFence: place.outOfFence,
        branchId: place.branchId,
        geofenceId: place.geofenceId,
        qrStationId: place.qrStationId,
        deviceId: input.deviceId,
        ip: meta.ip,
        review: flagged ? "pending" : null,
        recordedBy: ctx.userId,
      },
      select: { id: true },
    });
    if (!flagged) await recalculate(tx, ctx, employeeId, workDate, workDate);
    return { status: "recorded", eventId: event.id, workDate, type: input.type, at: now, flagged };
  });
}

/** The branch the employee works at on the date, and the extra branches they may punch at. */
async function punchBranches(tx: Tx, tenantId: string, employeeId: string, plan: DayPlan): Promise<string[]> {
  const extra = await tx.attendanceBranch.findMany({
    where: { tenantId, employeeId, branch: { active: true } },
    select: { branchId: true },
  });
  return [...new Set([plan.branchId!, ...extra.map((b) => b.branchId)])];
}

type Place = {
  branchId: string;
  geofenceId: string | null;
  qrStationId: string | null;
  outOfFence: boolean;
};

/**
 * GPS and web punches. Branches with no geofence accept any location (it is still recorded);
 * with geofences, a location is required, and outside every fence the setting decides.
 */
async function checkLocation(
  tx: Tx,
  ctx: TenantContext,
  input: PunchInput,
  plan: DayPlan,
  branchIds: string[],
): Promise<Place> {
  const rows = await tx.geofence.findMany({
    where: { tenantId: ctx.tenantId, branchId: { in: branchIds }, active: true },
    select: { id: true, branchId: true, latitude: true, longitude: true, radiusM: true, accuracyAllowanceM: true },
  });
  const home = { branchId: plan.branchId!, geofenceId: null, qrStationId: null, outOfFence: false };
  if (rows.length === 0) return home;
  if (input.latitude === null || input.longitude === null)
    throw new DomainError("BUSINESS_RULE", "errors.attendance.locationRequired");
  const fences: Fence[] = rows.map((g) => ({
    id: g.id,
    latitude: Number(g.latitude),
    longitude: Number(g.longitude),
    radiusM: g.radiusM,
    accuracyAllowanceM: g.accuracyAllowanceM,
  }));
  const result = checkFences({ latitude: input.latitude, longitude: input.longitude }, input.accuracyM, fences);
  if (result.inside) {
    const fence = rows.find((g) => g.id === result.fenceId)!;
    return { branchId: fence.branchId, geofenceId: fence.id, qrStationId: null, outOfFence: false };
  }
  if (plan.settings.outOfFence === "REJECT") {
    const nearest = rows.find((g) => g.id === result.nearestFenceId)!;
    throw new DomainError("BUSINESS_RULE", "errors.attendance.outOfFence", {
      distance: Math.round(result.distanceM ?? 0),
      radius: nearest.radiusM,
    });
  }
  const nearest = rows.find((g) => g.id === result.nearestFenceId)!;
  return { branchId: nearest.branchId, geofenceId: null, qrStationId: null, outOfFence: true };
}

/** A kiosk QR scan (CALCULATIONS §4.2): signed, current, at an allowed branch, used once. */
async function checkQr(
  tx: Tx,
  ctx: TenantContext,
  employeeId: string,
  input: PunchInput,
  branchIds: string[],
  now: Date,
): Promise<Place> {
  const parts = input.qrToken ? parseQrToken(input.qrToken) : null;
  if (!parts) throw new DomainError("BUSINESS_RULE", "errors.attendance.qrInvalid");
  const station = await tx.qrStation.findFirst({
    where: { tenantId: ctx.tenantId, id: parts.stationId, active: true, branch: { active: true } },
    select: { id: true, branchId: true, secretEnc: true, rotationSeconds: true },
  });
  if (!station) throw new DomainError("BUSINESS_RULE", "errors.attendance.qrInvalid");
  const secret = openSecret(station.secretEnc, `qr_station:${station.id}:secret`);
  const verdict = verifyQrToken(
    input.qrToken!,
    { id: station.id, secret, rotationSeconds: station.rotationSeconds },
    now,
  );
  if (!verdict.ok)
    throw new DomainError(
      "BUSINESS_RULE",
      verdict.reason === "expired" ? "errors.attendance.qrExpired" : "errors.attendance.qrInvalid",
    );
  if (!branchIds.includes(station.branchId))
    throw new DomainError("BUSINESS_RULE", "errors.attendance.branchNotAllowed");
  try {
    // A savepoint isn't needed: a replay aborts the whole punch anyway.
    await tx.qrTokenUse.create({
      data: { tenantId: ctx.tenantId, qrStationId: station.id, employeeId, windowStart: verdict.windowStart },
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw new DomainError("BUSINESS_RULE", "errors.attendance.qrReplayed");
    throw error;
  }
  return { branchId: station.branchId, geofenceId: null, qrStationId: station.id, outOfFence: false };
}

// --- HR: manual entries, voids and reviews (MODULES G "manual attendance") ----------------------

/** HR enters a punch by hand, with a reason (audited). */
export async function addManualPunch(
  db: DbClient,
  ctx: TenantContext,
  input: ManualPunchInput,
): Promise<{ id: string }> {
  return inTenant(db, ctx, async (tx) => {
    await managedEmployee(tx, ctx, input.employeeId, "attendance.manual.create");
    const plan = await planDay(tx, ctx.tenantId, input.employeeId, input.workDate);
    if (!plan.employed) throw new DomainError("BUSINESS_RULE", "errors.attendance.notEmployed");
    await assertNotLocked(tx, ctx.tenantId, input.employeeId, input.workDate, input.workDate);
    const at = instantAt(input.workDate, parseClock(input.time) + (input.nextDay ? 1_440 : 0), plan.timeZone);
    if (at.getTime() > ctx.now().getTime())
      throw new DomainError("VALIDATION", undefined, undefined, { time: ["errors.attendance.futurePunch"] });
    const event = await tx.attendanceEvent.create({
      data: {
        tenantId: ctx.tenantId,
        employeeId: input.employeeId,
        workDate: day(input.workDate),
        type: input.type,
        occurredAt: at,
        method: "manual",
        branchId: plan.branchId,
        note: input.note,
        recordedBy: ctx.userId,
      },
      select: { id: true },
    });
    await audit(tx, ctx, {
      action: "attendance.manual_add",
      entityType: "employee",
      entityId: input.employeeId,
      changes: {
        eventId: event.id,
        workDate: input.workDate,
        type: input.type,
        at: at.toISOString(),
        note: input.note,
      },
    });
    await recalculate(tx, ctx, input.employeeId, input.workDate, input.workDate);
    return event;
  });
}

async function eventForManage(tx: Tx, ctx: TenantContext, eventId: string) {
  const e = await tx.attendanceEvent.findFirst({ where: { tenantId: ctx.tenantId, id: eventId } });
  if (!e) throw new DomainError("NOT_FOUND");
  await managedEmployee(tx, ctx, e.employeeId, "attendance.manual.create");
  if (e.voidedAt) throw new DomainError("CONFLICT", "errors.attendance.alreadyVoided");
  const workDate = iso(e.workDate);
  await assertNotLocked(tx, ctx.tenantId, e.employeeId, workDate, workDate);
  return { event: e, workDate };
}

/** Voids a punch with a reason; it stays on record but no longer counts. */
export async function voidPunch(
  db: DbClient,
  ctx: TenantContext,
  input: { eventId: string; reason: string },
): Promise<void> {
  await inTenant(db, ctx, async (tx) => {
    const { event, workDate } = await eventForManage(tx, ctx, input.eventId);
    await tx.attendanceEvent.update({
      where: { id: event.id },
      data: { voidedAt: ctx.now(), voidedBy: ctx.userId, voidReason: input.reason },
    });
    await audit(tx, ctx, {
      action: "attendance.void",
      entityType: "employee",
      entityId: event.employeeId,
      changes: {
        eventId: event.id,
        workDate,
        type: event.type,
        at: event.occurredAt.toISOString(),
        reason: input.reason,
      },
    });
    await recalculate(tx, ctx, event.employeeId, workDate, workDate);
  });
}

/** A flagged punch: accepted (it counts from now on), or rejected (voided with the reason). */
export async function reviewPunch(
  db: DbClient,
  ctx: TenantContext,
  input: { eventId: string; decision: "accept" | "reject"; reason: string | null },
): Promise<void> {
  await inTenant(db, ctx, async (tx) => {
    const { event, workDate } = await eventForManage(tx, ctx, input.eventId);
    if (event.review !== "pending") throw new DomainError("CONFLICT", "errors.attendance.notPendingReview");
    if (input.decision === "accept") {
      await tx.attendanceEvent.update({
        where: { id: event.id },
        data: { review: "accepted", reviewedAt: ctx.now(), reviewedBy: ctx.userId },
      });
    } else {
      await tx.attendanceEvent.update({
        where: { id: event.id },
        data: { voidedAt: ctx.now(), voidedBy: ctx.userId, voidReason: input.reason },
      });
    }
    await audit(tx, ctx, {
      action: input.decision === "accept" ? "attendance.review_accept" : "attendance.review_reject",
      entityType: "employee",
      entityId: event.employeeId,
      changes: {
        eventId: event.id,
        workDate,
        outOfFence: event.outOfFence,
        mockLocation: event.mockLocation,
        reason: input.reason,
      },
    });
    await recalculate(tx, ctx, event.employeeId, workDate, workDate);
  });
}
