import "server-only";
import {
  type LeaveEmployee,
  loadLeaveEmployee,
  loadPolicies,
  lockBalances,
  positionOn,
  postEntry,
  projectYear,
  readBalances,
  yearOf,
} from "@dmhr/attendance";
import { Decimal, addDays } from "@dmhr/business-logic";
import type { DbClient, Prisma, Tx } from "@dmhr/database";
import { type BalanceAdjustInput, IMPORT_MAX_BYTES, IMPORT_MAX_ROWS, type IMPORT_TYPE } from "@dmhr/validation";
import ExcelJS from "exceljs";
import { audit } from "../../audit";
import { type TenantContext, inTenant, requirePermission } from "../../context";
import { DomainError } from "../../result";
import { storage } from "../../storage";
import { day, iso, todayOf } from "../employees/access";
import { activateFile, createPendingFile, presignUpload, verifyPendingFile } from "../files";
import { companyTarget, findCompany } from "../organization/scope";
import { leaveManaged, leaveReadable, selfLeaveEmployee } from "./access";

/**
 * Balances (MODULES I "Balances", CALCULATIONS §6.1): what the ledger holds for the current leave
 * year, broken down by kind, with the days pending requests hold and the balance projected to
 * a date (D55). Adjustments and opening balances are ledger entries with a reason, audited.
 */

const ZERO = new Decimal(0);
const num = (d: Decimal) => Number(d.toFixed(4));

export type BalanceBreakdown = {
  opening: number;
  accrued: number;
  used: number;
  adjusted: number;
  carried: number;
  expired: number;
  encashed: number;
  credited: number;
};

export type LeaveBalanceView = {
  leaveTypeId: string;
  code: string;
  nameAr: string;
  nameEn: string;
  unit: "day" | "half_day" | "hour";
  usesBalance: boolean;
  yearStart: string | null;
  yearEnd: string | null;
  /** The ledger sum of the year. */
  balance: number;
  pending: number;
  /** Available today: balance plus what accrued this month so far, less pending. */
  available: number;
  breakdown: BalanceBreakdown;
  /** Types without a balance: days taken (approved) this leave year. */
  taken: number;
};

const KIND_FIELD: Record<string, keyof BalanceBreakdown> = {
  opening: "opening",
  accrual: "accrued",
  usage: "used",
  usage_reversal: "used",
  adjustment: "adjusted",
  carry_forward: "carried",
  expiry: "expired",
  encashment: "encashed",
  overtime_credit: "credited",
};

async function balancesOf(tx: Tx, ctx: TenantContext, emp: LeaveEmployee, asOf: string): Promise<LeaveBalanceView[]> {
  const companyId = positionOn(emp, asOf)?.companyId;
  if (!companyId) return [];
  const year = yearOf(emp, asOf);
  const types = await tx.leaveType.findMany({
    where: { tenantId: ctx.tenantId, companyId, active: true },
    orderBy: { code: "asc" },
  });
  const out: LeaveBalanceView[] = [];
  for (const t of types) {
    const base = {
      leaveTypeId: t.id,
      code: t.code,
      nameAr: t.nameAr,
      nameEn: t.nameEn,
      unit: t.unit,
      usesBalance: t.usesBalance,
      yearStart: year?.start ?? null,
      yearEnd: year?.end ?? null,
    };
    const breakdown: BalanceBreakdown = {
      opening: 0,
      accrued: 0,
      used: 0,
      adjusted: 0,
      carried: 0,
      expired: 0,
      encashed: 0,
      credited: 0,
    };
    if (!year) {
      out.push({ ...base, balance: 0, pending: 0, available: 0, breakdown, taken: 0 });
      continue;
    }
    if (!t.usesBalance) {
      const taken = await tx.leaveRequestDay.aggregate({
        where: {
          tenantId: ctx.tenantId,
          employeeId: emp.employeeId,
          leaveYearStart: day(year.start),
          request: { leaveTypeId: t.id, status: "approved" },
        },
        _sum: { amount: true },
      });
      out.push({
        ...base,
        balance: 0,
        pending: 0,
        available: 0,
        breakdown,
        taken: Number(taken._sum.amount ?? 0),
      });
      continue;
    }
    const sums = await tx.leaveLedgerEntry.groupBy({
      by: ["kind"],
      where: { tenantId: ctx.tenantId, employeeId: emp.employeeId, leaveTypeId: t.id, leaveYearStart: day(year.start) },
      _sum: { amount: true },
    });
    for (const s of sums) {
      const field = KIND_FIELD[s.kind]!;
      breakdown[field] = num(new Decimal(breakdown[field]).plus(new Decimal(String(s._sum.amount ?? 0))));
    }
    const rows = await readBalances(tx, ctx.tenantId, emp.employeeId, t.id);
    const policies = await loadPolicies(tx, ctx.tenantId, t.id);
    const projection = projectYear(emp, t.id, policies, rows, asOf);
    out.push({
      ...base,
      balance: num(projection?.balance ?? ZERO),
      pending: num(projection?.pending ?? ZERO),
      available: num(projection?.available ?? ZERO),
      breakdown,
      taken: 0,
    });
  }
  return out;
}

