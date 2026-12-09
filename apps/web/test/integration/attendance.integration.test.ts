// Phase 9: attendance and shifts (MODULES G and H) against the real database: the server-side
// punch checks (method, duplicate window, geofence, mock location, kiosk QR with replay), the
// calculated day, manual entries, reviews, corrections and overtime through the workflow (D51),
// schedules with layers and overrides, the database guards, the day-close job and the kiosk.
import { closeDueDays, createQrToken, verifyQrToken } from "@dmhr/attendance";
import { addDays, instantAt } from "@dmhr/business-logic";
import { type Tx, withTenant } from "@dmhr/database";
import { type CompanyInput, type HireInput, SETTINGS_DEFAULTS, hireInput, punchInput } from "@dmhr/validation";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { TenantContext } from "@/server/context";
import "@/server/dal/subjects";
import { requestCorrectionUpload, submitCorrection } from "@/server/dal/attendance/corrections";
import { attendanceBoard, employeeDays, myDays, pendingReviews } from "@/server/dal/attendance/days";
import { kioskDisplayToken } from "@/server/dal/attendance/kiosk";
import { listOvertime, requestOvertime, submitOvertime } from "@/server/dal/attendance/overtime";
import { addManualPunch, punch, reviewPunch, voidPunch } from "@/server/dal/attendance/punches";
import { assignSchedule, employeeSchedule, scheduleGrid, setOverride } from "@/server/dal/attendance/schedules";
import { addShiftVersion, createShift, saveRotation } from "@/server/dal/attendance/shifts";
import { hireEmployee } from "@/server/dal/employees/employees";
import { pairKiosk, saveBranch, saveGeofence, saveQrStation } from "@/server/dal/organization/branches";
import { saveCompany } from "@/server/dal/organization/companies";
import { addSettingsVersion } from "@/server/dal/organization/settings";
import { saveDepartment } from "@/server/dal/organization/structure";
import { decideTask, instanceAttachmentLink } from "@/server/dal/workflow";
import { openSecret } from "@/server/secrets";
import { storage } from "@/server/storage";
import {
  type TestTenant,
  addMember,
  closeClients,
  contextFor,
  createTenant,
  db,
  expectCode,
  ownerContext,
  platformClient,
} from "./fixtures";

afterAll(closeClients);

const TZ = "Asia/Riyadh";
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date());
/** An instant on a Riyadh date's clock; "+1" days via minutes past 24:00. */
const at = (date: string, clock: string) =>
  instantAt(date, Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5)), TZ);
const atTime = (ctx: TenantContext, instant: Date): TenantContext => ({ ...ctx, now: () => instant });

const HQ = { latitude: 24.7136, longitude: 46.6753 };
/** About 300 m north of HQ. */
const FAR = { latitude: 24.7136 + 300 / 111_320, longitude: 46.6753 };

let seq = 0;
function companyData(): CompanyInput {
  seq += 1;
  const n = String(Date.now() % 1_000_000).padStart(6, "0");
  return {
    nameAr: "شركة الحضور",
    nameEn: `Attendance Co ${seq}`,
    crNumber: `30${n}${String(seq).padStart(2, "0")}`,
    vatNumber: null,
    address: { street: null, building: null, district: null, city: "Riyadh", postalCode: null },
    timezone: TZ,
    workWeek: [0, 1, 2, 3, 4, 5, 6],
    fiscalYearStartMonth: 1,
    employeeNumberPrefix: `A${seq}`,
    employeeNumberPadding: 4,
    employeeNumberNext: 1,
  };
}

type Setup = {
  t: TestTenant;
  owner: TenantContext;
  hr: TenantContext;
  emp: TenantContext;
  companyId: string;
  branchId: string;
  departmentId: string;
  employeeId: string;
  shiftId: string;
  approvers: Map<string, TenantContext>;
};

let person = 0;
function hireData(s: { companyId: string; branchId: string; departmentId: string }): HireInput {
  person += 1;
  return hireInput.parse({
    firstNameAr: "خالد",
    familyNameAr: `الحضور${person}`,
    firstNameEn: "Khalid",
    familyNameEn: `Punch${person}`,
    gender: "male",
    nationality: "SA",
    address: {},
    companyId: s.companyId,
    branchId: s.branchId,
    departmentId: s.departmentId,
    hireDate: addDays(today(), -30),
  });
}

/**
 * A company working every day, one branch with a 100 m geofence at HQ, an employee with a
 * member account, an HR admin, and a day shift 08:00–17:00 (60 min unpaid break) assigned
 * from today. Punch tests happen tomorrow and later, on an injected clock.
 */
