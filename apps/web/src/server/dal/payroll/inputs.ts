import "server-only";
import { Decimal } from "@dmhr/business-logic";
import type { DbClient, Prisma, Tx } from "@dmhr/database";
import { IMPORT_MAX_BYTES, IMPORT_MAX_ROWS, type IMPORT_TYPE, type PayrollInputCreate } from "@dmhr/validation";
import ExcelJS from "exceljs";
import { audit } from "../../audit";
import { type TenantContext, inTenant, requirePermission } from "../../context";
import { DomainError } from "../../result";
import { storage } from "../../storage";
import { activateFile, createPendingFile, presignUpload, verifyPendingFile } from "../files";
import { companyTarget, findCompany } from "../organization/scope";
import { assertPeriodOpen, markRunsStale, periodBounds, periodRecord } from "./runs";

/**
 * Variable inputs (MODULES J): bonuses, commissions and one-off deductions for a period, entered
 * by hand or imported from Excel. An input on an off-cycle run is paid by that run only. Inputs
 * close with the period: once its regular run is approved, they can't be added or removed (the
 * database refuses it too).
 */

export type InputRow = {
  id: string;
  employeeId: string;
  employeeNumber: string;
  nameAr: string;
  nameEn: string;
  componentId: string;
  componentCode: string;
  componentNameAr: string;
  componentNameEn: string;
  kind: "earning" | "deduction";
  amount: string;
  note: string | null;
  source: "manual" | "import";
  runId: string | null;
  createdAt: Date;
};

export async function listInputs(
  db: DbClient,
  ctx: TenantContext,
  query: { companyId: string; period: string; runId?: string | null },
): Promise<InputRow[]> {
  requirePermission(ctx, "payroll.view", companyTarget(query.companyId));
  return inTenant(db, ctx, async (tx) => {
    const b = periodBounds(query.period);
    const period = await tx.payrollPeriod.findFirst({
      where: { tenantId: ctx.tenantId, companyId: query.companyId, year: b.year, month: b.month },
    });
    if (!period) return [];
    const rows = await tx.payrollInput.findMany({
      where: { tenantId: ctx.tenantId, periodId: period.id, runId: query.runId ?? null },
      orderBy: { createdAt: "desc" },
      take: 2000,
    });
    const [employees, components] = await Promise.all([
      tx.employee.findMany({
        where: { tenantId: ctx.tenantId, id: { in: [...new Set(rows.map((r) => r.employeeId))] } },
        select: {
          id: true,
          employeeNumber: true,
          firstNameAr: true,
          familyNameAr: true,
          firstNameEn: true,
          familyNameEn: true,
        },
      }),
      tx.salaryComponent.findMany({ where: { tenantId: ctx.tenantId, companyId: query.companyId } }),
    ]);
    const emp = new Map(employees.map((e) => [e.id, e]));
    const comp = new Map(components.map((c) => [c.id, c]));
    return rows.map((r) => {
      const e = emp.get(r.employeeId);
      const c = comp.get(r.componentId);
      return {
        id: r.id,
        employeeId: r.employeeId,
        employeeNumber: e?.employeeNumber ?? "",
        nameAr: e ? `${e.firstNameAr} ${e.familyNameAr}` : "",
        nameEn: e ? `${e.firstNameEn} ${e.familyNameEn}` : "",
        componentId: r.componentId,
        componentCode: c?.code ?? "",
        componentNameAr: c?.nameAr ?? "",
        componentNameEn: c?.nameEn ?? "",
        kind: c?.kind ?? "earning",
        amount: new Decimal(r.amount.toString()).toFixed(2),
        note: r.note,
        source: r.source,
        runId: r.runId,
        createdAt: r.createdAt,
      };
    });
  });
}