/** An employee's balances (their page, or the member's own when `employeeId` is null). */
export async function leaveBalances(
  db: DbClient,
  ctx: TenantContext,
  employeeId: string | null,
): Promise<LeaveBalanceView[]> {
  return inTenant(db, ctx, async (tx) => {
    const id = employeeId ?? selfLeaveEmployee(ctx, "self.leave.view");
    if (employeeId) await leaveReadable(tx, ctx, employeeId);
    const emp = await loadLeaveEmployee(tx, ctx.tenantId, id);
    if (!emp?.service) return [];
    return balancesOf(tx, ctx, emp, todayOf(ctx));
  });
}

/**
 * The balance projected to a date (D55), for the request form: what can be booked for leave
 * starting then. Null when the type has no balance.
 */
export async function projectedBalance(
  db: DbClient,
  ctx: TenantContext,
  input: { employeeId: string | null; leaveTypeId: string; date: string },
): Promise<{ yearStart: string; available: number; unposted: number } | null> {
  return inTenant(db, ctx, async (tx) => {
    const id = input.employeeId ?? selfLeaveEmployee(ctx, "self.leave.view");
    if (input.employeeId) await leaveReadable(tx, ctx, input.employeeId);
    const type = await tx.leaveType.findFirst({ where: { tenantId: ctx.tenantId, id: input.leaveTypeId } });
    if (!type) throw new DomainError("NOT_FOUND");
    if (!type.usesBalance) return null;
    const emp = await loadLeaveEmployee(tx, ctx.tenantId, id);
    if (!emp?.service) return null;
    const date = input.date < todayOf(ctx) ? todayOf(ctx) : input.date;
    const p = projectYear(
      emp,
      type.id,
      await loadPolicies(tx, ctx.tenantId, type.id),
      await readBalances(tx, ctx.tenantId, id, type.id),
      date,
    );
    return p ? { yearStart: p.yearStart, available: num(p.available), unposted: num(p.unposted) } : null;
  });
}

export type LedgerEntryView = {
  id: string;
  leaveYearStart: string;
  entryDate: string;
  kind: string;
  amount: number;
  sourceType: string | null;
  sourceId: string | null;
  note: string | null;
  createdAt: Date;
};

/** The ledger of one employee and type, newest first (the balance's history). */
export async function leaveLedger(
  db: DbClient,
  ctx: TenantContext,
  input: { employeeId: string | null; leaveTypeId: string },
): Promise<LedgerEntryView[]> {
  return inTenant(db, ctx, async (tx) => {
    const id = input.employeeId ?? selfLeaveEmployee(ctx, "self.leave.view");
    if (input.employeeId) await leaveReadable(tx, ctx, input.employeeId);
    const rows = await tx.leaveLedgerEntry.findMany({
      where: { tenantId: ctx.tenantId, employeeId: id, leaveTypeId: input.leaveTypeId },
      orderBy: [{ entryDate: "desc" }, { createdAt: "desc" }],
      take: 500,
    });
    return rows.map((r) => ({
      id: r.id,
      leaveYearStart: iso(r.leaveYearStart),
      entryDate: iso(r.entryDate),
      kind: r.kind,
      amount: Number(r.amount),
      sourceType: r.sourceType,
      sourceId: r.sourceId,
      note: r.note,
      createdAt: r.createdAt,
    }));
  });
}