async function setup(): Promise<Setup> {
  const t = await createTenant();
  const owner = await ownerContext(t);
  const { companyId } = await saveCompany(db(), owner, companyData());
  const { branchId } = await saveBranch(db(), owner, {
    companyId,
    code: "HQ",
    nameAr: "المقر",
    nameEn: "HQ",
    timezone: null,
    address: { street: null, building: null, district: null, city: "Riyadh", postalCode: null },
    workCalendarId: null,
  });
  await saveGeofence(db(), owner, { branchId, name: "HQ", ...HQ, radiusM: 100, accuracyAllowanceM: 50 });
  const { departmentId } = await saveDepartment(db(), owner, {
    companyId,
    parentId: null,
    code: "OPS",
    nameAr: "العمليات",
    nameEn: "Ops",
  });
  const { employeeId } = await hireEmployee(db(), owner, hireData({ companyId, branchId, departmentId }));
  const member = await addMember(t, ["employee"], { name: "Employee" });
  await withTenant(db(), { tenantId: t.tenantId, userId: t.owner.id }, (tx) =>
    tx.tenantMembership.update({ where: { id: member.membershipId }, data: { employeeId } }),
  );
  const emp = await contextFor(member.userId, t.slug);
  const hrMember = await addMember(t, ["hr_admin"], { name: "HR Admin" });
  const hr = await contextFor(hrMember.userId, t.slug);
  const { id: shiftId } = await createShift(db(), hr, {
    companyId,
    code: "DAY",
    nameAr: "الصباحية",
    nameEn: "Day",
    type: "fixed",
    effectiveFrom: today(),
    segments: [{ start: "08:00", end: "17:00" }],
    breaks: [{ minutes: 60, paid: false, start: null }],
    graceLateMin: null,
    graceEarlyMin: null,
    graceMode: null,
    minOvertimeMin: null,
    earlyCheckinCounts: null,
  });
  await assignSchedule(db(), hr, assign({ companyId, employeeIds: [employeeId], shiftId }));
  return {
    t,
    owner,
    hr,
    emp,
    companyId,
    branchId,
    departmentId,
    employeeId,
    shiftId,
    approvers: new Map([
      [hrMember.membershipId, hr],
      [owner.membershipId, owner],
    ]),
  };
}

function assign(over: Partial<Parameters<typeof assignSchedule>[2]> & { companyId: string }) {
  return {
    target: "employees" as const,
    employeeIds: [],
    branchId: null,
    departmentId: null,
    layer: "base" as const,
    effectiveFrom: today(),
    lastDay: null,
    kind: "fixed_shift" as const,
    shiftId: null,
    weekly: null,
    rotationId: null,
    rotationAnchorDate: null,
    label: null,
    ...over,
  };
}

const gps = (type: "check_in" | "check_out" | "break_start" | "break_end", where = HQ, extra = {}) =>
  punchInput.parse({ type, ...where, accuracyM: 20, ...extra });

const asOwner = <T>(s: Setup, fn: (tx: Tx) => Promise<T>) =>
  withTenant(db(), { tenantId: s.t.tenantId, userId: s.t.owner.id }, fn);

async function dayOf(s: Setup, date: string) {
  return asOwner(s, (tx) =>
    tx.attendanceDay.findFirst({
      where: { tenantId: s.t.tenantId, employeeId: s.employeeId, workDate: new Date(`${date}T00:00:00Z`) },
    }),
  );
}

/** Approves every open task of a workflow instance, as whoever it is assigned to, on `now`. */
async function approveAll(s: Setup, instanceId: string, now: Date) {
  for (let i = 0; i < 10; i++) {
    const tasks = await asOwner(s, (tx) =>
      tx.workflowTask.findMany({ where: { tenantId: s.t.tenantId, instanceId, status: "open" } }),
    );
    if (tasks.length === 0) return;
    for (const task of tasks) {
      const ctx = s.approvers.get(task.assigneeMembershipId!);
      if (!ctx) throw new Error("a task went to an unexpected approver");
      await decideTask(db(), atTime(ctx, now), { taskId: task.id, decision: "approved" });
    }
  }
}

const META = (method: "gps" | "web" | "qr") => ({ method, ip: "203.0.113.9" });

