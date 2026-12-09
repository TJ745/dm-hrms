import "server-only";
import { probationEnd, statusOn } from "@dmhr/business-logic";
import { type DbClient, type Prisma, type Tx, uuidv7 } from "@dmhr/database";
import { can } from "@dmhr/permissions";
import { IMPORT_MAX_BYTES, IMPORT_MAX_ROWS, type IMPORT_TYPE, bankAccountInput, hireInput } from "@dmhr/validation";
import ExcelJS from "exceljs";
import { audit } from "../../audit";
import { type TenantContext, allows, inTenant, requirePermission } from "../../context";
import { DomainError } from "../../result";
import { storage } from "../../storage";
import { activateFile, createPendingFile, presignUpload, verifyPendingFile } from "../files";
import { allocateEmployeeNumbers } from "../organization/companies";
import { findCompany } from "../organization/scope";
import { day, todayOf } from "./access";
import { assertEmployeeCapacity, lockReporting } from "./employees";
import { CONTRACT_PRESET, mirrorCategories } from "./identity-documents";

/**
 * Bulk import of employees from the Excel template (MODULES E). Uploading validates the whole
 * file (a dry run) and records every error by row; committing validates it again and creates
 * every employee in one transaction, or nothing (AC3). One company per file; branches,
 * departments and the rest are given by their codes.
 */

export const IMPORT_COLUMNS = [
  "employee_number",
  "first_name_ar",
  "father_name_ar",
  "grandfather_name_ar",
  "family_name_ar",
  "first_name_en",
  "father_name_en",
  "grandfather_name_en",
  "family_name_en",
  "gender",
  "birth_date",
  "nationality",
  "marital_status",
  "work_email",
  "personal_email",
  "mobile",
  "hire_date",
  "branch_code",
  "department_code",
  "position_code",
  "designation_code",
  "grade_code",
  "category_code",
  "employment_type",
  "manager_employee_number",
  "contract_type",
  "contract_end_date",
  "probation_days",
  "notice_days_employee",
  "notice_days_employer",
  "identity_type",
  "identity_number",
  "identity_expiry",
  "iban",
  "bank_name",
] as const;
export type ImportColumn = (typeof IMPORT_COLUMNS)[number];
export const REQUIRED_COLUMNS: readonly ImportColumn[] = [
  "first_name_ar",
  "family_name_ar",
  "first_name_en",
  "family_name_en",
  "gender",
  "nationality",
  "hire_date",
  "branch_code",
  "department_code",
];

/** Where each validated field comes from, so a Zod issue points at its column. */
const FIELD_COLUMN: Record<string, ImportColumn> = {
  firstNameAr: "first_name_ar",
  fatherNameAr: "father_name_ar",
  grandfatherNameAr: "grandfather_name_ar",
  familyNameAr: "family_name_ar",
  firstNameEn: "first_name_en",
  fatherNameEn: "father_name_en",
  grandfatherNameEn: "grandfather_name_en",
  familyNameEn: "family_name_en",
  gender: "gender",
  birthDate: "birth_date",
  nationality: "nationality",
  maritalStatus: "marital_status",
  workEmail: "work_email",
  personalEmail: "personal_email",
  mobile: "mobile",
  hireDate: "hire_date",
  employmentType: "employment_type",
  contractType: "contract_type",
  contractEndDate: "contract_end_date",
  probationDays: "probation_days",
  noticeDaysEmployee: "notice_days_employee",
  noticeDaysEmployer: "notice_days_employer",
  identityType: "identity_type",
  identityNumber: "identity_number",
  expiryDate: "identity_expiry",
  iban: "iban",
  bankName: "bank_name",
};

export type ImportIssue = { row: number; column: ImportColumn | null; key: string };
export type ImportSummary = {
  companyId: string;
  rows: number;
  errors: ImportIssue[];
  /** More errors than kept: the first ERROR_CAP are listed. */
  truncated: boolean;
  created?: number;
};
const ERROR_CAP = 500;

// ---------------------------------------------------------------------------------------
// Reading the workbook
// ---------------------------------------------------------------------------------------

type RawRow = { row: number; cells: Partial<Record<ImportColumn, string>> };

function cellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === "object") {
    if ("result" in value && value.result !== undefined) return cellText(value.result as ExcelJS.CellValue);
    if ("richText" in value) return value.richText.map((r) => r.text).join("");
    if ("text" in value) return String(value.text);
    return "";
  }
  return String(value).trim();
}

/** The first sheet: row 1 holds the column keys, data starts on row 2. Empty rows are skipped. */
async function readRows(bytes: Uint8Array): Promise<RawRow[]> {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  } catch {
    throw new DomainError("BUSINESS_RULE", "errors.import.unreadable");
  }
  const sheet = workbook.worksheets[0];
  if (!sheet) throw new DomainError("BUSINESS_RULE", "errors.import.unreadable");
  const header = new Map<number, ImportColumn>();
  sheet.getRow(1).eachCell((cell, col) => {
    const key = cellText(cell.value).toLowerCase() as ImportColumn;
    if ((IMPORT_COLUMNS as readonly string[]).includes(key)) header.set(col, key);
  });
  const missing = REQUIRED_COLUMNS.filter((c) => ![...header.values()].includes(c));
  if (missing.length > 0)
    throw new DomainError("BUSINESS_RULE", "errors.import.missingColumns", { columns: missing.join(", ") });
  const rows: RawRow[] = [];
  for (let r = 2; r <= sheet.rowCount; r++) {
    const cells: RawRow["cells"] = {};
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
    if (rows.length > IMPORT_MAX_ROWS) {
      throw new DomainError("BUSINESS_RULE", "errors.import.tooManyRows", { max: IMPORT_MAX_ROWS });
    }
  }
  if (rows.length === 0) throw new DomainError("BUSINESS_RULE", "errors.import.empty");
  return rows;
}

// ---------------------------------------------------------------------------------------
// Validation (dry run and commit share it)
// ---------------------------------------------------------------------------------------

type Prepared = {
  row: number;
  employeeId: string;
  employeeNumber: string | null;
  managerNumber: string | null;
  hire: ReturnType<typeof hireInput.parse>;
  bank: { iban: string; bankName: string } | null;
};