/** A manual adjustment (MODULES I): plus or minus, with a reason, in the leave year of `date`. */
export async function adjustLeaveBalance(
  db: DbClient,
  ctx: TenantContext,
  input: BalanceAdjustInput,
): Promise<{ entryId: string }> {
  return inTenant(db, ctx, async (tx) => {
    await leaveManaged(tx, ctx, input.employeeId, "leave.balance.adjust");
    const date = input.date ?? todayOf(ctx);
    const type = await tx.leaveType.findFirst({ where: { tenantId: ctx.tenantId, id: input.leaveTypeId } });
    if (!type) throw new DomainError("NOT_FOUND");
    if (!type.usesBalance) throw new DomainError("BUSINESS_RULE", "errors.leave.noBalance");
    const emp = await loadLeaveEmployee(tx, ctx.tenantId, input.employeeId);
    const year = emp ? yearOf(emp, date) : null;
    if (!emp || !year) throw new DomainError("BUSINESS_RULE", "errors.leave.notEmployed");
    if (positionOn(emp, date)?.companyId !== type.companyId)
      throw new DomainError("VALIDATION", undefined, undefined, { leaveTypeId: ["errors.leave.typeUnavailable"] });
    const rows = await lockBalances(tx, ctx.tenantId, emp.employeeId, type.id, [year.start]);
    const row = rows.get(year.start)!;
    if (row.closed) throw new DomainError("BUSINESS_RULE", "errors.leave.yearClosed");
    const entryId = await postEntry(tx, ctx.tenantId, emp.employeeId, type.id, row, {
      kind: "adjustment",
      amount: new Decimal(input.amount),
      entryDate: date,
      sourceType: "manual",
      note: input.note,
      createdBy: ctx.userId,
    });
    await audit(tx, ctx, {
      action: "leave.balance_adjust",
      entityType: "employee",
      entityId: emp.employeeId,
      changes: { leaveType: type.code, yearStart: year.start, amount: input.amount, note: input.note },
    });
    return { entryId: entryId! };
  });
}

// --- Opening balances (MODULES I: opening-balance import) --------------------------------------

export const OPENING_COLUMNS = ["employee_number", "leave_type_code", "balance"] as const;
type OpeningColumn = (typeof OPENING_COLUMNS)[number];

export type OpeningIssue = { row: number; column: OpeningColumn | null; key: string };
export type OpeningSummary = {
  companyId: string;
  asOf: string;
  rows: number;
  errors: OpeningIssue[];
  truncated: boolean;
  created?: number;
};
const ERROR_CAP = 500;

function cellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "object" && !(value instanceof Date)) {
    if ("result" in value && value.result !== undefined) return cellText(value.result as ExcelJS.CellValue);
    if ("richText" in value) return value.richText.map((r) => r.text).join("");
    if ("text" in value) return String(value.text);
    return "";
  }
  return String(value).trim();
}

type OpeningRow = { row: number; cells: Partial<Record<OpeningColumn, string>> };

async function readOpening(bytes: Uint8Array): Promise<OpeningRow[]> {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  } catch {
    throw new DomainError("BUSINESS_RULE", "errors.import.unreadable");
  }
  const sheet = workbook.worksheets[0];
  if (!sheet) throw new DomainError("BUSINESS_RULE", "errors.import.unreadable");
  const header = new Map<number, OpeningColumn>();
  sheet.getRow(1).eachCell((cell, col) => {
    const key = cellText(cell.value).toLowerCase() as OpeningColumn;
    if ((OPENING_COLUMNS as readonly string[]).includes(key)) header.set(col, key);
  });
  const missing = OPENING_COLUMNS.filter((c) => ![...header.values()].includes(c));
  if (missing.length > 0)
    throw new DomainError("BUSINESS_RULE", "errors.import.missingColumns", { columns: missing.join(", ") });
  const rows: OpeningRow[] = [];
  for (let r = 2; r <= sheet.rowCount; r++) {
    const cells: OpeningRow["cells"] = {};
    let any = false;
    sheet.getRow(r).eachCell((cell, col) => {
      const key = header.get(col);
      const text = cellText(cell.value);
      if (key && text !== "") {
        cells[key] = text;
        any = true;
      }
    });
    if (any) rows.push({ row: r, cells });
    if (rows.length > IMPORT_MAX_ROWS)
      throw new DomainError("BUSINESS_RULE", "errors.import.tooManyRows", { max: IMPORT_MAX_ROWS });
  }
  if (rows.length === 0) throw new DomainError("BUSINESS_RULE", "errors.import.empty");
  return rows;
}