describe("punches and the calculated day (MODULES G, CALCULATIONS §4)", () => {
  it("records a GPS day: late arrival, worked time, short time; repeats inside the window are ignored", async () => {
    const s = await setup();
    const d = addDays(today(), 1);
    const inAt = at(d, "08:25");
    const first = await punch(db(), atTime(s.emp, inAt), gps("check_in"), META("gps"));
    expect(first).toMatchObject({ status: "recorded", workDate: d, flagged: false });
    const again = await punch(db(), atTime(s.emp, new Date(inAt.getTime() + 60_000)), gps("check_in"), META("gps"));
    expect(again.status).toBe("duplicate");

    // Still at work: present but late, open.
    expect(await dayOf(s, d)).toMatchObject({ status: "partial", lateMinutes: 25, closed: false });
    await punch(db(), atTime(s.emp, at(d, "17:00")), gps("check_out"), META("gps"));
    // 08:25–17:00 is 515 minutes, less the 60-minute unpaid break; 25 short of 480.
    expect(await dayOf(s, d)).toMatchObject({
      status: "partial",
      scheduledMinutes: 480,
      workedMinutes: 455,
      lateMinutes: 25,
      shortMinutes: 25,
    });
    const events = await asOwner(s, (tx) => tx.attendanceEvent.findMany({ where: { employeeId: s.employeeId } }));
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({ method: "gps", ip: "203.0.113.9", review: null, outOfFence: false });
    expect(events[0]!.geofenceId).not.toBeNull();
  });

  it("refuses a check-in 300 m from a 100 m fence (accuracy 20 m) under the preset (MODULES G AC2)", async () => {
    const s = await setup();
    const d = addDays(today(), 1);
    const err = await punch(db(), atTime(s.emp, at(d, "08:00")), gps("check_in", FAR), META("gps")).catch((e) => e);
    expect(err).toMatchObject({ code: "BUSINESS_RULE", messageKey: "errors.attendance.outOfFence" });
    expect(err.params.distance).toBeGreaterThanOrEqual(295);
    expect(err.params.distance).toBeLessThanOrEqual(305);
    // With fences, a location is required.
    await expectCode(
      punch(db(), atTime(s.emp, at(d, "08:00")), punchInput.parse({ type: "check_in" }), META("gps")),
      "BUSINESS_RULE",
      "errors.attendance.locationRequired",
    );
    // Mock locations are refused under the preset.
    await expectCode(
      punch(db(), atTime(s.emp, at(d, "08:00")), gps("check_in", HQ, { mockLocation: "true" }), META("gps")),
      "BUSINESS_RULE",
      "errors.attendance.mockLocation",
    );
  });

  it("flags out-of-fence punches for HR when the company says so; they count once accepted", async () => {
    const s = await setup();
    await addSettingsVersion(db(), s.owner, {
      companyId: s.companyId,
      area: "attendance",
      effectiveFrom: today(),
      settings: { ...SETTINGS_DEFAULTS.attendance, outOfFence: "FLAG", allowedMethods: ["mobile_gps", "web"] },
    });
    const d = addDays(today(), 1);
    const r = await punch(db(), atTime(s.emp, at(d, "08:00")), gps("check_in", FAR), META("gps"));
    expect(r).toMatchObject({ status: "recorded", flagged: true });
    expect(await dayOf(s, d)).toBeNull();
    const pending = await pendingReviews(db(), s.hr);
    expect(pending.map((p) => p.eventId)).toEqual([r.status === "recorded" ? r.eventId : ""]);
    // An employee can't review.
    await expectCode(
      reviewPunch(db(), s.emp, { eventId: pending[0]!.eventId, decision: "accept", reason: null }),
      "FORBIDDEN",
    );
    await reviewPunch(db(), atTime(s.hr, at(d, "09:00")), {
      eventId: pending[0]!.eventId,
      decision: "accept",
      reason: null,
    });
    expect(await dayOf(s, d)).toMatchObject({ status: "present", firstIn: at(d, "08:00") });
    expect(await pendingReviews(db(), s.hr)).toHaveLength(0);

    // Web check-in, now switched on, uses the same fence; no fence match is flagged too.
    const web = await punch(db(), atTime(s.emp, at(d, "17:00")), gps("check_out", HQ), META("web"));
    expect(web).toMatchObject({ status: "recorded", flagged: false });
  });

  it("refuses web check-in while the company hasn't switched it on (D49), and break punches in scheduled-break mode", async () => {
    const s = await setup();
    const d = addDays(today(), 1);
    await expectCode(
      punch(db(), atTime(s.emp, at(d, "08:00")), gps("check_in"), META("web")),
      "BUSINESS_RULE",
      "errors.attendance.methodNotAllowed",
    );
    await expectCode(
      punch(db(), atTime(s.emp, at(d, "12:00")), gps("break_start"), META("gps")),
      "BUSINESS_RULE",
      "errors.attendance.breaksNotPunched",
    );
    // Someone with no employee record can't punch.
    await expectCode(
      punch(db(), s.owner, gps("check_in"), META("gps")),
      "BUSINESS_RULE",
      "errors.attendance.noEmployee",
    );
  });

  it("accepts a current kiosk QR once per window, refuses a 2-minute-old or replayed one (MODULES G AC3)", async () => {
    const s = await setup();
    const { qrStationId } = await saveQrStation(db(), s.owner, {
      branchId: s.branchId,
      name: "Lobby",
      rotationSeconds: 30,
    });
    const station = await asOwner(s, (tx) => tx.qrStation.findUniqueOrThrow({ where: { id: qrStationId } }));
    const secret = openSecret(station.secretEnc, `qr_station:${qrStationId}:secret`);
    const d = addDays(today(), 1);
    const now = at(d, "07:58");
    const shown = createQrToken({ id: qrStationId, secret, rotationSeconds: 30 }, now);
    const qr = (type: "check_in" | "check_out", token: string) => punchInput.parse({ type, qrToken: token });

    const ok = await punch(db(), atTime(s.emp, now), qr("check_in", shown.token), META("qr"));
    expect(ok).toMatchObject({ status: "recorded", flagged: false });
    // The same window again, for the same employee: a replay (even as another punch type).
    await expectCode(
      punch(db(), atTime(s.emp, new Date(now.getTime() + 5_000)), qr("check_out", shown.token), META("qr")),
      "BUSINESS_RULE",
      "errors.attendance.qrReplayed",
    );
    const old = createQrToken({ id: qrStationId, secret, rotationSeconds: 30 }, new Date(now.getTime() - 120_000));
    await expectCode(
      punch(db(), atTime(s.emp, now), qr("check_out", old.token), META("qr")),
      "BUSINESS_RULE",
      "errors.attendance.qrExpired",
    );
    const forged = `${shown.token.slice(0, -4)}AAAA`;
    await expectCode(
      punch(db(), atTime(s.emp, now), qr("check_out", forged), META("qr")),
      "BUSINESS_RULE",
      "errors.attendance.qrInvalid",
    );
    const event = await asOwner(s, (tx) =>
      tx.attendanceEvent.findFirstOrThrow({ where: { employeeId: s.employeeId } }),
    );
    expect(event).toMatchObject({ method: "qr", qrStationId, branchId: s.branchId });
  });

  it("puts a night shift's check-out after midnight on the day it started", async () => {
    const s = await setup();
    const { id: night } = await createShift(db(), s.hr, {
      companyId: s.companyId,
      code: "NIGHT",
      nameAr: "الليلية",
      nameEn: "Night",
      type: "night",
      effectiveFrom: today(),
      segments: [{ start: "22:00", end: "06:00" }],
      breaks: [],
      graceLateMin: null,
      graceEarlyMin: null,
      graceMode: null,
      minOvertimeMin: null,
      earlyCheckinCounts: null,
    });
    const d = addDays(today(), 1);
    await setOverride(db(), s.hr, { employeeId: s.employeeId, date: d, shiftId: night, reason: "Cover the night" });
    await punch(db(), atTime(s.emp, at(d, "21:55")), gps("check_in"), META("gps"));
    const out = await punch(db(), atTime(s.emp, at(addDays(d, 1), "06:05")), gps("check_out"), META("gps"));
    expect(out).toMatchObject({ status: "recorded", workDate: d });
    // 22:00–06:05: the five minutes stayed late count as worked (too few to be overtime).
    expect(await dayOf(s, d)).toMatchObject({ status: "present", workedMinutes: 485, scheduledMinutes: 480 });
  });
});