async function validateRows(
  tx: Tx,
  ctx: TenantContext,
  companyId: string,
  rows: RawRow[],
): Promise<{ prepared: Prepared[]; errors: ImportIssue[] }> {
  const t = ctx.tenantId;
  const company = await findCompany(tx, t, companyId);
  if (!company.active) throw new DomainError("BUSINESS_RULE", "errors.company.inactive");
  const scoped = { tenantId: t, companyId, active: true };
  const codeMap = <R extends { id: string; code: string }>(list: R[]) =>
    new Map(list.map((r) => [r.code.toUpperCase(), r]));
  const branches = codeMap(await tx.branch.findMany({ where: scoped, select: { id: true, code: true } }));
  const departmentRows = await tx.department.findMany({
    where: scoped,
    select: { id: true, code: true, parentId: true },
  });
  const departments = codeMap(departmentRows);
  const positions = codeMap(
    await tx.position.findMany({
      where: scoped,
      select: { id: true, code: true, departmentId: true, designationId: true },
    }),
  );
  const designations = codeMap(await tx.designation.findMany({ where: scoped, select: { id: true, code: true } }));
  const grades = codeMap(await tx.grade.findMany({ where: scoped, select: { id: true, code: true } }));
  const categories = codeMap(await tx.employeeCategory.findMany({ where: scoped, select: { id: true, code: true } }));
  const parentOf = new Map(departmentRows.map((d) => [d.id, d.parentId]));
  const pathOf = (id: string) => {
    const path: string[] = [];
    for (let at: string | null | undefined = id; at && path.length < 200; at = parentOf.get(at)) path.push(at);
    return path;
  };
  const mayIdentity = allows(ctx, "employee.identity.manage");
  const mayBank = allows(ctx, "employee.bank.manage");

  const errors: ImportIssue[] = [];
  const add = (row: number, column: ImportColumn | null, key: string) => errors.push({ row, column, key });
  const prepared: Prepared[] = [];
  const numbersInFile = new Map<string, number>();
  const idsInFile = new Map<string, number>();

  for (const { row, cells } of rows) {
    const code = (c: ImportColumn) => cells[c]?.toUpperCase() ?? null;
    const lookup = <R>(map: Map<string, R>, c: ImportColumn): R | null | undefined => {
      const v = code(c);
      if (!v) return null;
      const found = map.get(v);
      if (!found) add(row, c, "errors.import.unknownCode");
      return found;
    };
    const branch = lookup(branches, "branch_code");
    const department = lookup(departments, "department_code");
    const position = lookup(positions, "position_code");
    const designation = lookup(designations, "designation_code");
    const grade = lookup(grades, "grade_code");
    const category = lookup(categories, "category_code");
    if (position && department && position.departmentId !== department.id)
      add(row, "position_code", "errors.import.positionDepartment");

    const parsed = hireInput.safeParse({
      firstNameAr: cells.first_name_ar,
      fatherNameAr: cells.father_name_ar,
      grandfatherNameAr: cells.grandfather_name_ar,
      familyNameAr: cells.family_name_ar,
      firstNameEn: cells.first_name_en,
      fatherNameEn: cells.father_name_en,
      grandfatherNameEn: cells.grandfather_name_en,
      familyNameEn: cells.family_name_en,
      gender: cells.gender?.toLowerCase(),
      birthDate: cells.birth_date,
      nationality: cells.nationality,
      maritalStatus: cells.marital_status?.toLowerCase(),
      workEmail: cells.work_email,
      personalEmail: cells.personal_email,
      mobile: cells.mobile,
      address: {},
      companyId,
      branchId: branch?.id ?? companyId,
      departmentId: department?.id ?? companyId,
      positionId: position?.id ?? null,
      designationId: designation?.id ?? position?.designationId ?? null,
      gradeId: grade?.id ?? null,
      employeeCategoryId: category?.id ?? null,
      managerEmployeeId: null,
      employmentType: cells.employment_type?.toLowerCase(),
      workCalendarId: null,
      teamId: null,
      hireDate: cells.hire_date,
      contractType: cells.contract_type?.toLowerCase(),
      contractEndDate: cells.contract_end_date,
      probationDays: cells.probation_days,
      noticeDaysEmployee: cells.notice_days_employee,
      noticeDaysEmployer: cells.notice_days_employer,
      identityType: cells.identity_type?.toLowerCase(),
      identityNumber: cells.identity_number,
      expiryDate: cells.identity_expiry,
    });
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const field = String(issue.path[0] ?? "");
        add(
          row,
          FIELD_COLUMN[field] ?? null,
          issue.message.startsWith("errors.") ? issue.message : "errors.validation.invalid",
        );
      }
    }
    let bank: Prepared["bank"] = null;
    if (cells.iban || cells.bank_name) {
      if (!mayBank) add(row, "iban", "errors.import.bankNotAllowed");
      const b = bankAccountInput.safeParse({
        employeeId: companyId,
        bankName: cells.bank_name,
        iban: cells.iban,
        accountHolder: `${cells.first_name_en ?? ""} ${cells.family_name_en ?? ""}`.trim() || "-",
        effectiveFrom: cells.hire_date,
      });
      if (b.success) bank = { iban: b.data.iban, bankName: b.data.bankName };
      else for (const issue of b.error.issues) add(row, FIELD_COLUMN[String(issue.path[0])] ?? "iban", issue.message);
    }
    if (cells.identity_number && !mayIdentity) add(row, "identity_number", "errors.import.identityNotAllowed");
    if (branch && department && parsed.success) {
      const target = { companyId, branchId: branch.id, departmentPath: pathOf(department.id) };
      if (!can(ctx.access, "employee.import", target)) add(row, "department_code", "errors.import.outOfScope");
    }
    const number = cells.employee_number?.trim().toUpperCase() || null;
    if (number) {
      if (!/^[A-Z0-9-]{1,20}$/.test(number)) add(row, "employee_number", "errors.validation.invalid");
      if (numbersInFile.has(number)) add(row, "employee_number", "errors.import.duplicateInFile");
      numbersInFile.set(number, row);
    }
    if (parsed.success && parsed.data.identityNumber && parsed.data.identityType) {
      const key = `${parsed.data.identityType}:${parsed.data.identityNumber.toUpperCase()}`;
      if (idsInFile.has(key)) add(row, "identity_number", "errors.import.duplicateInFile");
      idsInFile.set(key, row);
    }
    if (parsed.success) {
      prepared.push({
        row,
        employeeId: uuidv7(),
        employeeNumber: number,
        managerNumber: cells.manager_employee_number?.trim().toUpperCase() || null,
        hire: parsed.data,
        bank,
      });
    }
  }

  // Against the tenant: numbers and identity numbers already used, managers that exist.
  const explicit = [...numbersInFile.keys()];
  if (explicit.length > 0) {
    const taken = await tx.employee.findMany({
      where: { tenantId: t, employeeNumber: { in: explicit } },
      select: { employeeNumber: true },
    });
    for (const e of taken) add(numbersInFile.get(e.employeeNumber)!, "employee_number", "errors.import.numberTaken");
  }
  const idNumbers = prepared.filter((p) => p.hire.identityNumber).map((p) => p.hire.identityNumber!.toUpperCase());
  if (idNumbers.length > 0) {
    const taken = await tx.employeeIdentity.findMany({
      where: { tenantId: t, number: { in: idNumbers }, retiredAt: null },
      select: { type: true, number: true },
    });
    for (const i of taken) {
      const row = idsInFile.get(`${i.type}:${i.number}`);
      if (row) add(row, "identity_number", "errors.employees.identityTaken");
    }
  }
  const managerNumbers = [...new Set(prepared.map((p) => p.managerNumber).filter((n): n is string => !!n))];
  const existingManagers = new Map(
    (
      await tx.employee.findMany({
        where: { tenantId: t, employeeNumber: { in: managerNumbers }, deletedAt: null, status: { not: "exited" } },
        select: { id: true, employeeNumber: true },
      })
    ).map((m) => [m.employeeNumber, m.id]),
  );
  for (const p of prepared) {
    if (!p.managerNumber) continue;
    if (p.managerNumber === p.employeeNumber) add(p.row, "manager_employee_number", "errors.employees.managerCycle");
    else if (!existingManagers.has(p.managerNumber) && !numbersInFile.has(p.managerNumber))
      add(p.row, "manager_employee_number", "errors.import.unknownManager");
  }
  // Cycles among new employees (existing employees can't report to someone not yet hired).
  const byNumber = new Map(prepared.filter((p) => p.employeeNumber).map((p) => [p.employeeNumber!, p]));
  for (const p of prepared) {
    const seen = new Set<string>();
    for (let at: Prepared | undefined = p; at?.managerNumber; at = byNumber.get(at.managerNumber)) {
      if (seen.has(at.managerNumber)) {
        add(p.row, "manager_employee_number", "errors.employees.managerCycle");
        break;
      }
      seen.add(at.managerNumber);
    }
  }
  errors.sort((a, b) => a.row - b.row);
  return { prepared, errors };
}