/** Employees who worked for the company on a day of the period. */
async function employedInCompany(tx: Tx, ctx: TenantContext, companyId: string, period: string, ids: string[]) {
  const b = periodBounds(period);
  const rows = await tx.employmentRecord.findMany({
    where: {
      tenantId: ctx.tenantId,
      companyId,
      employeeId: { in: ids },
      effectiveFrom: { lte: new Date(`${b.end}T00:00:00Z`) },
      OR: [{ effectiveTo: null }, { effectiveTo: { gt: new Date(`${b.start}T00:00:00Z`) } }],
    },
    select: { employeeId: true },
    distinct: ["employeeId"],
  });
  return new Set(rows.map((r) => r.employeeId));
}

/** An off-cycle run of the company and period that is still open for inputs. */
async function openOffCycle(tx: Tx, ctx: TenantContext, runId: string, companyId: string, periodId: string) {
  const run = await tx.payrollRun.findFirst({ where: { tenantId: ctx.tenantId, id: runId } });
  if (!run || run.type !== "off_cycle" || run.companyId !== companyId || run.periodId !== periodId)
    throw new DomainError("NOT_FOUND");
  if (!["draft", "calculated", "stale"].includes(run.status))
    throw new DomainError("BUSINESS_RULE", "errors.payroll.runClosed");
  return run;
}

export async function createInput(
  db: DbClient,
  ctx: TenantContext,
  input: PayrollInputCreate,
): Promise<{ id: string }> {
  requirePermission(ctx, "payroll.input.manage", companyTarget(input.companyId));
  return inTenant(db, ctx, async (tx) => {
    await findCompany(tx, ctx.tenantId, input.companyId);
    const period = await periodRecord(tx, ctx, input.companyId, input.period);
    if (input.runId) await openOffCycle(tx, ctx, input.runId, input.companyId, period.id);
    else await assertPeriodOpen(tx, ctx, input.companyId, input.period);
    const component = await tx.salaryComponent.findFirst({
      where: {
        tenantId: ctx.tenantId,
        companyId: input.companyId,
        id: input.componentId,
        nature: "variable",
        active: true,
      },
    });
    if (!component)
      throw new DomainError("VALIDATION", undefined, undefined, { componentId: ["errors.payroll.variableComponent"] });
    if (!(await employedInCompany(tx, ctx, input.companyId, input.period, [input.employeeId])).has(input.employeeId))
      throw new DomainError("VALIDATION", undefined, undefined, { employeeId: ["errors.payroll.notInCompany"] });
    const row = await tx.payrollInput.create({
      data: {
        tenantId: ctx.tenantId,
        periodId: period.id,
        companyId: input.companyId,
        employeeId: input.employeeId,
        componentId: component.id,
        runId: input.runId ?? null,
        amount: String(input.amount),
        note: input.note ?? null,
        createdBy: ctx.userId,
      },
      select: { id: true },
    });
    await markRunsStale(tx, ctx, input.companyId, [period.id]);
    await audit(tx, ctx, {
      action: "payroll_input.create",
      entityType: "payroll_input",
      entityId: row.id,
      changes: {
        employeeId: input.employeeId,
        componentId: component.id,
        period: input.period,
        amount: input.amount,
        runId: input.runId ?? null,
      },
    });
    return row;
  });
}

export async function deleteInput(db: DbClient, ctx: TenantContext, inputId: string): Promise<void> {
  requirePermission(ctx, "payroll.input.manage");
  await inTenant(db, ctx, async (tx) => {
    const row = await tx.payrollInput.findFirst({
      where: { tenantId: ctx.tenantId, id: inputId },
      include: { period: true },
    });
    if (!row) throw new DomainError("NOT_FOUND");
    requirePermission(ctx, "payroll.input.manage", companyTarget(row.companyId));
    const period = `${row.period.year}-${String(row.period.month).padStart(2, "0")}`;
    if (row.runId) await openOffCycle(tx, ctx, row.runId, row.companyId, row.periodId);
    else await assertPeriodOpen(tx, ctx, row.companyId, period);
    await tx.payrollInput.delete({ where: { id: row.id } });
    await markRunsStale(tx, ctx, row.companyId, [row.periodId]);
    await audit(tx, ctx, {
      action: "payroll_input.delete",
      entityType: "payroll_input",
      entityId: row.id,
      changes: { employeeId: row.employeeId, componentId: row.componentId, period, amount: row.amount.toString() },
    });
  });
}