describe("HR entries, voids and the database guards", () => {
  it("adds and voids punches with reasons; employees can't; voided punches stay on record", async () => {
    const s = await setup();
    const d = today();
    const yesterday = addDays(d, -1);
    await expectCode(
      addManualPunch(db(), s.emp, {
        employeeId: s.employeeId,
        workDate: d,
        type: "check_in",
        time: "08:00",
        nextDay: false,
        note: "x",
      }),
      "FORBIDDEN",
    );
    const late = atTime(s.hr, at(d, "23:00"));
    const { id } = await addManualPunch(db(), late, {
      employeeId: s.employeeId,
      workDate: d,
      type: "check_in",
      time: "08:00",
      nextDay: false,
      note: "Phone battery died",
    });
    await addManualPunch(db(), late, {
      employeeId: s.employeeId,
      workDate: d,
      type: "check_out",
      time: "17:00",
      nextDay: false,
      note: "Same",
    });
    expect(await dayOf(s, d)).toMatchObject({ status: "present", workedMinutes: 480 });
    await voidPunch(db(), late, { eventId: id, reason: "Entered on the wrong day" });
    expect(await dayOf(s, d)).toMatchObject({ status: "incomplete" });
    await expectCode(
      voidPunch(db(), late, { eventId: id, reason: "again" }),
      "CONFLICT",
      "errors.attendance.alreadyVoided",
    );
    const days = await employeeDays(db(), late, s.employeeId, { from: yesterday, to: d });
    expect(days.days[0]!.events.map((e) => e.voided)).toEqual([true, false]);
    // Future punches can't be entered by hand.
    await expectCode(
      addManualPunch(db(), atTime(s.hr, at(d, "07:00")), {
        employeeId: s.employeeId,
        workDate: d,
        type: "check_in",
        time: "08:00",
        nextDay: false,
        note: "x",
      }),
      "VALIDATION",
    );
  });

  it("keeps punches append-only and payroll-locked days frozen", async () => {
    const s = await setup();
    const d = today();
    const late = atTime(s.hr, at(d, "23:00"));
    const { id } = await addManualPunch(db(), late, {
      employeeId: s.employeeId,
      workDate: d,
      type: "check_in",
      time: "08:00",
      nextDay: false,
      note: "x",
    });
    await expect(
      asOwner(s, (tx) => tx.attendanceEvent.update({ where: { id }, data: { occurredAt: new Date() } })),
    ).rejects.toThrow();
    await expect(asOwner(s, (tx) => tx.attendanceEvent.delete({ where: { id } }))).rejects.toThrow();

    const day = (await dayOf(s, d))!;
    await asOwner(s, (tx) => tx.attendanceDay.update({ where: { id: day.id }, data: { payrollLocked: true } }));
    await expect(
      asOwner(s, (tx) => tx.attendanceDay.update({ where: { id: day.id }, data: { workedMinutes: 1 } })),
    ).rejects.toThrow();
    await expectCode(
      addManualPunch(db(), late, {
        employeeId: s.employeeId,
        workDate: d,
        type: "check_out",
        time: "17:00",
        nextDay: false,
        note: "x",
      }),
      "BUSINESS_RULE",
      "errors.attendance.dayLocked",
    );
  });
});