// ---------------------------------------------------------------------------------------
// Steps
// ---------------------------------------------------------------------------------------

export async function requestImportUpload(
  db: DbClient,
  ctx: TenantContext,
  input: { fileName: string; contentType: typeof IMPORT_TYPE; size: number },
): Promise<{ fileId: string; uploadUrl: string }> {
  requirePermission(ctx, "employee.import");
  const file = await inTenant(db, ctx, (tx) =>
    createPendingFile(tx, ctx, {
      area: "imports",
      purpose: "employee_import",
      fileName: input.fileName,
      contentType: input.contentType,
      size: input.size,
    }),
  );
  return { fileId: file.id, uploadUrl: await presignUpload(file, input.contentType, input.size) };
}

/** Confirms the upload and runs the dry run; the batch records the result. */
export async function validateImport(
  db: DbClient,
  ctx: TenantContext,
  input: { fileId: string; companyId: string },
): Promise<{ batchId: string; summary: ImportSummary }> {
  requirePermission(ctx, "employee.import");
  await inTenant(db, ctx, async (tx) => {
    const company = await findCompany(tx, ctx.tenantId, input.companyId);
    requirePermission(ctx, "employee.import", { companyId: company.id });
  });
  const file = await verifyPendingFile(db, ctx, {
    fileId: input.fileId,
    purpose: "employee_import",
    maxBytes: IMPORT_MAX_BYTES,
  });
  const rows = await readRows(await storage().read(file.storageKey));
  return inTenant(db, ctx, async (tx) => {
    await activateFile(tx, ctx, file.id);
    const { errors } = await validateRows(tx, ctx, input.companyId, rows);
    const summary: ImportSummary = {
      companyId: input.companyId,
      rows: rows.length,
      errors: errors.slice(0, ERROR_CAP),
      truncated: errors.length > ERROR_CAP,
    };
    const batch = await tx.importBatch.create({
      data: {
        tenantId: ctx.tenantId,
        kind: "employees",
        fileId: file.id,
        status: errors.length > 0 ? "failed" : "validated",
        summary: summary as unknown as Prisma.InputJsonValue,
        createdBy: ctx.userId,
      },
      select: { id: true },
    });
    await audit(tx, ctx, {
      action: "employee_import.validate",
      entityType: "import_batch",
      entityId: batch.id,
      changes: { rows: rows.length, errors: errors.length },
    });
    return { batchId: batch.id, summary };
  });
}

