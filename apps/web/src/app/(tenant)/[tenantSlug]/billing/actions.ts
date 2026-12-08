"use server";

import "server-only";
import { isLocale } from "@dmhr/i18n";
import { billingProfileInput, cancelInput, planChoiceInput } from "@dmhr/validation";
import { getLocale } from "next-intl/server";
import { z } from "zod";
import { serverEnv } from "@/env";
import {
  changePlan,
  payNow,
  saveBillingProfile,
  setCancelAtPeriodEnd,
  startCardUpdate,
  startSubscribe,
} from "@/server/dal/billing";
import { appDb } from "@/server/db";
import { tenantAction } from "@/server/tenant-action";

// Billing (MODULES A, API_AND_SERVER_ACTIONS §4). The tenant comes from the session and slug;
// the DAL checks tenant.billing.manage. Card details never reach Dm HR: the provider's hosted
// page collects them (D34).

const locale = async () => {
  const l = await getLocale();
  return isLocale(l) ? l : "ar";
};

const optionalText = (v: FormDataEntryValue | null) => (typeof v === "string" && v.trim() !== "" ? v : null);

export async function saveProfileAction(slug: string, _prev: unknown, fd: FormData) {
  const input = {
    legalName: fd.get("legalName"),
    vatNumber: optionalText(fd.get("vatNumber")),
    crNumber: optionalText(fd.get("crNumber")),
    street: fd.get("street"),
    building: fd.get("building"),
    district: fd.get("district"),
    city: fd.get("city"),
    postalCode: fd.get("postalCode"),
    billingEmail: fd.get("billingEmail"),
  };
  return tenantAction(slug, billingProfileInput, input, (ctx, d) => saveBillingProfile(appDb(), ctx, d), "/billing");
}

/** Starts the hosted checkout; the client then navigates to the returned page. */
export async function subscribeAction(slug: string, planVersionId: string, interval: string) {
  const lang = await locale();
  return tenantAction(slug, planChoiceInput, { planVersionId, interval }, (ctx, d) =>
    startSubscribe(appDb(), ctx, d, serverEnv().APP_URL, lang),
  );
}

export async function changePlanAction(slug: string, planVersionId: string, interval: string) {
  return tenantAction(slug, planChoiceInput, { planVersionId, interval }, (ctx, d) => changePlan(ctx, d), "/billing");
}

export async function updateCardAction(slug: string) {
  const lang = await locale();
  return tenantAction(slug, z.object({}), {}, (ctx) => startCardUpdate(appDb(), ctx, serverEnv().APP_URL, lang));
}

export async function setCancelAction(slug: string, cancel: boolean) {
  return tenantAction(slug, cancelInput, { cancel }, (ctx, d) => setCancelAtPeriodEnd(ctx, d.cancel), "/billing");
}

export async function payNowAction(slug: string) {
  return tenantAction(slug, z.object({}), {}, (ctx) => payNow(ctx), "/billing");
}