let storageUp = false;
beforeAll(async () => {
  try {
    await storage().head("t/00000000-0000-0000-0000-000000000000/attachments/00000000-0000-0000-0000-000000000000");
    storageUp = true;
  } catch {
    storageUp = false;
  }
});

describe("corrections and overtime through the workflow (D51)", () => {
  it("replaces a day's punches when the correction is approved, and recalculates", async () => {
    const s = await setup();
    const d = addDays(today(), 1);
    await punch(db(), atTime(s.emp, at(d, "08:40")), gps("check_in"), META("gps"));
    const evening = at(d, "20:00");
    const r = await submitCorrection(db(), atTime(s.emp, evening), {
      workDate: d,
      events: [
        { type: "check_in", time: "08:00", nextDay: false },
        { type: "check_out", time: "17:00", nextDay: false },
      ],
      reason: "The phone had no signal at the gate.",
      attachmentFileId: null,
    });
    expect(r.status).toBe("pending");
    await expectCode(
      submitCorrection(db(), atTime(s.emp, evening), {
        workDate: d,
        events: [{ type: "check_out", time: "17:00", nextDay: false }],
        reason: "again",
        attachmentFileId: null,
      }),
      "CONFLICT",
      "errors.attendance.correctionPending",
    );
    const c = await asOwner(s, (tx) => tx.attendanceCorrection.findUniqueOrThrow({ where: { id: r.correctionId } }));
    await approveAll(s, c.workflowInstanceId!, evening);
    expect(await dayOf(s, d)).toMatchObject({ status: "present", lateMinutes: 0, workedMinutes: 480 });
    const mine = await myDays(db(), atTime(s.emp, evening), { from: d, to: d });
    expect(mine[0]!.events.map((e) => [e.method, e.voided])).toEqual([
      ["correction", false],
      ["gps", true],
      ["correction", false],
    ]);
  });

  it("lets only those involved open a correction's evidence, through a short audited link", async (ctx) => {
    if (!storageUp) ctx.skip();
    const s = await setup();
    const d = addDays(today(), 1);
    const evening = at(d, "20:00");
    const pdf = new Uint8Array(Buffer.concat([Buffer.from("%PDF-1.7\n"), Buffer.alloc(200, 32)]));
    const up = await requestCorrectionUpload(db(), atTime(s.emp, evening), {
      fileName: "gate-log.pdf",
      contentType: "application/pdf",
      size: pdf.length,
    });
    const put = await fetch(up.uploadUrl, {
      method: "PUT",
      body: pdf,
      headers: { "content-type": "application/pdf" },
    });
    expect(put.ok).toBe(true);
    const r = await submitCorrection(db(), atTime(s.emp, evening), {
      workDate: d,
      events: [{ type: "check_in", time: "08:00", nextDay: false }],
      reason: "Forgot to punch.",
      attachmentFileId: up.fileId,
    });
    const c = await asOwner(s, (tx) => tx.attendanceCorrection.findUniqueOrThrow({ where: { id: r.correctionId } }));
    const instanceId = c.workflowInstanceId!;

    // The approver with the open task and the requester open it; the link lasts at most five minutes.
    const task = await asOwner(s, (tx) =>
      tx.workflowTask.findFirstOrThrow({ where: { tenantId: s.t.tenantId, instanceId, status: "open" } }),
    );
    const approver = s.approvers.get(task.assigneeMembershipId!)!;
    const { url } = await instanceAttachmentLink(db(), approver, { instanceId, disposition: "inline" });
    const expires = Number(new URL(url).searchParams.get("X-Amz-Expires"));
    expect(expires).toBeGreaterThan(0);
    expect(expires).toBeLessThanOrEqual(300);
    expect((await fetch(url)).ok).toBe(true);
    await instanceAttachmentLink(db(), s.emp, { instanceId, disposition: "attachment" });
    const audits = await asOwner(s, (tx) =>
      tx.auditLog.findMany({
        where: { tenantId: s.t.tenantId, action: { startsWith: "workflow.attachment." }, entityId: instanceId },
        select: { action: true },
      }),
    );
    expect(audits.map((a) => a.action).sort()).toEqual(["workflow.attachment.download", "workflow.attachment.view"]);

    // Anyone else: it doesn't exist.
    const other = await contextFor((await addMember(s.t, ["employee"])).userId, s.t.slug);
    await expectCode(instanceAttachmentLink(db(), other, { instanceId, disposition: "inline" }), "NOT_FOUND");
  });

  it("creates overtime candidates, pays only approved minutes, and caps them at a pre-approved limit", async () => {
    const s = await setup();
    const d1 = addDays(today(), 1);
    await punch(db(), atTime(s.emp, at(d1, "08:00")), gps("check_in"), META("gps"));
    await punch(db(), atTime(s.emp, at(d1, "18:30")), gps("check_out"), META("gps"));
    const [rec] = await listOvertime(db(), atTime(s.hr, at(d1, "19:00")), { from: d1, to: d1 });
    expect(rec).toMatchObject({ kind: "workday", candidateMinutes: 90, approvedMinutes: 0, status: "pending" });
    const sent = await submitOvertime(db(), atTime(s.emp, at(d1, "19:00")), {
      overtimeId: rec!.id,
      reason: "Month-end",
    });
    expect(sent.status).toBe("pending");
    const r1 = await asOwner(s, (tx) => tx.overtimeRecord.findUniqueOrThrow({ where: { id: rec!.id } }));
    await approveAll(s, r1.workflowInstanceId!, at(d1, "20:00"));
    expect(await asOwner(s, (tx) => tx.overtimeRecord.findUniqueOrThrow({ where: { id: rec!.id } }))).toMatchObject({
      status: "approved",
      approvedMinutes: 90,
      limitMinutes: 90,
      compensation: "pay",
    });

    // Asked for ahead: 60 minutes approved; 90 worked; 60 paid.
    const d2 = addDays(today(), 2);
    const pre = await requestOvertime(db(), atTime(s.emp, at(d1, "21:00")), {
      workDate: d2,
      minutes: 60,
      reason: "Audit",
    });
    const r2 = await asOwner(s, (tx) => tx.overtimeRecord.findUniqueOrThrow({ where: { id: pre.overtimeId } }));
    await approveAll(s, r2.workflowInstanceId!, at(d1, "21:30"));
    await punch(db(), atTime(s.emp, at(d2, "08:00")), gps("check_in"), META("gps"));
    await punch(db(), atTime(s.emp, at(d2, "18:30")), gps("check_out"), META("gps"));
    expect(
      await asOwner(s, (tx) => tx.overtimeRecord.findUniqueOrThrow({ where: { id: pre.overtimeId } })),
    ).toMatchObject({
      status: "approved",
      candidateMinutes: 90,
      limitMinutes: 60,
      approvedMinutes: 60,
    });
  });
});