export async function getImportBatch(db: DbClient, ctx: TenantContext, batchId: string) {
  requirePermission(ctx, "employee.import");
  return inTenant(db, ctx, async (tx) => {
    const batch = await tx.importBatch.findFirst({
      where: { tenantId: ctx.tenantId, id: batchId, createdBy: ctx.userId },
      include: { file: { select: { originalName: true } } },
    });
    if (!batch) throw new DomainError("NOT_FOUND");
    return {
      id: batch.id,
      status: batch.status,
      fileName: batch.file.originalName,
      summary: batch.summary as unknown as ImportSummary,
      createdAt: batch.createdAt,
      committedAt: batch.committedAt,
    };
  });
}

/**
 * Creates every employee of a validated batch in one transaction, or none (AC3). The file is
 * read and validated again: the organization may have changed since the dry run.
 */
export async function commitImport(db: DbClient, ctx: TenantContext, batchId: string): Promise<{ created: number }> {
  requirePermission(ctx, "employee.import");
  const batch = await inTenant(db, ctx, (tx) =>
    tx.importBatch.findFirst({
      where: { tenantId: ctx.tenantId, id: batchId, createdBy: ctx.userId },
      include: { file: { select: { storageKey: true } } },
    }),
  );
  if (!batch) throw new DomainError("NOT_FOUND");
  if (batch.status !== "validated") throw new DomainError("BUSINESS_RULE", "errors.import.notValidated");
  const summary = batch.summary as unknown as ImportSummary;
  const rows = await readRows(await storage().read(batch.file.storageKey));

  const outcome = await inTenant(db, ctx, async (tx) => {
    await tx.$queryRaw`SELECT id FROM import_batch WHERE id = ${batch.id}::uuid FOR UPDATE`;
    const fresh = await tx.importBatch.findUniqueOrThrow({ where: { id: batch.id }, select: { status: true } });
    if (fresh.status !== "validated") throw new DomainError("BUSINESS_RULE", "errors.import.notValidated");
    await lockReporting(tx, ctx.tenantId);
    const { prepared, errors } = await validateRows(tx, ctx, summary.companyId, rows);
    if (errors.length > 0) return { ok: false as const, errors };
    await assertEmployeeCapacity(tx, ctx, prepared.length);
    await createAll(tx, ctx, summary.companyId, prepared);
    await tx.importBatch.update({
      where: { id: batch.id },
      data: {
        status: "committed",
        committedAt: ctx.now(),
        summary: { ...summary, created: prepared.length } as unknown as Prisma.InputJsonValue,
      },
    });
    await audit(tx, ctx, {
      action: "employee_import.commit",
      entityType: "import_batch",
      entityId: batch.id,
      changes: { created: prepared.length, companyId: summary.companyId },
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

/** The rows of every new employee, in a few bulk inserts (the transaction stays short). */
async function createAll(tx: Tx, ctx: TenantContext, companyId: string, prepared: Prepared[]) {
  const t = ctx.tenantId;
  const today = todayOf(ctx);
  const allocated = await allocateEmployeeNumbers(tx, t, companyId, prepared.filter((p) => !p.employeeNumber).length);
  let next = 0;
  for (const p of prepared) p.employeeNumber ??= allocated[next++]!;
  const idByNumber = new Map(prepared.map((p) => [p.employeeNumber!, p.employeeId]));
  const managers = new Map(
    (
      await tx.employee.findMany({
        where: {
          tenantId: t,
          employeeNumber: { in: prepared.map((p) => p.managerNumber).filter((n): n is string => !!n) },
        },
        select: { id: true, employeeNumber: true },
      })
    ).map((m) => [m.employeeNumber, m.id]),
  );
  const rows = prepared.map((p) => {
    const probationEndDate = probationEnd(p.hire.hireDate, p.hire.probationDays);
    return {
      ...p,
      periodId: uuidv7(),
      eventId: uuidv7(),
      probationEndDate,
      status: statusOn({ hireDate: p.hire.hireDate, probationEndDate, noticeGivenOn: null, exitDate: null }, today),
      managerId: p.managerNumber ? (idByNumber.get(p.managerNumber) ?? managers.get(p.managerNumber) ?? null) : null,
    };
  });
  const h = (r: (typeof rows)[number]) => r.hire;
  await tx.employee.createMany({
    data: rows.map((r) => ({
      tenantId: t,
      id: r.employeeId,
      employeeNumber: r.employeeNumber!,
      firstNameAr: h(r).firstNameAr,
      fatherNameAr: h(r).fatherNameAr,
      grandfatherNameAr: h(r).grandfatherNameAr,
      familyNameAr: h(r).familyNameAr,
      firstNameEn: h(r).firstNameEn,
      fatherNameEn: h(r).fatherNameEn,
      grandfatherNameEn: h(r).grandfatherNameEn,
      familyNameEn: h(r).familyNameEn,
      gender: h(r).gender,
      birthDate: h(r).birthDate ? day(h(r).birthDate!) : null,
      maritalStatus: h(r).maritalStatus,
      nationality: h(r).nationality,
      workEmail: h(r).workEmail,
      personalEmail: h(r).personalEmail,
      mobile: h(r).mobile,
      address: {},
      status: r.status,
      createdBy: ctx.userId,
      updatedBy: ctx.userId,
    })),
  });
  await tx.employmentPeriod.createMany({
    data: rows.map((r) => ({
      tenantId: t,
      id: r.periodId,
      employeeId: r.employeeId,
      hireDate: day(h(r).hireDate),
      probationEndDate: r.probationEndDate ? day(r.probationEndDate) : null,
    })),
  });
  const placement = (r: (typeof rows)[number]) => ({
    companyId,
    branchId: h(r).branchId,
    departmentId: h(r).departmentId,
    positionId: h(r).positionId,
    designationId: h(r).designationId,
    gradeId: h(r).gradeId,
    employeeCategoryId: h(r).employeeCategoryId,
    managerEmployeeId: r.managerId,
    employmentType: h(r).employmentType,
  });
  await tx.employeeEvent.createMany({
    data: rows.map((r) => ({
      tenantId: t,
      id: r.eventId,
      employeeId: r.employeeId,
      type: "hire" as const,
      effectiveDate: day(h(r).hireDate),
      payload: { ...placement(r), periodId: r.periodId, imported: true },
      status: "applied" as const,
      requestedBy: ctx.membershipId,
      appliedAt: ctx.now(),
    })),
  });
  await tx.employmentRecord.createMany({
    data: rows.map((r) => ({
      tenantId: t,
      employeeId: r.employeeId,
      periodId: r.periodId,
      effectiveFrom: day(h(r).hireDate),
      ...placement(r),
      eventId: r.eventId,
    })),
  });
  // Fixed-term contracts are mirrored for expiry tracking, like a single hire.
  const mirror = await mirrorCategories(tx, t);
  const contractCategory = mirror.byPreset.get(CONTRACT_PRESET);
  const contractDocs = new Map<string, string>();
  if (contractCategory) {
    const docs = rows.flatMap((r) => {
      if (h(r).contractType !== "fixed_term" || !h(r).contractEndDate) return [];
      const id = uuidv7();
      contractDocs.set(r.employeeId, id);
      return [
        {
          tenantId: t,
          id,
          ownerType: "employee" as const,
          employeeId: r.employeeId,
          categoryId: contractCategory.id,
          title: mirror.title(contractCategory),
          issueDate: day(h(r).hireDate),
          expiryDate: day(h(r).contractEndDate!),
          createdBy: ctx.userId,
        },
      ];
    });
    if (docs.length > 0) await tx.document.createMany({ data: docs });
  }
  await tx.contract.createMany({
    data: rows.map((r) => ({
      tenantId: t,
      employeeId: r.employeeId,
      periodId: r.periodId,
      documentId: contractDocs.get(r.employeeId) ?? null,
      type: h(r).contractType,
      startDate: day(h(r).hireDate),
      endDate: h(r).contractEndDate ? day(h(r).contractEndDate!) : null,
      probationDays: h(r).probationDays,
      noticeDaysEmployee: h(r).noticeDaysEmployee,
      noticeDaysEmployer: h(r).noticeDaysEmployer,
      createdBy: ctx.userId,
    })),
  });
  const withIdentity = rows.filter((r) => h(r).identityType && h(r).identityNumber);
  if (withIdentity.length > 0) {
    await tx.employeeIdentity.createMany({
      data: withIdentity.map((r) => ({
        tenantId: t,
        employeeId: r.employeeId,
        type: h(r).identityType!,
        number: h(r).identityNumber!.toUpperCase(),
        expiryDate: h(r).expiryDate ? day(h(r).expiryDate!) : null,
        expiryHijri: h(r).expiryHijri,
        createdBy: ctx.userId,
      })),
    });
    // Identity documents (mirrored for expiry tracking, like a single save).
    const presets = await tx.documentCategory.findMany({
      where: { tenantId: t, active: true, appliesTo: "employee", presetCode: { startsWith: "sa." } },
      select: { id: true, presetCode: true, nameAr: true, nameEn: true },
    });
    const tenant = await tx.tenant.findUniqueOrThrow({ where: { id: t }, select: { defaultLocale: true } });
    const byPreset = new Map(presets.map((c) => [c.presetCode, c]));
    const docs = withIdentity.flatMap((r) => {
      const c = byPreset.get(`sa.${h(r).identityType}`);
      return c
        ? [
            {
              tenantId: t,
              ownerType: "employee" as const,
              employeeId: r.employeeId,
              categoryId: c.id,
              title: tenant.defaultLocale === "en" ? c.nameEn : c.nameAr,
              number: h(r).identityNumber!.toUpperCase(),
              expiryDate: h(r).expiryDate ? day(h(r).expiryDate!) : null,
              expiryHijri: h(r).expiryHijri,
              createdBy: ctx.userId,
            },
          ]
        : [];
    });
    if (docs.length > 0) await tx.document.createMany({ data: docs });
  }
  const withBank = rows.filter((r) => r.bank);
  if (withBank.length > 0) {
    await tx.employeeBankAccount.createMany({
      data: withBank.map((r) => ({
        tenantId: t,
        employeeId: r.employeeId,
        bankName: r.bank!.bankName,
        iban: r.bank!.iban,
        accountHolder: `${h(r).firstNameEn} ${h(r).familyNameEn}`,
        effectiveFrom: day(h(r).hireDate),
        createdBy: ctx.userId,
      })),
    });
  }
}

// ---------------------------------------------------------------------------------------
// The template
// ---------------------------------------------------------------------------------------

/**
 * The Excel template: the column keys on the first sheet, and a bilingual guide to every
 * column (required or not, allowed values) on the second. Labels come from the caller in the
 * member's language and the other one.
 */
export async function importTemplate(
  ctx: TenantContext,
  guide: { column: ImportColumn; labelAr: string; labelEn: string; hintAr: string; hintEn: string }[],
): Promise<Uint8Array> {
  requirePermission(ctx, "employee.import");
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("employees");
  sheet.addRow([...IMPORT_COLUMNS]);
  sheet.getRow(1).font = { bold: true };
  sheet.columns.forEach((c) => {
    c.width = 18;
    c.numFmt = "@";
  });
  const help = workbook.addWorksheet("guide", { views: [{ rightToLeft: false }] });
  help.addRow(["column", "required", "English", "العربية", "Values (English)", "القيم"]);
  help.getRow(1).font = { bold: true };
  for (const g of guide) {
    help.addRow([g.column, REQUIRED_COLUMNS.includes(g.column) ? "✔" : "", g.labelEn, g.labelAr, g.hintEn, g.hintAr]);
  }
  help.columns.forEach((c) => {
    c.width = 28;
  });
  return new Uint8Array(await workbook.xlsx.writeBuffer());
}