type PreparedOpening = { row: number; employeeId: string; leaveTypeId: string; code: string; amount: Decimal };

/**
 * Each row: an employee of the company, a leave type of the company that keeps a balance, and an
 * amount (days or hours, up to 4 decimals). One opening balance per employee, type and leave
 * year; and the system's accrual must not already be posted past `asOf`, or days would count
 * twice.
 */
async function validateOpening(
  tx: Tx,
  ctx: TenantContext,
  companyId: string,
  asOf: string,
  rows: readonly OpeningRow[],
): Promise<{ prepared: PreparedOpening[]; errors: OpeningIssue[] }> {
  const errors: OpeningIssue[] = [];
  const prepared: PreparedOpening[] = [];
  const types = await tx.leaveType.findMany({ where: { tenantId: ctx.tenantId, companyId } });
  const typeByCode = new Map(types.map((t) => [t.code.toUpperCase(), t]));
  const numbers = [...new Set(rows.map((r) => r.cells.employee_number ?? "").filter(Boolean))];
  const employees = await tx.employee.findMany({
    where: { tenantId: ctx.tenantId, employeeNumber: { in: numbers }, deletedAt: null },
    select: { id: true, employeeNumber: true },
  });
  const employeeByNumber = new Map(employees.map((e) => [e.employeeNumber, e.id]));
  const seen = new Set<string>();
  const cache = new Map<string, LeaveEmployee | null>();
  for (const r of rows) {
    const issue = (column: OpeningColumn | null, key: string) => errors.push({ row: r.row, column, key });
    const employeeId = employeeByNumber.get(r.cells.employee_number ?? "");
    if (!employeeId) {
      issue("employee_number", "errors.import.unknownEmployee");
      continue;
    }
    const type = typeByCode.get((r.cells.leave_type_code ?? "").toUpperCase());
    if (!type || !type.usesBalance) {
      issue("leave_type_code", "errors.leave.importType");
      continue;
    }
    const raw = (r.cells.balance ?? "").replace(",", ".");
    const amount = /^-?\d{1,4}(\.\d{1,4})?$/.test(raw) ? new Decimal(raw) : null;
    if (!amount || amount.abs().gt(366)) {
      issue("balance", "errors.leave.importAmount");
      continue;
    }
    if (!cache.has(employeeId)) cache.set(employeeId, await loadLeaveEmployee(tx, ctx.tenantId, employeeId));
    const emp = cache.get(employeeId)!;
    const year = emp ? yearOf(emp, asOf) : null;
    if (!emp || !year || positionOn(emp, asOf)?.companyId !== companyId) {
      issue("employee_number", "errors.leave.importNotEmployed");
      continue;
    }
    const key = `${employeeId}:${type.id}`;
    if (seen.has(key)) {
      issue("leave_type_code", "errors.leave.importDuplicate");
      continue;
    }
    seen.add(key);
    const existing = await tx.leaveLedgerEntry.count({
      where: { tenantId: ctx.tenantId, idempotencyKey: openingKey(employeeId, type.id, year.start) },
    });
    if (existing > 0) {
      issue("leave_type_code", "errors.leave.importExists");
      continue;
    }
    const rows = await readBalances(tx, ctx.tenantId, employeeId, type.id);
    if (rows.some((b) => b.accruedThrough !== null && b.accruedThrough >= asOf)) {
      issue("leave_type_code", "errors.leave.importAccrued");
      continue;
    }
    if (!amount.isZero()) prepared.push({ row: r.row, employeeId, leaveTypeId: type.id, code: type.code, amount });
  }
  return { prepared, errors };
}

