"use server";

import "server-only";
import "@/server/dal/subjects";
import {
  correctionIdInput,
  correctionInput,
  correctionUploadInput,
  overtimeRequestInput,
  overtimeSubmitInput,
  punchInput,
} from "@dmhr/validation";
import { cancelCorrection, requestCorrectionUpload, submitCorrection } from "@/server/dal/attendance/corrections";
import { requestOvertime, submitOvertime } from "@/server/dal/attendance/overtime";
import { punch } from "@/server/dal/attendance/punches";
import { appDb } from "@/server/db";
import { tenantAction } from "@/server/tenant-action";

// The employee's own attendance (D46, Phase 9). The employee comes from the session's
// membership, never from the browser; the server's clock decides a punch's time.

const ME = "/me";

/** A web punch (D49): only where the company allows web check-in, inside the geofence. */
export async function webPunchAction(slug: string, input: unknown) {
  return tenantAction(slug, punchInput, input, (ctx, d) => punch(appDb(), ctx, d, { method: "web", ip: ctx.ip }), ME);
}

export async function requestCorrectionUploadAction(slug: string, input: unknown) {
  return tenantAction(slug, correctionUploadInput, input, (ctx, d) => requestCorrectionUpload(appDb(), ctx, d));
}

export async function submitCorrectionAction(slug: string, input: unknown) {
  return tenantAction(slug, correctionInput, input, (ctx, d) => submitCorrection(appDb(), ctx, d), ME);
}

export async function cancelCorrectionAction(slug: string, correctionId: string) {
  return tenantAction(
    slug,
    correctionIdInput,
    { correctionId },
    (ctx, d) => cancelCorrection(appDb(), ctx, d.correctionId),
    ME,
  );
}

/** Overtime asked for ahead of a day, for oneself (no employeeId: the DAL uses the session's). */
export async function requestMyOvertimeAction(slug: string, _prev: unknown, fd: FormData) {
  const input = { ...Object.fromEntries(fd.entries()), employeeId: undefined };
  return tenantAction(slug, overtimeRequestInput, input, (ctx, d) => requestOvertime(appDb(), ctx, d), ME);
}

export async function submitMyOvertimeAction(slug: string, _prev: unknown, fd: FormData) {
  return tenantAction(
    slug,
    overtimeSubmitInput,
    Object.fromEntries(fd.entries()),
    (ctx, d) => submitOvertime(appDb(), ctx, d),
    ME,
  );
}
