"use server";

import "server-only";
import "@/server/dal/subjects";
import {
  isoDate,
  manualPunchInput,
  overtimeRequestInput,
  overtimeSubmitInput,
  reviewPunchInput,
  uuid,
  voidPunchInput,
} from "@dmhr/validation";
import { z } from "zod";
import { recalculateRange } from "@/server/dal/attendance/days";
import { requestOvertime, submitOvertime } from "@/server/dal/attendance/overtime";
import { addManualPunch, reviewPunch, voidPunch } from "@/server/dal/attendance/punches";
import { appDb } from "@/server/db";
import { formObject } from "@/server/form-data";
import { tenantAction } from "@/server/tenant-action";

// Attendance for HR and managers (API_AND_SERVER_ACTIONS §4 "Attendance", Phase 9). The DAL
// checks the permission and the employee's scope; every change is audited there.

const ATT = "/attendance";
const EMP = "/employees";

export async function manualPunchAction(slug: string, _prev: unknown, fd: FormData) {
  return tenantAction(slug, manualPunchInput, formObject(fd), (ctx, d) => addManualPunch(appDb(), ctx, d), EMP);
}

export async function voidPunchAction(slug: string, _prev: unknown, fd: FormData) {
  return tenantAction(slug, voidPunchInput, formObject(fd), (ctx, d) => voidPunch(appDb(), ctx, d), EMP);
}

export async function reviewPunchAction(slug: string, _prev: unknown, fd: FormData) {
  return tenantAction(slug, reviewPunchInput, formObject(fd), (ctx, d) => reviewPunch(appDb(), ctx, d), "");
}

const recalculateInput = z.object({ employeeId: uuid, from: isoDate, to: isoDate });

export async function recalculateAction(slug: string, _prev: unknown, fd: FormData) {
  return tenantAction(slug, recalculateInput, formObject(fd), (ctx, d) => recalculateRange(appDb(), ctx, d), EMP);
}

/** Overtime asked for ahead of a day, for an employee (overtime.manage). */
export async function requestOvertimeAction(slug: string, _prev: unknown, fd: FormData) {
  return tenantAction(slug, overtimeRequestInput, formObject(fd), (ctx, d) => requestOvertime(appDb(), ctx, d), "");
}

export async function submitOvertimeAction(slug: string, _prev: unknown, fd: FormData) {
  return tenantAction(slug, overtimeSubmitInput, formObject(fd), (ctx, d) => submitOvertime(appDb(), ctx, d), ATT);
}