const openingKey = (employeeId: string, leaveTypeId: string, yearStart: string) =>
  `opening:${employeeId}:${leaveTypeId}:${yearStart}`;

export async function requestOpeningUpload(
  db: DbClient,
  ctx: TenantContext,
  input: { fileName: string; contentType: typeof IMPORT_TYPE; size: number },
): Promise<{ fileId: string; uploadUrl: string }> {
  requirePermission(ctx, "leave.balance.adjust");
  const file = await inTenant(db, ctx, (tx) =>
    createPendingFile(tx, ctx, {
      area: "imports",
      purpose: "leave_import",
      fileName: input.fileName,
      contentType: input.contentType,
      size: input.size,
    }),
  );
  return { fileId: file.id, uploadUrl: await presignUpload(file, input.contentType, input.size) };
}

/** Confirms the upload and runs the dry run; the batch records the result. */
export async function validateOpeningImport(
  db: DbClient,
  ctx: TenantContext,
  input: { fileId: string; companyId: string; asOf: string },
): Promise<{ batchId: string; summary: OpeningSummary }> {
  requirePermission(ctx, "leave.balance.adjust", companyTarget(input.companyId));
  await inTenant(db, ctx, (tx) => findCompany(tx, ctx.tenantId, input.companyId));
  const file = await verifyPendingFile(db, ctx, {
    fileId: input.fileId,
    purpose: "leave_import",
    maxBytes: IMPORT_MAX_BYTES,
  });
  const rows = await readOpening(await storage().read(file.storageKey));
  return inTenant(db, ctx, async (tx) => {
    await activateFile(tx, ctx, file.id);
    const { errors } = await validateOpening(tx, ctx, input.companyId, input.asOf, rows);
    const summary: OpeningSummary = {
      companyId: input.companyId,
      asOf: input.asOf,
      rows: rows.length,
      errors: errors.slice(0, ERROR_CAP),
      truncated: errors.length > ERROR_CAP,
    };
    const batch = await tx.importBatch.create({
      data: {
        tenantId: ctx.tenantId,
        kind: "leave_opening",
        fileId: file.id,
        status: errors.length > 0 ? "failed" : "validated",
        summary: summary as unknown as Prisma.InputJsonValue,
        createdBy: ctx.userId,
      },
      select: { id: true },
    });
    await audit(tx, ctx, {
      action: "leave_opening.validate",
      entityType: "import_batch",
      entityId: batch.id,
      changes: { rows: rows.length, errors: errors.length, asOf: input.asOf },
    });
    return { batchId: batch.id, summary };
  });
}

/**
 * Writes every opening balance of a validated batch in one transaction, or none. Accrual then
 * runs from `asOf` (the balance rows record it as posted through the day before).
 */
