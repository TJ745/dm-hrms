"use server";

import "server-only";
import "@/server/dal/subjects";
import {
  bankAccountInput,
  cancelEventInput,
  confirmationInput,
  contractInput,
  dependantInput,
  emergencyContactInput,
  employeeProfileInput,
  employmentChangeInput,
  exitInput,
  hireInput,
  identityInput,
  importBatchInput,
  importUploadInput,
  importValidateInput,
  inviteEmployeeInput,
  orgHeadInput,
  photoConfirmInput,
  photoUploadInput,
  probationExtensionInput,
  rehireInput,
  removeChildInput,
} from "@dmhr/validation";
import { redirect } from "next/navigation";
import {
  confirmPhoto,
  hireEmployee,
  removeDependant,
  removeEmergencyContact,
  renewContract,
  requestPhotoUpload,
  retireIdentity,
  saveBankAccount,
  saveDependant,
  saveEmergencyContact,
  saveIdentity,
  updateProfile,
} from "@/server/dal/employees/employees";
import { commitImport, requestImportUpload, validateImport } from "@/server/dal/employees/import";
import {
  changeEmployment,
  rehireEmployee,
  setOrgHead,
  submitConfirmation,
  submitExit,
  submitProbationExtension,
  withdrawEmploymentChange,
} from "@/server/dal/employees/lifecycle";
import { inviteEmployee } from "@/server/dal/members";
import { serverEnv } from "@/env";
import { appDb } from "@/server/db";
import { formObject, withoutEmpty } from "@/server/form-data";
import { tenantAction } from "@/server/tenant-action";

// Employees (API_AND_SERVER_ACTIONS §4, Phase 8). Each action re-resolves the member's context
// from the session and the slug; the DAL checks permissions, scope and the sensitive groups.

const EMP = "/employees";

export async function hireAction(slug: string, _prev: unknown, fd: FormData) {
  const result = await tenantAction(slug, hireInput, formObject(fd), (ctx, d) => hireEmployee(appDb(), ctx, d), EMP);
  if (result.ok) redirect(`/${slug}${EMP}/${result.data.employeeId}`);
  return result;
}

export async function updateProfileAction(slug: string, _prev: unknown, fd: FormData) {
  const input = withoutEmpty(formObject(fd), ["expectedVersion"]);
  return tenantAction(slug, employeeProfileInput, input, (ctx, d) => updateProfile(appDb(), ctx, d), EMP);
}

export async function saveIdentityAction(slug: string, _prev: unknown, fd: FormData) {
  return tenantAction(slug, identityInput, formObject(fd), (ctx, d) => saveIdentity(appDb(), ctx, d), EMP);
}

export async function retireIdentityAction(slug: string, employeeId: string, id: string) {
  return tenantAction(
    slug,
    removeChildInput,
    { employeeId, id },
    (ctx, d) => retireIdentity(appDb(), ctx, d.employeeId, d.id),
    EMP,
  );
}

export async function saveBankAccountAction(slug: string, _prev: unknown, fd: FormData) {
  return tenantAction(slug, bankAccountInput, formObject(fd), (ctx, d) => saveBankAccount(appDb(), ctx, d), EMP);
}

export async function saveContactAction(slug: string, _prev: unknown, fd: FormData) {
  const input = withoutEmpty(formObject(fd), ["id"]);
  return tenantAction(slug, emergencyContactInput, input, (ctx, d) => saveEmergencyContact(appDb(), ctx, d), EMP);
}

export async function removeContactAction(slug: string, employeeId: string, id: string) {
  return tenantAction(
    slug,
    removeChildInput,
    { employeeId, id },
    (ctx, d) => removeEmergencyContact(appDb(), ctx, d.employeeId, d.id),
    EMP,
  );
}

export async function saveDependantAction(slug: string, _prev: unknown, fd: FormData) {
  const input = withoutEmpty(formObject(fd), ["id"]);
  return tenantAction(slug, dependantInput, input, (ctx, d) => saveDependant(appDb(), ctx, d), EMP);
}

export async function removeDependantAction(slug: string, employeeId: string, id: string) {
  return tenantAction(
    slug,
    removeChildInput,
    { employeeId, id },
    (ctx, d) => removeDependant(appDb(), ctx, d.employeeId, d.id),
    EMP,
  );
}

export async function renewContractAction(slug: string, _prev: unknown, fd: FormData) {
  return tenantAction(slug, contractInput, formObject(fd), (ctx, d) => renewContract(appDb(), ctx, d), EMP);
}

export async function requestPhotoUploadAction(slug: string, input: unknown) {
  return tenantAction(slug, photoUploadInput, input, (ctx, d) => requestPhotoUpload(appDb(), ctx, d));
}

export async function confirmPhotoAction(slug: string, input: unknown) {
  return tenantAction(slug, photoConfirmInput, input, (ctx, d) => confirmPhoto(appDb(), ctx, d), EMP);
}

export async function inviteEmployeeAction(slug: string, _prev: unknown, fd: FormData) {
  return tenantAction(
    slug,
    inviteEmployeeInput,
    formObject(fd),
    (ctx, d) => inviteEmployee(appDb(), ctx, d, serverEnv().APP_URL),
    EMP,
  );
}

// --- Lifecycle (D45) ----------------------------------------------------------------------

export async function confirmationAction(slug: string, _prev: unknown, fd: FormData) {
  return tenantAction(slug, confirmationInput, formObject(fd), (ctx, d) => submitConfirmation(appDb(), ctx, d), EMP);
}

export async function probationExtensionAction(slug: string, _prev: unknown, fd: FormData) {
  return tenantAction(
    slug,
    probationExtensionInput,
    formObject(fd),
    (ctx, d) => submitProbationExtension(appDb(), ctx, d),
    EMP,
  );
}

export async function exitAction(slug: string, _prev: unknown, fd: FormData) {
  return tenantAction(slug, exitInput, formObject(fd), (ctx, d) => submitExit(appDb(), ctx, d), EMP);
}

export async function employmentChangeAction(slug: string, _prev: unknown, fd: FormData) {
  return tenantAction(slug, employmentChangeInput, formObject(fd), (ctx, d) => changeEmployment(appDb(), ctx, d), EMP);
}

export async function withdrawChangeAction(slug: string, eventId: string) {
  return tenantAction(
    slug,
    cancelEventInput,
    { eventId },
    (ctx, d) => withdrawEmploymentChange(appDb(), ctx, d.eventId),
    EMP,
  );
}

export async function rehireAction(slug: string, _prev: unknown, fd: FormData) {
  return tenantAction(slug, rehireInput, formObject(fd), (ctx, d) => rehireEmployee(appDb(), ctx, d), EMP);
}

/** Branch managers, department heads and team leads (D41). */
export async function setOrgHeadAction(slug: string, _prev: unknown, fd: FormData) {
  return tenantAction(slug, orgHeadInput, formObject(fd), (ctx, d) => setOrgHead(appDb(), ctx, d), "/organization");
}

// --- Import (MODULES E) -------------------------------------------------------------------

export async function requestImportUploadAction(slug: string, input: unknown) {
  return tenantAction(slug, importUploadInput, input, (ctx, d) => requestImportUpload(appDb(), ctx, d));
}

export async function validateImportAction(slug: string, input: unknown) {
  return tenantAction(slug, importValidateInput, input, (ctx, d) => validateImport(appDb(), ctx, d));
}

export async function commitImportAction(slug: string, batchId: string) {
  return tenantAction(slug, importBatchInput, { batchId }, (ctx, d) => commitImport(appDb(), ctx, d.batchId), EMP);
}
