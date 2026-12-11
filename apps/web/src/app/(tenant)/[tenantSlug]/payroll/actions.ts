"use server";

import "server-only";
import "@/server/dal/subjects";
import {
  adjustmentInput,
  componentCreateInput,
  componentUpdateInput,
  payrollImportInput,
  payrollImportUploadInput,
  payrollInputCreate,
  payrollInputIdInput,
  runCreateInput,
  runIdInput,
  runOverrideInput,
  runReverseInput,
  salaryInput,
  siMemberInput,
  siRateEndInput,
  siRateInput,
  siVersionInput,
  structureCreateInput,
  structureUpdateInput,
  uuid,
} from "@dmhr/validation";
import { z } from "zod";
import { requestAdjustment, withdrawAdjustment } from "@/server/dal/payroll/adjustments";
import {
  commitInputImport,
  createInput,
  deleteInput,
  requestInputUpload,
  validateInputImport,
} from "@/server/dal/payroll/inputs";
import {
  createRun,
  lockRun,
  markRunPaid,
  overrideRunEmployee,
  requestCalculation,
  reverseRun,
  submitRun,
  withdrawRun,
} from "@/server/dal/payroll/runs";
import { setSalary, setSiMembership } from "@/server/dal/payroll/salary";
import {
  addSiRate,
  addSiVersion,
  createComponent,
  createStructure,
  endSiRate,
  updateComponent,
  updateStructure,
} from "@/server/dal/payroll/setup";
import { appDb } from "@/server/db";
import { formObject } from "@/server/form-data";
import { tenantAction } from "@/server/tenant-action";

// Payroll (API_AND_SERVER_ACTIONS §4 "Payroll", Phase 11). The DAL checks the permission, the
// company's scope and the plan's module; every change is audited there.

const PAYROLL = "/payroll";
const ALL = "";

// --- Setup ---------------------------------------------------------------------------------------

export async function createComponentAction(slug: string, _prev: unknown, fd: FormData) {
  return tenantAction(
    slug,
    componentCreateInput,
    formObject(fd),
    (ctx, d) => createComponent(appDb(), ctx, d),
    PAYROLL,
  );
}

export async function updateComponentAction(slug: string, _prev: unknown, fd: FormData) {
  return tenantAction(
    slug,
    componentUpdateInput,
    formObject(fd),
    (ctx, d) => updateComponent(appDb(), ctx, d),
    PAYROLL,
  );
}

export async function createStructureAction(slug: string, _prev: unknown, fd: FormData) {
  return tenantAction(
    slug,
    structureCreateInput,
    formObject(fd),
    (ctx, d) => createStructure(appDb(), ctx, d),
    PAYROLL,
  );
}

export async function updateStructureAction(slug: string, _prev: unknown, fd: FormData) {
  return tenantAction(
    slug,
    structureUpdateInput,
    formObject(fd),
    (ctx, d) => updateStructure(appDb(), ctx, d),
    PAYROLL,
  );
}

export async function addSiVersionAction(slug: string, _prev: unknown, fd: FormData) {
  return tenantAction(slug, siVersionInput, formObject(fd), (ctx, d) => addSiVersion(appDb(), ctx, d), PAYROLL);
}

export async function addSiRateAction(slug: string, _prev: unknown, fd: FormData) {
  return tenantAction(slug, siRateInput, formObject(fd), (ctx, d) => addSiRate(appDb(), ctx, d), PAYROLL);
}

export async function endSiRateAction(slug: string, _prev: unknown, fd: FormData) {
  return tenantAction(slug, siRateEndInput, formObject(fd), (ctx, d) => endSiRate(appDb(), ctx, d), PAYROLL);
}

// --- Salaries (D58) ------------------------------------------------------------------------------

export async function setSalaryAction(slug: string, _prev: unknown, fd: FormData) {
  return tenantAction(slug, salaryInput, formObject(fd), (ctx, d) => setSalary(appDb(), ctx, d), ALL);
}

