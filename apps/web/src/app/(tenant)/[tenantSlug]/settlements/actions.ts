"use server";

import "server-only";
import "@/server/dal/subjects";
import {
  eosRuleSetCopyInput,
  eosRuleSetIdInput,
  eosVersionInput,
  settlementCreateInput,
  settlementIdInput,
  settlementLineIdInput,
  settlementManualLineInput,
  settlementOverrideInput,
  settlementPaidInput,
  settlementRecalcInput,
  settlementReverseInput,
} from "@dmhr/validation";
import { activateRuleSet, addRuleVersion, copyRuleSet } from "@/server/dal/settlements/rules";
import {
  addManualLine,
  createSettlement,
  lockSettlement,
  markSettlementPaid,
  overrideLine,
  recalculateSettlement,
  removeManualLine,
  reverseSettlement,
  submitSettlement,
  withdrawSettlement,
} from "@/server/dal/settlements/settlements";
import { appDb } from "@/server/db";
import { formObject } from "@/server/form-data";
import { tenantAction } from "@/server/tenant-action";

// Final settlements (API_AND_SERVER_ACTIONS §4 "Settlements", Phase 12). The DAL checks the
// permission, the employee's scope and the plan's module; every change is audited there.

const PATH = "/settlements";

export async function createSettlementAction(slug: string, _prev: unknown, fd: FormData) {
  return tenantAction(slug, settlementCreateInput, formObject(fd), (ctx, d) => createSettlement(appDb(), ctx, d), PATH);
}

export async function recalculateSettlementAction(slug: string, _prev: unknown, fd: FormData) {
  return tenantAction(
    slug,
    settlementRecalcInput,
    formObject(fd),
    (ctx, d) => recalculateSettlement(appDb(), ctx, d),
    PATH,
  );
}

export async function overrideLineAction(slug: string, _prev: unknown, fd: FormData) {
  return tenantAction(slug, settlementOverrideInput, formObject(fd), (ctx, d) => overrideLine(appDb(), ctx, d), PATH);
}

export async function addManualLineAction(slug: string, _prev: unknown, fd: FormData) {
  return tenantAction(
    slug,
    settlementManualLineInput,
    formObject(fd),
    (ctx, d) => addManualLine(appDb(), ctx, d),
    PATH,
  );
}

export async function removeManualLineAction(slug: string, settlementId: string, lineId: string) {
  return tenantAction(
    slug,
    settlementLineIdInput,
    { settlementId, lineId },
    (ctx, d) => removeManualLine(appDb(), ctx, d),
    PATH,
  );
}

export async function submitSettlementAction(slug: string, settlementId: string) {
  return tenantAction(
    slug,
    settlementIdInput,
    { settlementId },
    (ctx, d) => submitSettlement(appDb(), ctx, d.settlementId),
    "",
  );
}

export async function withdrawSettlementAction(slug: string, settlementId: string) {
  return tenantAction(
    slug,
    settlementIdInput,
    { settlementId },
    (ctx, d) => withdrawSettlement(appDb(), ctx, d.settlementId),
    "",
  );
}

export async function lockSettlementAction(slug: string, settlementId: string) {
  return tenantAction(
    slug,
    settlementIdInput,
    { settlementId },
    (ctx, d) => lockSettlement(appDb(), ctx, d.settlementId),
    PATH,
  );
}

export async function markSettlementPaidAction(slug: string, _prev: unknown, fd: FormData) {
  return tenantAction(slug, settlementPaidInput, formObject(fd), (ctx, d) => markSettlementPaid(appDb(), ctx, d), "");
}

export async function reverseSettlementAction(slug: string, _prev: unknown, fd: FormData) {
  return tenantAction(slug, settlementReverseInput, formObject(fd), (ctx, d) => reverseSettlement(appDb(), ctx, d), "");
}

export async function copyRuleSetAction(slug: string, _prev: unknown, fd: FormData) {
  return tenantAction(slug, eosRuleSetCopyInput, formObject(fd), (ctx, d) => copyRuleSet(appDb(), ctx, d), PATH);
}

export async function activateRuleSetAction(slug: string, ruleSetId: string, expectedVersion: number) {
  return tenantAction(
    slug,
    eosRuleSetIdInput,
    { ruleSetId, expectedVersion },
    (ctx, d) => activateRuleSet(appDb(), ctx, d),
    PATH,
  );
}

export async function addRuleVersionAction(slug: string, _prev: unknown, fd: FormData) {
  return tenantAction(slug, eosVersionInput, formObject(fd), (ctx, d) => addRuleVersion(appDb(), ctx, d), PATH);
}