// --- Excel import ----------------------------------------------------------------------------------

export const INPUT_COLUMNS = ["employee_number", "component_code", "amount", "note"] as const;
type InputColumn = (typeof INPUT_COLUMNS)[number];
const REQUIRED: InputColumn[] = ["employee_number", "component_code", "amount"];
const ERROR_CAP = 500;

export type InputIssue = { row: number; column: InputColumn | null; key: string };
export type InputImportSummary = {
  companyId: string;
  period: string;
  rows: number;
  errors: InputIssue[];
  truncated: boolean;
  created?: number;
};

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

type SheetRow = { row: number; cells: Partial<Record<InputColumn, string>> };

async function readInputs(bytes: Uint8Array): Promise<SheetRow[]> {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  } catch {
    throw new DomainError("BUSINESS_RULE", "errors.import.unreadable");
  }
  const sheet = workbook.worksheets[0];
  if (!sheet) throw new DomainError("BUSINESS_RULE", "errors.import.unreadable");
  const header = new Map<number, InputColumn>();
  sheet.getRow(1).eachCell((cell, col) => {
    const key = cellText(cell.value).toLowerCase() as InputColumn;
    if ((INPUT_COLUMNS as readonly string[]).includes(key)) header.set(col, key);
  });
  const missing = REQUIRED.filter((c) => ![...header.values()].includes(c));
  if (missing.length > 0)
    throw new DomainError("BUSINESS_RULE", "errors.import.missingColumns", { columns: missing.join(", ") });
  const rows: SheetRow[] = [];
  for (let r = 2; r <= sheet.rowCount; r++) {
    const cells: SheetRow["cells"] = {};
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

type Prepared = { employeeId: string; componentId: string; amount: string; note: string | null };

async function validateRows(tx: Tx, ctx: TenantContext, companyId: string, period: string, rows: readonly SheetRow[]) {
  const errors: InputIssue[] = [];
  const prepared: Prepared[] = [];
  const components = await tx.salaryComponent.findMany({
    where: { tenantId: ctx.tenantId, companyId, nature: "variable", active: true },
  });
  const byCode = new Map(components.map((c) => [c.code.toUpperCase(), c]));
  const numbers = [...new Set(rows.map((r) => r.cells.employee_number ?? "").filter(Boolean))];
  const employees = await tx.employee.findMany({
    where: { tenantId: ctx.tenantId, employeeNumber: { in: numbers }, deletedAt: null },
    select: { id: true, employeeNumber: true },
  });
  const byNumber = new Map(employees.map((e) => [e.employeeNumber, e.id]));
  const employed = await employedInCompany(
    tx,
    ctx,
    companyId,
    period,
    employees.map((e) => e.id),
  );
  for (const r of rows) {
    const issue = (column: InputColumn | null, key: string) => errors.push({ row: r.row, column, key });
    const employeeId = byNumber.get(r.cells.employee_number ?? "");
    if (!employeeId) {
      issue("employee_number", "errors.import.unknownEmployee");
      continue;
    }
    if (!employed.has(employeeId)) {
      issue("employee_number", "errors.payroll.notInCompany");
      continue;
    }
    const component = byCode.get((r.cells.component_code ?? "").toUpperCase());
    if (!component) {
      issue("component_code", "errors.payroll.variableComponent");
      continue;
    }
    const raw = (r.cells.amount ?? "").replace(/,/g, "");
    if (!/^\d{1,8}(\.\d{1,2})?$/.test(raw) || new Decimal(raw).lte(0)) {
      issue("amount", "errors.validation.money");
      continue;
    }
    const note = r.cells.note ? r.cells.note.slice(0, 500) : null;
    prepared.push({ employeeId, componentId: component.id, amount: raw, note });
  }
  return { prepared, errors };
}

export async function requestInputUpload(
  db: DbClient,
  ctx: TenantContext,
  input: { fileName: string; contentType: typeof IMPORT_TYPE; size: number },
): Promise<{ fileId: string; uploadUrl: string }> {
  requirePermission(ctx, "payroll.input.manage");
  const file = await inTenant(db, ctx, (tx) =>
    createPendingFile(tx, ctx, {
      area: "imports",
      purpose: "payroll_import",
      fileName: input.fileName,
      contentType: input.contentType,
      size: input.size,
    }),
  );
  return { fileId: file.id, uploadUrl: await presignUpload(file, input.contentType, input.size) };
}

/** Confirms the upload and runs the dry run; nothing is written but the batch. */
export async function validateInputImport(
  db: DbClient,
  ctx: TenantContext,
  input: { fileId: string; companyId: string; period: string },
): Promise<{ batchId: string; summary: InputImportSummary }> {
  requirePermission(ctx, "payroll.input.manage", companyTarget(input.companyId));
  await inTenant(db, ctx, async (tx) => {
    await findCompany(tx, ctx.tenantId, input.companyId);
    await assertPeriodOpen(tx, ctx, input.companyId, input.period);
  });
  const file = await verifyPendingFile(db, ctx, {
    fileId: input.fileId,
    purpose: "payroll_import",
    maxBytes: IMPORT_MAX_BYTES,
  });
  const rows = await readInputs(await storage().read(file.storageKey));
  return inTenant(db, ctx, async (tx) => {
    await activateFile(tx, ctx, file.id);
    const { errors } = await validateRows(tx, ctx, input.companyId, input.period, rows);
    const summary: InputImportSummary = {
      companyId: input.companyId,
      period: input.period,
      rows: rows.length,
      errors: errors.slice(0, ERROR_CAP),
      truncated: errors.length > ERROR_CAP,
    };
    const batch = await tx.importBatch.create({
      data: {
        tenantId: ctx.tenantId,
        kind: "payroll_inputs",
        fileId: file.id,
        status: errors.length > 0 ? "failed" : "validated",
        summary: summary as unknown as Prisma.InputJsonValue,
        createdBy: ctx.userId,
      },
      select: { id: true },
    });
    await audit(tx, ctx, {
      action: "payroll_inputs.validate",
      entityType: "import_batch",
      entityId: batch.id,
      changes: { rows: rows.length, errors: errors.length, period: input.period },
    });
    return { batchId: batch.id, summary };
  });
}

/** Writes every input of a validated batch in one transaction, or none. */
export async function commitInputImport(
  db: DbClient,
  ctx: TenantContext,
  batchId: string,
): Promise<{ created: number }> {
  requirePermission(ctx, "payroll.input.manage");
  const batch = await inTenant(db, ctx, (tx) =>
    tx.importBatch.findFirst({
      where: { tenantId: ctx.tenantId, id: batchId, kind: "payroll_inputs", createdBy: ctx.userId },
      include: { file: { select: { storageKey: true } } },
    }),
  );
  if (!batch) throw new DomainError("NOT_FOUND");
  if (batch.status !== "validated") throw new DomainError("BUSINESS_RULE", "errors.import.notValidated");
  const summary = batch.summary as unknown as InputImportSummary;
  requirePermission(ctx, "payroll.input.manage", companyTarget(summary.companyId));
  const rows = await readInputs(await storage().read(batch.file.storageKey));
  const outcome = await inTenant(db, ctx, async (tx) => {
    await tx.$queryRaw`SELECT id FROM import_batch WHERE id = ${batch.id}::uuid FOR UPDATE`;
    const fresh = await tx.importBatch.findUniqueOrThrow({ where: { id: batch.id }, select: { status: true } });
    if (fresh.status !== "validated") throw new DomainError("BUSINESS_RULE", "errors.import.notValidated");
    await assertPeriodOpen(tx, ctx, summary.companyId, summary.period);
    const { prepared, errors } = await validateRows(tx, ctx, summary.companyId, summary.period, rows);
    if (errors.length > 0) return { ok: false as const, errors };
    const period = await periodRecord(tx, ctx, summary.companyId, summary.period);
    await tx.payrollInput.createMany({
      data: prepared.map((p) => ({
        tenantId: ctx.tenantId,
        periodId: period.id,
        companyId: summary.companyId,
        employeeId: p.employeeId,
        componentId: p.componentId,
        amount: p.amount,
        note: p.note,
        source: "import" as const,
        importBatchId: batch.id,
        createdBy: ctx.userId,
      })),
    });
    await markRunsStale(tx, ctx, summary.companyId, [period.id]);
    await tx.importBatch.update({
      where: { id: batch.id },
      data: {
        status: "committed",
        committedAt: ctx.now(),
        summary: { ...summary, created: prepared.length } as unknown as Prisma.InputJsonValue,
      },
    });
    await audit(tx, ctx, {
      action: "payroll_inputs.commit",
      entityType: "import_batch",
      entityId: batch.id,
      changes: { created: prepared.length, companyId: summary.companyId, period: summary.period },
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

/** The Excel template: the column keys, and a short bilingual guide. */
export async function inputTemplate(ctx: TenantContext): Promise<Uint8Array> {
  requirePermission(ctx, "payroll.input.manage");
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("payroll_inputs");
  sheet.addRow([...INPUT_COLUMNS]);
  sheet.getRow(1).font = { bold: true };
  sheet.columns.forEach((c) => {
    c.width = 22;
    c.numFmt = "@";
  });
  const help = workbook.addWorksheet("guide");
  help.addRow(["column", "English", "العربية"]);
  help.getRow(1).font = { bold: true };
  help.addRow(["employee_number", "The employee's number", "رقم الموظف"]);
  help.addRow(["component_code", "A variable component (BONUS, COMMISSION…)", "بند متغير (BONUS، COMMISSION…)"]);
  help.addRow(["amount", "Amount in SAR, up to 2 decimals", "المبلغ بالريال، حتى خانتين عشريتين"]);
  help.addRow(["note", "Optional", "اختياري"]);
  help.columns.forEach((c) => {
    c.width = 40;
  });
  return new Uint8Array(await workbook.xlsx.writeBuffer());
}

/** The add-input form's choices: the company's employees in the period and its variable components. */
export async function inputOptions(db: DbClient, ctx: TenantContext, companyId: string, period: string) {
  requirePermission(ctx, "payroll.input.manage", companyTarget(companyId));
  return inTenant(db, ctx, async (tx) => {
    const b = periodBounds(period);
    const records = await tx.employmentRecord.findMany({
      where: {
        tenantId: ctx.tenantId,
        companyId,
        effectiveFrom: { lte: new Date(`${b.end}T00:00:00Z`) },
        OR: [{ effectiveTo: null }, { effectiveTo: { gt: new Date(`${b.start}T00:00:00Z`) } }],
      },
      select: { employeeId: true },
      distinct: ["employeeId"],
      take: 5000,
    });
    const [employees, components] = await Promise.all([
      tx.employee.findMany({
        where: { tenantId: ctx.tenantId, id: { in: records.map((r) => r.employeeId) }, deletedAt: null },
        select: {
          id: true,
          employeeNumber: true,
          firstNameAr: true,
          familyNameAr: true,
          firstNameEn: true,
          familyNameEn: true,
        },
        orderBy: { employeeNumber: "asc" },
      }),
      tx.salaryComponent.findMany({
        where: { tenantId: ctx.tenantId, companyId, nature: "variable", active: true },
        orderBy: { payslipOrder: "asc" },
      }),
    ]);
    return {
      employees: employees.map((e) => ({
        id: e.id,
        number: e.employeeNumber,
        nameAr: `${e.firstNameAr} ${e.familyNameAr}`,
        nameEn: `${e.firstNameEn} ${e.familyNameEn}`,
      })),
      components: components.map((c) => ({ id: c.id, code: c.code, nameAr: c.nameAr, nameEn: c.nameEn, kind: c.kind })),
    };
  });
}