export async function setSiMembershipAction(slug: string, _prev: unknown, fd: FormData) {
  return tenantAction(slug, siMemberInput, formObject(fd), (ctx, d) => setSiMembership(appDb(), ctx, d), ALL);
}

// --- Inputs ---------------------------------------------------------------------------------------

export async function createInputAction(slug: string, _prev: unknown, fd: FormData) {
  return tenantAction(slug, payrollInputCreate, formObject(fd), (ctx, d) => createInput(appDb(), ctx, d), PAYROLL);
}

export async function deleteInputAction(slug: string, inputId: string) {
  return tenantAction(
    slug,
    payrollInputIdInput,
    { inputId },
    (ctx, d) => deleteInput(appDb(), ctx, d.inputId),
    PAYROLL,
  );
}

export async function requestInputUploadAction(slug: string, input: unknown) {
  return tenantAction(slug, payrollImportUploadInput, input, (ctx, d) => requestInputUpload(appDb(), ctx, d));
}

export async function validateInputImportAction(slug: string, input: unknown) {
  return tenantAction(slug, payrollImportInput, input, (ctx, d) => validateInputImport(appDb(), ctx, d));
}

export async function commitInputImportAction(slug: string, batchId: string) {
  return tenantAction(
    slug,
    z.object({ batchId: uuid }),
    { batchId },
    (ctx, d) => commitInputImport(appDb(), ctx, d.batchId),
    PAYROLL,
  );
}

// --- Runs -----------------------------------------------------------------------------------------

export async function createRunAction(slug: string, _prev: unknown, fd: FormData) {
  return tenantAction(slug, runCreateInput, formObject(fd), (ctx, d) => createRun(appDb(), ctx, d), PAYROLL);
}

export async function calculateRunAction(slug: string, runId: string) {
  return tenantAction(slug, runIdInput, { runId }, (ctx, d) => requestCalculation(appDb(), ctx, d.runId), PAYROLL);
}

export async function submitRunAction(slug: string, runId: string) {
  return tenantAction(slug, runIdInput, { runId }, (ctx, d) => submitRun(appDb(), ctx, d.runId), ALL);
}

export async function withdrawRunAction(slug: string, runId: string) {
  return tenantAction(slug, runIdInput, { runId }, (ctx, d) => withdrawRun(appDb(), ctx, d.runId), ALL);
}

export async function lockRunAction(slug: string, runId: string) {
  return tenantAction(slug, runIdInput, { runId }, (ctx, d) => lockRun(appDb(), ctx, d.runId), ALL);
}

export async function markRunPaidAction(slug: string, runId: string) {
  return tenantAction(slug, runIdInput, { runId }, (ctx, d) => markRunPaid(appDb(), ctx, d.runId), ALL);
}

export async function reverseRunAction(slug: string, _prev: unknown, fd: FormData) {
  return tenantAction(slug, runReverseInput, formObject(fd), (ctx, d) => reverseRun(appDb(), ctx, d), PAYROLL);
}

export async function overrideRunEmployeeAction(slug: string, _prev: unknown, fd: FormData) {
  return tenantAction(
    slug,
    runOverrideInput,
    formObject(fd),
    (ctx, d) => overrideRunEmployee(appDb(), ctx, d),
    PAYROLL,
  );
}

// --- Adjustments ------------------------------------------------------------------------------------

export async function requestAdjustmentAction(slug: string, _prev: unknown, fd: FormData) {
  return tenantAction(slug, adjustmentInput, formObject(fd), (ctx, d) => requestAdjustment(appDb(), ctx, d), ALL);
}

export async function withdrawAdjustmentAction(slug: string, adjustmentId: string) {
  return tenantAction(
    slug,
    z.object({ adjustmentId: uuid }),
    { adjustmentId },
    (ctx, d) => withdrawAdjustment(appDb(), ctx, d.adjustmentId),
    ALL,
  );
}