export async function commitOpeningImport(
  db: DbClient,
  ctx: TenantContext,
  batchId: string,
): Promise<{ created: number }> {
  requirePermission(ctx, "leave.balance.adjust");
  const batch = await inTenant(db, ctx, (tx) =>
    tx.importBatch.findFirst({
      where: { tenantId: ctx.tenantId, id: batchId, kind: "leave_opening", createdBy: ctx.userId },
      include: { file: { select: { storageKey: true } } },
    }),
  );
  if (!batch) throw new DomainError("NOT_FOUND");
  if (batch.status !== "validated") throw new DomainError("BUSINESS_RULE", "errors.import.notValidated");
  const summary = batch.summary as unknown as OpeningSummary;
  requirePermission(ctx, "leave.balance.adjust", companyTarget(summary.companyId));
  const rows = await readOpening(await storage().read(batch.file.storageKey));
  const outcome = await inTenant(db, ctx, async (tx) => {
    await tx.$queryRaw`SELECT id FROM import_batch WHERE id = ${batch.id}::uuid FOR UPDATE`;
    const fresh = await tx.importBatch.findUniqueOrThrow({ where: { id: batch.id }, select: { status: true } });
    if (fresh.status !== "validated") throw new DomainError("BUSINESS_RULE", "errors.import.notValidated");
    const { prepared, errors } = await validateOpening(tx, ctx, summary.companyId, summary.asOf, rows);
    if (errors.length > 0) return { ok: false as const, errors };
    const before = addDays(summary.asOf, -1);
    for (const p of prepared) {
      const emp = (await loadLeaveEmployee(tx, ctx.tenantId, p.employeeId))!;
      const year = yearOf(emp, summary.asOf)!;
      const prevYear = before >= emp.service!.hireDate ? yearOf(emp, before) : null;
      const locked = await lockBalances(tx, ctx.tenantId, p.employeeId, p.leaveTypeId, [
        year.start,
        ...(prevYear ? [prevYear.start] : []),
      ]);
      await postEntry(tx, ctx.tenantId, p.employeeId, p.leaveTypeId, locked.get(year.start)!, {
        kind: "opening",
        amount: p.amount,
        entryDate: summary.asOf,
        sourceType: "import_batch",
        sourceId: batch.id,
        idempotencyKey: openingKey(p.employeeId, p.leaveTypeId, year.start),
        createdBy: ctx.userId,
      });
      if (prevYear) {
        await tx.leaveBalance.update({
          where: { id: locked.get(prevYear.start)!.id },
          data: { accruedThrough: day(before), version: { increment: 1 } },
        });
      }
    }
    await tx.importBatch.update({
      where: { id: batch.id },
      data: {
        status: "committed",
        committedAt: ctx.now(),
        summary: { ...summary, created: prepared.length } as unknown as Prisma.InputJsonValue,
      },
    });
    await audit(tx, ctx, {
      action: "leave_opening.commit",
      entityType: "import_batch",
      entityId: batch.id,
      changes: { created: prepared.length, companyId: summary.companyId, asOf: summary.asOf },
    });
    return { ok: true as const, created: prepared.length };
  });
  if (!outcome.ok) {
    await inTenant(db, ctx, (tx) =>
      tx.importBatch.update({
        where: { id: batch.id },
        data: {
          status: "failed",
          summary: {
            ...summary,
            errors: outcome.errors.slice(0, ERROR_CAP),
            truncated: outcome.errors.length > ERROR_CAP,
          } as unknown as Prisma.InputJsonValue,
        },
      }),
    );
    throw new DomainError("BUSINESS_RULE", "errors.import.changedSinceValidation");
  }
  return { created: outcome.created };
}

export async function getOpeningBatch(db: DbClient, ctx: TenantContext, batchId: string) {
  requirePermission(ctx, "leave.balance.adjust");
  return inTenant(db, ctx, async (tx) => {
    const batch = await tx.importBatch.findFirst({
      where: { tenantId: ctx.tenantId, id: batchId, kind: "leave_opening", createdBy: ctx.userId },
      include: { file: { select: { originalName: true } } },
    });
    if (!batch) throw new DomainError("NOT_FOUND");
    return {
      id: batch.id,
      status: batch.status,
      fileName: batch.file.originalName,
      summary: batch.summary as unknown as OpeningSummary,
      createdAt: batch.createdAt,
      committedAt: batch.committedAt,
    };
  });
}

/** The Excel template: the three column keys, and a short bilingual guide. */
export async function openingTemplate(ctx: TenantContext): Promise<Uint8Array> {
  requirePermission(ctx, "leave.balance.adjust");
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("opening_balances");
  sheet.addRow([...OPENING_COLUMNS]);
  sheet.getRow(1).font = { bold: true };
  sheet.columns.forEach((c) => {
    c.width = 22;
    c.numFmt = "@";
  });
  const help = workbook.addWorksheet("guide");
  help.addRow(["column", "English", "العربية"]);
  help.getRow(1).font = { bold: true };
  help.addRow(["employee_number", "The employee's number", "رقم الموظف"]);
  help.addRow(["leave_type_code", "A leave type with a balance (ANNUAL, COMP…)", "نوع إجازة له رصيد (ANNUAL، COMP…)"]);
  help.addRow([
    "balance",
    "Days (hours for compensatory leave) at the start of the import date; up to 4 decimals",
    "الأيام (أو الساعات للإجازة التعويضية) في بداية تاريخ الاستيراد؛ حتى 4 خانات عشرية",
  ]);
  help.columns.forEach((c) => {
    c.width = 40;
  });
  return new Uint8Array(await workbook.xlsx.writeBuffer());
}
