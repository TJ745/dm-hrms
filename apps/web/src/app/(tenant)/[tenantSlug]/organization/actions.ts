"use server";

import "server-only";
import {
  activeInput,
  branchInput,
  companyInput,
  deleteSettingsVersionInput,
  departmentInput,
  geofenceInput,
  gradeInput,
  holidayInput,
  holidayPresetInput,
  idInput,
  logoConfirmInput,
  logoUploadInput,
  positionInput,
  qrStationInput,
  settingsVersionInput,
  simpleOrgInput,
  teamInput,
  workCalendarInput,
} from "@dmhr/validation";
import { redirect } from "next/navigation";
import { z } from "zod";
import {
  pairKiosk,
  saveBranch,
  saveGeofence,
  saveQrStation,
  setBranchActive,
  setGeofenceActive,
  setQrStationActive,
  unpairKiosk,
} from "@/server/dal/organization/branches";
import {
  deleteHoliday,
  proposeHolidayPreset,
  saveCalendar,
  saveHoliday,
  saveHolidayPreset,
  setCalendarActive,
} from "@/server/dal/organization/calendars";
import {
  confirmLogo,
  removeLogo,
  requestLogoUpload,
  saveCompany,
  setCompanyActive,
} from "@/server/dal/organization/companies";
import { addSettingsVersion, deleteSettingsVersion } from "@/server/dal/organization/settings";
import { setSetupDismissed } from "@/server/dal/organization/setup";
import {
  saveDepartment,
  saveDesignation,
  saveEmployeeCategory,
  saveGrade,
  savePosition,
  saveTeam,
  setDepartmentActive,
  setDesignationActive,
  setEmployeeCategoryActive,
  setGradeActive,
  setPositionActive,
  setTeamActive,
} from "@/server/dal/organization/structure";
import { appDb } from "@/server/db";
import { tenantAction } from "@/server/tenant-action";

// Companies and organization (API_AND_SERVER_ACTIONS §4, Phase 7). Each action re-resolves the
// member's context from the session and the slug; the DAL checks permissions and scope.

const ORG = "/organization";

/**
 * FormData → plain object for the schemas: "address.city" becomes { address: { city } },
 * names listed in `arrays` collect every value, empty strings stay (the schemas map them).
 */
function formObject(fd: FormData, arrays: readonly string[] = []): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of new Set(fd.keys())) {
    if (key.startsWith("$")) continue; // React's action fields
    const value = arrays.includes(key) ? fd.getAll(key) : fd.get(key);
    const path = key.split(".");
    let node = out;
    for (const part of path.slice(0, -1)) node = (node[part] ??= {}) as Record<string, unknown>;
    node[path.at(-1)!] = value;
  }
  for (const key of arrays) out[key] ??= [];
  return out;
}

/** Hidden ids and versions: present only when editing. */
function withoutEmpty(o: Record<string, unknown>, keys: readonly string[]) {
  for (const k of keys) if (o[k] === "" || o[k] === null) delete o[k];
  return o;
}

// --- Companies -------------------------------------------------------------------------------

export async function saveCompanyAction(slug: string, _prev: unknown, fd: FormData) {
  const input = withoutEmpty(formObject(fd, ["workWeek"]), ["companyId", "expectedVersion"]);
  const fromSetup = input.next === "setup";
  delete input.next;
  const result = await tenantAction(slug, companyInput, input, (ctx, d) => saveCompany(appDb(), ctx, d), ORG);
  if (result.ok && !input.companyId) {
    redirect(fromSetup ? `/${slug}/setup?step=branches` : `/${slug}${ORG}/${result.data.companyId}`);
  }
  return result;
}

export async function requestLogoUploadAction(slug: string, input: unknown) {
  return tenantAction(slug, logoUploadInput, input, (ctx, d) => requestLogoUpload(appDb(), ctx, d));
}

export async function confirmLogoAction(slug: string, input: unknown) {
  return tenantAction(slug, logoConfirmInput, input, (ctx, d) => confirmLogo(appDb(), ctx, d), ORG);
}

export async function removeLogoAction(slug: string, companyId: string) {
  return tenantAction(slug, idInput, { id: companyId }, (ctx, d) => removeLogo(appDb(), ctx, d.id), ORG);
}

// --- Settings --------------------------------------------------------------------------------

export async function addSettingsVersionAction(slug: string, input: unknown) {
  return tenantAction(slug, settingsVersionInput, input, (ctx, d) => addSettingsVersion(appDb(), ctx, d), ORG);
}

export async function deleteSettingsVersionAction(slug: string, versionId: string) {
  return tenantAction(
    slug,
    deleteSettingsVersionInput,
    { versionId },
    (ctx, d) => deleteSettingsVersion(appDb(), ctx, d.versionId),
    ORG,
  );
}

// --- Branches, geofences, QR stations --------------------------------------------------------

export async function saveBranchAction(slug: string, _prev: unknown, fd: FormData) {
  const input = withoutEmpty(formObject(fd), ["branchId", "expectedVersion"]);
  const fromSetup = input.next === "setup";
  delete input.next;
  const result = await tenantAction(slug, branchInput, input, (ctx, d) => saveBranch(appDb(), ctx, d), ORG);
  if (result.ok && fromSetup) redirect(`/${slug}/setup?step=branches`);
  return result;
}

export async function saveGeofenceAction(slug: string, _prev: unknown, fd: FormData) {
  const input = withoutEmpty(formObject(fd), ["geofenceId"]);
  return tenantAction(slug, geofenceInput, input, (ctx, d) => saveGeofence(appDb(), ctx, d), ORG);
}

