"use server";

import "server-only";
import {
  attendanceBranchIdInput,
  attendanceBranchInput,
  overrideIdInput,
  rotationInput,
  scheduleAssignInput,
  scheduleEndInput,
  scheduleIdInput,
  scheduleOverrideInput,
  shiftCreateInput,
  shiftUpdateInput,
  shiftVersionIdInput,
  shiftVersionInput,
} from "@dmhr/validation";
import { redirect } from "next/navigation";
import {
  addAttendanceBranch,
  assignSchedule,
  deleteOverride,
  endAssignment,
  removeAttendanceBranch,
  setOverride,
  withdrawAssignment,
} from "@/server/dal/attendance/schedules";
import {
  addShiftVersion,
  createShift,
  deleteShiftVersion,
  saveRotation,
  updateShift,
} from "@/server/dal/attendance/shifts";
import { appDb } from "@/server/db";
import { formObject, withoutEmpty } from "@/server/form-data";
import { tenantAction } from "@/server/tenant-action";

// Shifts and schedules (API_AND_SERVER_ACTIONS §4 "Shifts", Phase 9). Schedule changes refresh
// every tenant page: the board, the grid and the employee's record all read them.

const SHIFTS = "/shifts";

export async function createShiftAction(slug: string, _prev: unknown, fd: FormData) {
  const result = await tenantAction(
    slug,
    shiftCreateInput,
    formObject(fd),
    (ctx, d) => createShift(appDb(), ctx, d),
    SHIFTS,
  );
  if (result.ok) redirect(`/${slug}${SHIFTS}/definitions/${result.data.id}`);
  return result;
}

export async function updateShiftAction(slug: string, _prev: unknown, fd: FormData) {
  const input = withoutEmpty(formObject(fd), ["expectedVersion"]);
  return tenantAction(slug, shiftUpdateInput, input, (ctx, d) => updateShift(appDb(), ctx, d), SHIFTS);
}

export async function addShiftVersionAction(slug: string, _prev: unknown, fd: FormData) {
  return tenantAction(slug, shiftVersionInput, formObject(fd), (ctx, d) => addShiftVersion(appDb(), ctx, d), "");
}

export async function deleteShiftVersionAction(slug: string, versionId: string) {
  return tenantAction(
    slug,
    shiftVersionIdInput,
    { versionId },
    (ctx, d) => deleteShiftVersion(appDb(), ctx, d.versionId),
    "",
  );
}

export async function saveRotationAction(slug: string, _prev: unknown, fd: FormData) {
  const input = withoutEmpty(formObject(fd, ["days"]), ["rotationId", "expectedVersion"]);
  return tenantAction(slug, rotationInput, input, (ctx, d) => saveRotation(appDb(), ctx, d), SHIFTS);
}

export async function assignScheduleAction(slug: string, _prev: unknown, fd: FormData) {
  return tenantAction(
    slug,
    scheduleAssignInput,
    formObject(fd, ["employeeIds", "weekly"]),
    (ctx, d) => assignSchedule(appDb(), ctx, d),
    "",
  );
}

export async function endAssignmentAction(slug: string, _prev: unknown, fd: FormData) {
  return tenantAction(slug, scheduleEndInput, formObject(fd), (ctx, d) => endAssignment(appDb(), ctx, d), "");
}

export async function withdrawAssignmentAction(slug: string, assignmentId: string) {
  return tenantAction(
    slug,
    scheduleIdInput,
    { assignmentId },
    (ctx, d) => withdrawAssignment(appDb(), ctx, d.assignmentId),
    "",
  );
}

export async function setOverrideAction(slug: string, _prev: unknown, fd: FormData) {
  return tenantAction(slug, scheduleOverrideInput, formObject(fd), (ctx, d) => setOverride(appDb(), ctx, d), "");
}

export async function deleteOverrideAction(slug: string, overrideId: string) {
  return tenantAction(
    slug,
    overrideIdInput,
    { overrideId },
    (ctx, d) => deleteOverride(appDb(), ctx, d.overrideId),
    "",
  );
}

export async function addAttendanceBranchAction(slug: string, _prev: unknown, fd: FormData) {
  return tenantAction(
    slug,
    attendanceBranchInput,
    formObject(fd),
    (ctx, d) => addAttendanceBranch(appDb(), ctx, d),
    "/employees",
  );
}

export async function removeAttendanceBranchAction(slug: string, attendanceBranchId: string) {
  return tenantAction(
    slug,
    attendanceBranchIdInput,
    { attendanceBranchId },
    (ctx, d) => removeAttendanceBranch(appDb(), ctx, d.attendanceBranchId),
    "/employees",
  );
}
