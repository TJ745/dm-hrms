"use server";

import "server-only";
import "@/server/dal/subjects";
import {
  loanChangeInput,
  loanDisburseInput,
  loanIdInput,
  loanRequestInput,
  loanTypeCreateInput,
  loanTypeUpdateInput,
  loanUploadInput,
} from "@dmhr/validation";
import {
  disburseLoan,
  requestConsentUpload,
  requestLoan,
  requestLoanChange,
  withdrawLoan,
} from "@/server/dal/loans/loans";
import { createLoanType, updateLoanType } from "@/server/dal/loans/types";
import { appDb } from "@/server/db";
import { formObject } from "@/server/form-data";
import { tenantAction } from "@/server/tenant-action";

// Loans and advances (API_AND_SERVER_ACTIONS §4 "Loans", Phase 11). The DAL checks the
// permission, the employee's scope and the plan's module; every change is audited there. An
// employee asking for themself sends no employeeId: the DAL takes the session's.

const LOANS = "/loans";
const ALL = "";

export async function createLoanTypeAction(slug: string, _prev: unknown, fd: FormData) {
  return tenantAction(slug, loanTypeCreateInput, formObject(fd), (ctx, d) => createLoanType(appDb(), ctx, d), LOANS);
}

export async function updateLoanTypeAction(slug: string, _prev: unknown, fd: FormData) {
  return tenantAction(slug, loanTypeUpdateInput, formObject(fd), (ctx, d) => updateLoanType(appDb(), ctx, d), LOANS);
}

export async function requestConsentUploadAction(slug: string, input: unknown) {
  return tenantAction(slug, loanUploadInput, input, (ctx, d) => requestConsentUpload(appDb(), ctx, d));
}

export async function requestLoanAction(slug: string, input: unknown) {
  return tenantAction(slug, loanRequestInput, input, (ctx, d) => requestLoan(appDb(), ctx, d), ALL);
}

export async function withdrawLoanAction(slug: string, loanId: string) {
  return tenantAction(slug, loanIdInput, { loanId }, (ctx, d) => withdrawLoan(appDb(), ctx, d.loanId), ALL);
}

export async function disburseLoanAction(slug: string, _prev: unknown, fd: FormData) {
  return tenantAction(slug, loanDisburseInput, formObject(fd), (ctx, d) => disburseLoan(appDb(), ctx, d), ALL);
}

export async function requestLoanChangeAction(slug: string, _prev: unknown, fd: FormData) {
  return tenantAction(slug, loanChangeInput, formObject(fd), (ctx, d) => requestLoanChange(appDb(), ctx, d), ALL);
}
