"use server";

import "server-only";
import "@/server/dal/subjects";
import {
  hrRequestFulfilInput,
  hrRequestIdInput,
  hrRequestSubmitInput,
  hrRequestTypeCreateInput,
  hrRequestTypeUpdateInput,
  hrRequestUploadInput,
} from "@dmhr/validation";
import {
  createHrRequestType,
  fulfilHrRequest,
  requestResponseUpload,
  submitHrRequest,
  updateHrRequestType,
  withdrawHrRequest,
} from "@/server/dal/engagement/hr-requests";
import { appDb } from "@/server/db";
import { formObject } from "@/server/form-data";
import { tenantAction } from "@/server/tenant-action";

// HR requests (API_AND_SERVER_ACTIONS §4 "Engagement", Phase 13, D66). The DAL checks the
// permission, the employee's scope and the plan's module, and audits every change. An employee
// submits for themself only: the employee comes from the session.

const ALL = "";

export async function createHrRequestTypeAction(slug: string, _prev: unknown, fd: FormData) {
  return tenantAction(
    slug,
    hrRequestTypeCreateInput,
    formObject(fd),
    (ctx, d) => createHrRequestType(appDb(), ctx, d),
    "/requests",
  );
}

export async function updateHrRequestTypeAction(slug: string, _prev: unknown, fd: FormData) {
  return tenantAction(
    slug,
    hrRequestTypeUpdateInput,
    formObject(fd),
    (ctx, d) => updateHrRequestType(appDb(), ctx, d),
    "/requests",
  );
}

export async function submitHrRequestAction(slug: string, input: unknown) {
  return tenantAction(slug, hrRequestSubmitInput, input, (ctx, d) => submitHrRequest(appDb(), ctx, d), ALL);
}

export async function withdrawHrRequestAction(slug: string, requestId: string) {
  return tenantAction(
    slug,
    hrRequestIdInput,
    { requestId },
    (ctx, d) => withdrawHrRequest(appDb(), ctx, d.requestId),
    ALL,
  );
}

export async function requestResponseUploadAction(slug: string, input: unknown) {
  return tenantAction(slug, hrRequestUploadInput, input, (ctx, d) => requestResponseUpload(appDb(), ctx, d));
}

export async function fulfilHrRequestAction(slug: string, input: unknown) {
  return tenantAction(slug, hrRequestFulfilInput, input, (ctx, d) => fulfilHrRequest(appDb(), ctx, d), ALL);
}
