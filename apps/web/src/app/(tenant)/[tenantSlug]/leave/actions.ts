"use server";

import "server-only";
import "@/server/dal/subjects";
import {
  balanceAdjustInput,
  isoDate,
  leaveCancellationInput,
  leaveChangeInput,
  leavePolicyCreateInput,
  leavePolicyUpdateInput,
  leavePolicyVersionIdInput,
  leavePolicyVersionInput,
  leaveRequestIdInput,
  leaveRequestInput,
  leaveTypeCreateInput,
  leaveTypeUpdateInput,
  leaveUploadInput,
  openingCommitInput,
  openingImportInput,
  openingImportUploadInput,
  policyAssignInput,
  policyAssignmentIdInput,
  uuid,
} from "@dmhr/validation";
import { z } from "zod";
import {
  adjustLeaveBalance,
  commitOpeningImport,
  projectedBalance,
  requestOpeningUpload,
  validateOpeningImport,
} from "@/server/dal/leave/balances";
import {
  addLeavePolicyVersion,
  assignLeavePolicy,
  createLeavePolicy,
  deleteLeavePolicyVersion,
  endLeavePolicyAssignment,
  updateLeavePolicy,
} from "@/server/dal/leave/policies";
import {
  changeStartedLeave,
  requestLeaveCancellation,
  requestLeaveUpload,
  submitLeaveRequest,
  withdrawLeaveRequest,
} from "@/server/dal/leave/requests";
import { createLeaveType, updateLeaveType } from "@/server/dal/leave/types";
import { appDb } from "@/server/db";
import { formObject } from "@/server/form-data";
import { tenantAction } from "@/server/tenant-action";

// Leave (API_AND_SERVER_ACTIONS §4 "Leave", Phase 10). The DAL checks the permission, the
// employee's scope and the plan's module; every change is audited there. An employee asking
// for themself sends no employeeId: the DAL takes the session's.

const LEAVE = "/leave";
const ALL = "";

// --- Requests ------------------------------------------------------------------------------------

export async function requestLeaveUploadAction(slug: string, input: unknown) {
  return tenantAction(slug, leaveUploadInput, input, (ctx, d) => requestLeaveUpload(appDb(), ctx, d));
}

export async function submitLeaveAction(slug: string, input: unknown) {
  return tenantAction(slug, leaveRequestInput, input, (ctx, d) => submitLeaveRequest(appDb(), ctx, d), ALL);
}

const projectionInput = z.object({ employeeId: uuid.optional(), leaveTypeId: uuid, date: isoDate });

/** The balance a request would be checked against (D55), for the request form. */
export async function projectedBalanceAction(slug: string, input: unknown) {
  return tenantAction(slug, projectionInput, input, (ctx, d) =>
    projectedBalance(appDb(), ctx, { employeeId: d.employeeId ?? null, leaveTypeId: d.leaveTypeId, date: d.date }),
  );
}

export async function withdrawLeaveAction(slug: string, requestId: string) {
  return tenantAction(
    slug,
    leaveRequestIdInput,
    { requestId },
    (ctx, d) => withdrawLeaveRequest(appDb(), ctx, d.requestId),
    ALL,
  );
}

export async function requestCancellationAction(slug: string, _prev: unknown, fd: FormData) {
  return tenantAction(
    slug,
    leaveCancellationInput,
    formObject(fd),
    (ctx, d) => requestLeaveCancellation(appDb(), ctx, d),
    ALL,
  );
}

export async function changeLeaveAction(slug: string, _prev: unknown, fd: FormData) {
  return tenantAction(slug, leaveChangeInput, formObject(fd), (ctx, d) => changeStartedLeave(appDb(), ctx, d), ALL);
}

// --- Balances ------------------------------------------------------------------------------------

export async function adjustBalanceAction(slug: string, _prev: unknown, fd: FormData) {
  return tenantAction(slug, balanceAdjustInput, formObject(fd), (ctx, d) => adjustLeaveBalance(appDb(), ctx, d), ALL);
}

export async function requestOpeningUploadAction(slug: string, input: unknown) {
  return tenantAction(slug, openingImportUploadInput, input, (ctx, d) => requestOpeningUpload(appDb(), ctx, d));
}

export async function validateOpeningAction(slug: string, input: unknown) {
  return tenantAction(slug, openingImportInput, input, (ctx, d) => validateOpeningImport(appDb(), ctx, d));
}

export async function commitOpeningAction(slug: string, batchId: string) {
  return tenantAction(
    slug,
    openingCommitInput,
    { batchId },
    (ctx, d) => commitOpeningImport(appDb(), ctx, d.batchId),
    ALL,
  );
}

// --- Types and policies --------------------------------------------------------------------------

export async function createLeaveTypeAction(slug: string, _prev: unknown, fd: FormData) {
  return tenantAction(slug, leaveTypeCreateInput, formObject(fd), (ctx, d) => createLeaveType(appDb(), ctx, d), LEAVE);
}

export async function updateLeaveTypeAction(slug: string, _prev: unknown, fd: FormData) {
  return tenantAction(slug, leaveTypeUpdateInput, formObject(fd), (ctx, d) => updateLeaveType(appDb(), ctx, d), LEAVE);
}

export async function createLeavePolicyAction(slug: string, _prev: unknown, fd: FormData) {
  return tenantAction(
    slug,
    leavePolicyCreateInput,
    formObject(fd),
    (ctx, d) => createLeavePolicy(appDb(), ctx, d),
    LEAVE,
  );
}

export async function updateLeavePolicyAction(slug: string, _prev: unknown, fd: FormData) {
  return tenantAction(
    slug,
    leavePolicyUpdateInput,
    formObject(fd),
    (ctx, d) => updateLeavePolicy(appDb(), ctx, d),
    LEAVE,
  );
}

export async function addPolicyVersionAction(slug: string, _prev: unknown, fd: FormData) {
  return tenantAction(
    slug,
    leavePolicyVersionInput,
    formObject(fd),
    (ctx, d) => addLeavePolicyVersion(appDb(), ctx, d),
    LEAVE,
  );
}

export async function deletePolicyVersionAction(slug: string, versionId: string) {
  return tenantAction(
    slug,
    leavePolicyVersionIdInput,
    { versionId },
    (ctx, d) => deleteLeavePolicyVersion(appDb(), ctx, d.versionId),
    LEAVE,
  );
}

export async function assignPolicyAction(slug: string, _prev: unknown, fd: FormData) {
  return tenantAction(slug, policyAssignInput, formObject(fd), (ctx, d) => assignLeavePolicy(appDb(), ctx, d), LEAVE);
}

export async function endAssignmentAction(slug: string, assignmentId: string) {
  return tenantAction(
    slug,
    policyAssignmentIdInput,
    { assignmentId },
    (ctx, d) => endLeavePolicyAssignment(appDb(), ctx, d.assignmentId),
    LEAVE,
  );
}