export async function saveQrStationAction(slug: string, _prev: unknown, fd: FormData) {
  const input = withoutEmpty(formObject(fd), ["qrStationId"]);
  return tenantAction(slug, qrStationInput, input, (ctx, d) => saveQrStation(appDb(), ctx, d), ORG);
}

/** The credential is returned once, to show to the person pairing the kiosk. */
export async function pairKioskAction(slug: string, qrStationId: string) {
  return tenantAction(slug, idInput, { id: qrStationId }, (ctx, d) => pairKiosk(appDb(), ctx, d.id), ORG);
}

export async function unpairKioskAction(slug: string, qrStationId: string) {
  return tenantAction(slug, idInput, { id: qrStationId }, (ctx, d) => unpairKiosk(appDb(), ctx, d.id), ORG);
}

// --- Structure --------------------------------------------------------------------------------

export async function saveDepartmentAction(slug: string, _prev: unknown, fd: FormData) {
  const input = withoutEmpty(formObject(fd), ["departmentId", "expectedVersion"]);
  const fromSetup = input.next === "setup";
  delete input.next;
  const result = await tenantAction(slug, departmentInput, input, (ctx, d) => saveDepartment(appDb(), ctx, d), ORG);
  if (result.ok && fromSetup) redirect(`/${slug}/setup?step=departments`);
  return result;
}

export async function saveTeamAction(slug: string, _prev: unknown, fd: FormData) {
  const input = withoutEmpty(formObject(fd), ["teamId"]);
  return tenantAction(slug, teamInput, input, (ctx, d) => saveTeam(appDb(), ctx, d), ORG);
}

const simpleKind = z.enum(["designation", "category"]);

export async function saveSimpleOrgAction(slug: string, kind: string, _prev: unknown, fd: FormData) {
  const k = simpleKind.parse(kind);
  const input = withoutEmpty(formObject(fd), ["id"]);
  return tenantAction(
    slug,
    simpleOrgInput,
    input,
    (ctx, d) => (k === "designation" ? saveDesignation(appDb(), ctx, d) : saveEmployeeCategory(appDb(), ctx, d)),
    ORG,
  );
}

export async function saveGradeAction(slug: string, _prev: unknown, fd: FormData) {
  const input = withoutEmpty(formObject(fd), ["gradeId"]);
  return tenantAction(slug, gradeInput, input, (ctx, d) => saveGrade(appDb(), ctx, d), ORG);
}

export async function savePositionAction(slug: string, _prev: unknown, fd: FormData) {
  const input = withoutEmpty(formObject(fd), ["positionId"]);
  return tenantAction(slug, positionInput, input, (ctx, d) => savePosition(appDb(), ctx, d), ORG);
}

// --- Calendars and holidays ------------------------------------------------------------------

export async function saveCalendarAction(slug: string, _prev: unknown, fd: FormData) {
  const input = withoutEmpty(formObject(fd, ["workWeekOverride"]), ["workCalendarId"]);
  if (fd.get("useCompanyWeek") === "on") input.workWeekOverride = [];
  delete input.useCompanyWeek;
  return tenantAction(slug, workCalendarInput, input, (ctx, d) => saveCalendar(appDb(), ctx, d), ORG);
}

export async function saveHolidayAction(slug: string, _prev: unknown, fd: FormData) {
  const input = withoutEmpty(formObject(fd), ["holidayId"]);
  return tenantAction(slug, holidayInput, input, (ctx, d) => saveHoliday(appDb(), ctx, d), ORG);
}

export async function deleteHolidayAction(slug: string, holidayId: string) {
  return tenantAction(slug, idInput, { id: holidayId }, (ctx, d) => deleteHoliday(appDb(), ctx, d.id), ORG);
}

const proposeInput = z.object({
  workCalendarId: z.uuid(),
  year: z.coerce.number().int().min(2000).max(2100),
});

export async function proposeHolidayPresetAction(slug: string, input: unknown) {
  return tenantAction(slug, proposeInput, input, (ctx, d) => proposeHolidayPreset(appDb(), ctx, d));
}

export async function saveHolidayPresetAction(slug: string, input: unknown) {
  return tenantAction(slug, holidayPresetInput, input, (ctx, d) => saveHolidayPreset(appDb(), ctx, d), ORG);
}

// --- Deactivate and reactivate (records are never deleted) ------------------------------------

const ACTIVE_SETTERS = {
  company: setCompanyActive,
  branch: setBranchActive,
  geofence: setGeofenceActive,
  qrStation: setQrStationActive,
  department: setDepartmentActive,
  team: setTeamActive,
  designation: setDesignationActive,
  category: setEmployeeCategoryActive,
  grade: setGradeActive,
  position: setPositionActive,
  calendar: setCalendarActive,
} as const;
export type ActiveKind = keyof typeof ACTIVE_SETTERS;
const activeKind = z.enum(Object.keys(ACTIVE_SETTERS) as [ActiveKind, ...ActiveKind[]]);

export async function setActiveAction(slug: string, kind: string, id: string, active: boolean) {
  const k = activeKind.parse(kind);
  return tenantAction(slug, activeInput, { id, active }, (ctx, d) => ACTIVE_SETTERS[k](appDb(), ctx, d), ORG);
}

// --- Onboarding (D42) --------------------------------------------------------------------------

export async function setSetupDismissedAction(slug: string, dismissed: boolean) {
  return tenantAction(
    slug,
    z.object({ dismissed: z.boolean() }),
    { dismissed },
    (ctx, d) => setSetupDismissed(appDb(), ctx, d.dismissed),
    "/",
  );
}