describe("schedules (MODULES H)", () => {
  it("gives a 4-on-4-off rotation from its anchor, with a seasonal layer and overrides on top (AC1)", async () => {
    const s = await setup();
    const { id: rotationId } = await saveRotation(db(), s.hr, {
      companyId: s.companyId,
      code: "4ON4OFF",
      nameAr: "أربعة بأربعة",
      nameEn: "4 on 4 off",
      days: [s.shiftId, s.shiftId, s.shiftId, s.shiftId, null, null, null, null],
      active: true,
    });
    const start = addDays(today(), 1);
    await assignSchedule(
      db(),
      s.hr,
      assign({
        companyId: s.companyId,
        employeeIds: [s.employeeId],
        effectiveFrom: start,
        kind: "rotation",
        rotationId,
        rotationAnchorDate: start,
      }),
    );
    const { id: ramadan } = await createShift(db(), s.hr, {
      companyId: s.companyId,
      code: "RAMADAN",
      nameAr: "رمضان",
      nameEn: "Ramadan",
      type: "fixed",
      effectiveFrom: today(),
      segments: [{ start: "09:00", end: "15:00" }],
      breaks: [],
      graceLateMin: null,
      graceEarlyMin: null,
      graceMode: null,
      minOvertimeMin: null,
      earlyCheckinCounts: null,
    });
    await assignSchedule(
      db(),
      s.hr,
      assign({
        companyId: s.companyId,
        target: "branch",
        branchId: s.branchId,
        layer: "seasonal",
        effectiveFrom: addDays(start, 2),
        lastDay: addDays(start, 2),
        shiftId: ramadan,
      }),
    );
    await setOverride(db(), s.hr, {
      employeeId: s.employeeId,
      date: addDays(start, 5),
      shiftId: s.shiftId,
      reason: "Stock count",
    });

    const grid = await scheduleGrid(db(), s.hr, { from: start, to: addDays(start, 8), page: 1 });
    const cells = grid.rows.find((r) => r.employeeId === s.employeeId)!.cells;
    expect(cells.map((c) => (c.kind === "shift" ? c.shiftId : c.kind))).toEqual([
      s.shiftId,
      s.shiftId,
      ramadan,
      s.shiftId,
      "rest",
      s.shiftId,
      "rest",
      "rest",
      s.shiftId,
    ]);
    expect(cells[2]!.seasonal).toBe(true);
    expect(cells[5]!.override).toBe(true);
    // The base assignment from today was trimmed to make room for the rotation.
    const view = await employeeSchedule(db(), s.hr, s.employeeId, { from: today(), to: today() });
    expect(view.assignments.filter((a) => a.layer === "base").map((a) => [a.effectiveFrom, a.lastDay])).toEqual([
      [start, null],
      [today(), today()],
    ]);
  });

  it("evaluates Ramadan days against the reduced shift, and overtime against it (AC2)", async () => {
    const s = await setup();
    const { id: ramadan } = await createShift(db(), s.hr, {
      companyId: s.companyId,
      code: "RAM6",
      nameAr: "رمضان",
      nameEn: "Ramadan 6h",
      type: "fixed",
      effectiveFrom: today(),
      segments: [{ start: "09:00", end: "15:00" }],
      breaks: [],
      graceLateMin: null,
      graceEarlyMin: null,
      graceMode: null,
      minOvertimeMin: null,
      earlyCheckinCounts: null,
    });
    const d = addDays(today(), 1);
    await assignSchedule(
      db(),
      s.hr,
      assign({
        companyId: s.companyId,
        employeeIds: [s.employeeId],
        layer: "seasonal",
        effectiveFrom: d,
        lastDay: addDays(d, 29),
        shiftId: ramadan,
      }),
    );
    await punch(db(), atTime(s.emp, at(d, "09:00")), gps("check_in"), META("gps"));
    await punch(db(), atTime(s.emp, at(d, "16:00")), gps("check_out"), META("gps"));
    expect(await dayOf(s, d)).toMatchObject({
      scheduledMinutes: 360,
      workedMinutes: 420,
      overtimeCandidateMinutes: 60,
    });
  });

  it("keeps past days on the shift version that applied then", async () => {
    const s = await setup();
    const d = today();
    const late = atTime(s.hr, at(d, "23:00"));
    await addManualPunch(db(), late, {
      employeeId: s.employeeId,
      workDate: d,
      type: "check_in",
      time: "08:00",
      nextDay: false,
      note: "x",
    });
    await addManualPunch(db(), late, {
      employeeId: s.employeeId,
      workDate: d,
      type: "check_out",
      time: "17:00",
      nextDay: false,
      note: "x",
    });
    await addShiftVersion(db(), late, {
      shiftId: s.shiftId,
      effectiveFrom: addDays(d, 1),
      segments: [{ start: "07:00", end: "15:00" }],
      breaks: [],
      graceLateMin: null,
      graceEarlyMin: null,
      graceMode: null,
      minOvertimeMin: null,
      earlyCheckinCounts: null,
    });
    expect(await dayOf(s, d)).toMatchObject({ scheduledMinutes: 480, workedMinutes: 480 });
    await expectCode(
      addShiftVersion(db(), late, {
        shiftId: s.shiftId,
        effectiveFrom: addDays(d, -1),
        segments: [{ start: "07:00", end: "15:00" }],
        breaks: [],
        graceLateMin: null,
        graceEarlyMin: null,
        graceMode: null,
        minOvertimeMin: null,
        earlyCheckinCounts: null,
      }),
      "VALIDATION",
    );
  });
});

describe("the board, the day-close job and the kiosk", () => {
  it("shows who is in, late and not in yet; the close job marks absences once the day is over", async () => {
    const s = await setup();
    const { employeeId: other } = await hireEmployee(db(), s.owner, hireData(s));
    await assignSchedule(db(), s.hr, assign({ companyId: s.companyId, employeeIds: [other], shiftId: s.shiftId }));
    const d = addDays(today(), 1);
    await punch(db(), atTime(s.emp, at(d, "08:30")), gps("check_in"), META("gps"));
    const board = await attendanceBoard(db(), atTime(s.hr, at(d, "10:00")), { date: d, page: 1 });
    expect(board.counts).toMatchObject({ late: 0, partial: 1, not_in: 1 });

    const summary = await closeDueDays(platformClient(), s.t.tenantId, at(addDays(d, 1), "12:00"));
    expect(summary.failed).toBe(0);
    const absent = await asOwner(s, (tx) =>
      tx.attendanceDay.findFirst({ where: { employeeId: other, workDate: new Date(`${d}T00:00:00Z`) } }),
    );
    expect(absent).toMatchObject({ status: "absent", closed: true, scheduledMinutes: 480 });
    // The open check-in is now incomplete.
    expect(await dayOf(s, d)).toMatchObject({ status: "incomplete", closed: true });
    // Running again changes nothing.
    const again = await closeDueDays(platformClient(), s.t.tenantId, at(addDays(d, 1), "13:00"));
    expect(again.closed).toBe(0);
  });

  it("serves a paired kiosk its current token, and nothing to an unknown credential", async () => {
    const s = await setup();
    const { qrStationId } = await saveQrStation(db(), s.owner, {
      branchId: s.branchId,
      name: "Gate",
      rotationSeconds: 30,
    });
    const { credential } = await pairKiosk(db(), s.owner, qrStationId);
    const shown = await kioskDisplayToken(credential);
    expect(shown).toMatchObject({ rotationSeconds: 30, stationName: "Gate", branchNameEn: "HQ" });
    const station = await asOwner(s, (tx) => tx.qrStation.findUniqueOrThrow({ where: { id: qrStationId } }));
    expect(station.lastSeenAt).not.toBeNull();
    const secret = openSecret(station.secretEnc, `qr_station:${qrStationId}:secret`);
    expect(verifyQrToken(shown!.token, { id: qrStationId, secret, rotationSeconds: 30 }, new Date())).toMatchObject({
      ok: true,
    });
    expect(await kioskDisplayToken(`${credential.slice(0, -2)}xx`)).toBeNull();
    expect(await kioskDisplayToken("not-a-credential")).toBeNull();
  });

  it("keeps one tenant's attendance out of another's reach", async () => {
    const s = await setup();
    const other = await setup();
    await expectCode(employeeDays(db(), other.hr, s.employeeId, { from: today(), to: today() }), "NOT_FOUND");
    await expectCode(employeeSchedule(db(), other.hr, s.employeeId, { from: today(), to: today() }), "NOT_FOUND");
    const board = await attendanceBoard(db(), other.hr, { date: today(), page: 1 });
    expect(board.rows.map((r) => r.employeeId)).not.toContain(s.employeeId);
    // An employee sees only their own days.
    await expectCode(employeeDays(db(), s.emp, other.employeeId, { from: today(), to: today() }), "NOT_FOUND");
  });
});
