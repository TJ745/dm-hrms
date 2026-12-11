import "server-only";
import {
  PAYROLL_COMPONENT_PRESETS,
  SAUDI_SI_RATES,
  SAUDI_SI_SCHEME,
  SI_EPOCH,
  STANDARD_STRUCTURE,
} from "@dmhr/business-logic";
import type { DbClient, Prisma, Tx } from "@dmhr/database";
import type { PermissionCode } from "@dmhr/permissions";
import type {
  ComponentCreateInput,
  ComponentUpdateInput,
  SiRateInput,
  SiVersionInput,
  StructureCreateInput,
  StructureUpdateInput,
} from "@dmhr/validation";
import { audit, diff } from "../../audit";
import { type TenantContext, inTenant, requirePermission } from "../../context";
import { DomainError } from "../../result";
import { day, iso, todayOf } from "../employees/access";
import {
  companyTarget,
  findCompany,
  isUniqueViolation,
  reachCompanyIds,
  reachOf,
  requireAny,
} from "../organization/scope";

/**
 * Payroll setup (MODULES J): salary components with their wage-base flags, structures, and the
 * company's social-insurance scheme (D17). Each company starts from the presets; components
 * and structures are deactivated, never deleted, because salaries and payslips name them.
 */

export const PAYROLL_CONFIG_READERS: readonly PermissionCode[] = [
  "payroll.view",
  "payroll.setup.manage",
  "employee.salary.manage",
];

/** Companies whose payroll setup the member may read; null: every company. */
export async function payrollCompanies(tx: Tx, ctx: TenantContext, codes = PAYROLL_CONFIG_READERS) {
  requireAny(ctx, codes);
  return reachCompanyIds(tx, ctx, await reachOf(tx, ctx, codes));
}

export async function payrollCompanyOptions(db: DbClient, ctx: TenantContext, codes = PAYROLL_CONFIG_READERS) {
  return inTenant(db, ctx, async (tx) => {
    const ids = await payrollCompanies(tx, ctx, codes);
    return tx.company.findMany({
      where: { tenantId: ctx.tenantId, active: true, ...(ids ? { id: { in: ids } } : {}) },
      select: { id: true, nameAr: true, nameEn: true },
      orderBy: { nameEn: "asc" },
    });
  });
}

async function readableCompany(tx: Tx, ctx: TenantContext, companyId: string) {
  const ids = await payrollCompanies(tx, ctx);
  if (ids && !ids.includes(companyId)) throw new DomainError("NOT_FOUND");
  // Tenant-wide readers: the company must still be one of this tenant's.
  await findCompany(tx, ctx.tenantId, companyId);
}

// --- Presets --------------------------------------------------------------------------------------

/** A new company's payroll presets (they wait unused while the plan has no payroll module). */
export async function seedPayrollPresets(tx: Tx, ctx: TenantContext, companyId: string): Promise<void> {
  await tx.salaryComponent.createMany({
    data: PAYROLL_COMPONENT_PRESETS.map((p) => ({
      tenantId: ctx.tenantId,
      companyId,
      code: p.code,
      presetCode: p.code,
      nameAr: p.nameAr,
      nameEn: p.nameEn,
      kind: p.kind,
      nature: p.nature,
      inBasic: p.inBasic,
      inFixedGross: p.inFixedGross,
      inContributory: p.inContributory,
      inEos: p.inEos,
      inEncashment: p.inEncashment,
      inLoanCap: p.inLoanCap,
      prorate: p.prorate,
      payslipOrder: p.payslipOrder,
      createdBy: ctx.userId,
      updatedBy: ctx.userId,
    })),
  });
  const components = await tx.salaryComponent.findMany({
    where: { tenantId: ctx.tenantId, companyId },
    select: { id: true, code: true },
  });
  const idOf = (code: string) => components.find((c) => c.code === code)!.id;
  const structure = await tx.salaryStructure.create({
    data: {
      tenantId: ctx.tenantId,
      companyId,
      code: STANDARD_STRUCTURE.code,
      nameAr: STANDARD_STRUCTURE.nameAr,
      nameEn: STANDARD_STRUCTURE.nameEn,
      createdBy: ctx.userId,
      updatedBy: ctx.userId,
    },
    select: { id: true },
  });
  await tx.salaryStructureLine.createMany({
    data: STANDARD_STRUCTURE.lines.map((l, i) => ({
      tenantId: ctx.tenantId,
      structureId: structure.id,
      componentId: idOf(l.componentCode),
      calc: l.calc,
      percent: l.calc === "percent" ? l.percent : null,
      ofComponentId: l.calc === "percent" ? idOf(l.ofComponentCode) : null,
      position: i + 1,
    })),
  });
  const scheme = await tx.siScheme.create({
    data: { tenantId: ctx.tenantId, companyId, nameAr: SAUDI_SI_SCHEME.nameAr, nameEn: SAUDI_SI_SCHEME.nameEn },
    select: { id: true },
  });
  await tx.siSchemeVersion.create({
    data: {
      tenantId: ctx.tenantId,
      schemeId: scheme.id,
      effectiveFrom: day(SI_EPOCH),
      ceiling: SAUDI_SI_SCHEME.ceiling,
      floor: SAUDI_SI_SCHEME.floor,
      prorate: SAUDI_SI_SCHEME.prorate,
      createdBy: ctx.userId,
    },
  });
  await tx.siRate.createMany({
    data: SAUDI_SI_RATES.map((r) => ({
      tenantId: ctx.tenantId,
      schemeId: scheme.id,
      branchCode: r.branchCode,
      nationalityGroup: r.nationalityGroup,
      cohortFrom: r.cohortFrom ? day(r.cohortFrom) : null,
      cohortTo: r.cohortTo ? day(r.cohortTo) : null,
      employeeRate: String(r.employeeRate),
      employerRate: String(r.employerRate),
      effectiveFrom: day(r.effectiveFrom),
      effectiveTo: r.effectiveTo ? day(r.effectiveTo) : null,
      createdBy: ctx.userId,
    })),
  });
}

// --- Components ----------------------------------------------------------------------------------

export type ComponentRow = {
  id: string;
  companyId: string;
  code: string;
  presetCode: string | null;
  nameAr: string;
  nameEn: string;
  kind: "earning" | "deduction";
  nature: "fixed" | "variable";
  inBasic: boolean;
  inFixedGross: boolean;
  inContributory: boolean;
  inEos: boolean;
  inEncashment: boolean;
  inLoanCap: boolean;
  prorate: boolean;
  payslipOrder: number;
  active: boolean;
  version: number;
};

const componentRow = (c: Prisma.SalaryComponentGetPayload<object>): ComponentRow => ({
  id: c.id,
  companyId: c.companyId,
  code: c.code,
  presetCode: c.presetCode,
  nameAr: c.nameAr,
  nameEn: c.nameEn,
  kind: c.kind,
  nature: c.nature,
  inBasic: c.inBasic,
  inFixedGross: c.inFixedGross,
  inContributory: c.inContributory,
  inEos: c.inEos,
  inEncashment: c.inEncashment,
  inLoanCap: c.inLoanCap,
  prorate: c.prorate,
  payslipOrder: c.payslipOrder,
  active: c.active,
  version: c.version,
});

export async function listComponents(db: DbClient, ctx: TenantContext, companyId: string): Promise<ComponentRow[]> {
  return inTenant(db, ctx, async (tx) => {
    await readableCompany(tx, ctx, companyId);
    const rows = await tx.salaryComponent.findMany({
      where: { tenantId: ctx.tenantId, companyId },
      orderBy: [{ active: "desc" }, { payslipOrder: "asc" }, { code: "asc" }],
    });
    return rows.map(componentRow);
  });
}

/** Wage-base flags describe fixed earnings only (the database checks it too). */
function componentData(
  input: Omit<ComponentUpdateInput, "componentId" | "expectedVersion" | "active">,
  fixedEarning: boolean,
) {
  const flags = fixedEarning
    ? {
        inBasic: input.inBasic,
        inFixedGross: input.inFixedGross,
        inContributory: input.inContributory,
        inEos: input.inEos,
        inEncashment: input.inEncashment,
        inLoanCap: input.inLoanCap,
      }
    : {
        inBasic: false,
        inFixedGross: false,
        inContributory: false,
        inEos: false,
        inEncashment: false,
        inLoanCap: false,
      };
  return {
    nameAr: input.nameAr,
    nameEn: input.nameEn,
    ...flags,
    prorate: input.prorate,
    payslipOrder: input.payslipOrder,
  };
}

export async function createComponent(
  db: DbClient,
  ctx: TenantContext,
  input: ComponentCreateInput,
): Promise<{ id: string }> {
  requirePermission(ctx, "payroll.setup.manage", companyTarget(input.companyId));
  return inTenant(db, ctx, async (tx) => {
    const company = await findCompany(tx, ctx.tenantId, input.companyId);
    if (!company.active) throw new DomainError("BUSINESS_RULE", "errors.payroll.companyInactive");
    const data = componentData(input, input.kind === "earning" && input.nature === "fixed");
    try {
      const c = await tx.salaryComponent.create({
        data: {
          tenantId: ctx.tenantId,
          companyId: input.companyId,
          code: input.code,
          kind: input.kind,
          nature: input.nature,
          ...data,
          createdBy: ctx.userId,
          updatedBy: ctx.userId,
        },
        select: { id: true },
      });
      await audit(tx, ctx, {
        action: "salary_component.create",
        entityType: "salary_component",
        entityId: c.id,
        changes: { code: input.code, kind: input.kind, nature: input.nature, ...data },
      });
      return c;
    } catch (error) {
      if (isUniqueViolation(error)) throw new DomainError("BUSINESS_RULE", "errors.org.codeTaken");
      throw error;
    }
  });
}

export async function updateComponent(db: DbClient, ctx: TenantContext, input: ComponentUpdateInput): Promise<void> {
  requirePermission(ctx, "payroll.setup.manage");
  await inTenant(db, ctx, async (tx) => {
    await tx.$queryRaw`SELECT id FROM salary_component WHERE tenant_id = ${ctx.tenantId}::uuid AND id = ${input.componentId}::uuid FOR UPDATE`;
    const c = await tx.salaryComponent.findFirst({ where: { tenantId: ctx.tenantId, id: input.componentId } });
    if (!c) throw new DomainError("NOT_FOUND");
    requirePermission(ctx, "payroll.setup.manage", companyTarget(c.companyId));
    if (input.expectedVersion !== undefined && input.expectedVersion !== c.version) throw new DomainError("CONFLICT");
    const data = componentData(input, c.kind === "earning" && c.nature === "fixed");
    const before = {
      ...componentData(componentRow(c), c.kind === "earning" && c.nature === "fixed"),
      active: c.active,
    };
    const changes = diff(
      before as Record<string, unknown>,
      { ...data, active: input.active } as Record<string, unknown>,
    );
    if (Object.keys(changes).length === 0) return;
    await tx.salaryComponent.update({
      where: { id: c.id },
      data: { ...data, active: input.active, updatedBy: ctx.userId, version: { increment: 1 } },
    });
    await audit(tx, ctx, {
      action: "salary_component.update",
      entityType: "salary_component",
      entityId: c.id,
      changes,
    });
  });
}

// --- Structures ----------------------------------------------------------------------------------

export type StructureRow = {
  id: string;
  companyId: string;
  code: string;
  nameAr: string;
  nameEn: string;
  active: boolean;
  version: number;
  lines: { componentId: string; calc: "amount" | "percent"; percent: number | null; ofComponentId: string | null }[];
};

export async function listStructures(db: DbClient, ctx: TenantContext, companyId: string): Promise<StructureRow[]> {
  return inTenant(db, ctx, async (tx) => {
    await readableCompany(tx, ctx, companyId);
    const rows = await tx.salaryStructure.findMany({
      where: { tenantId: ctx.tenantId, companyId },
      include: { lines: { orderBy: { position: "asc" } } },
      orderBy: [{ active: "desc" }, { code: "asc" }],
    });
    return rows.map((s) => ({
      id: s.id,
      companyId: s.companyId,
      code: s.code,
      nameAr: s.nameAr,
      nameEn: s.nameEn,
      active: s.active,
      version: s.version,
      lines: s.lines.map((l) => ({
        componentId: l.componentId,
        calc: l.calc,
        percent: l.percent === null ? null : Number(l.percent),
        ofComponentId: l.ofComponentId,
      })),
    }));
  });
}

/** Lines name the company's fixed components; a percentage is of another line of the structure. */
async function checkLines(tx: Tx, ctx: TenantContext, companyId: string, lines: StructureCreateInput["lines"]) {
  const ids = lines.map((l) => l.componentId);
  const found = await tx.salaryComponent.findMany({
    where: { tenantId: ctx.tenantId, companyId, id: { in: ids }, nature: "fixed" },
    select: { id: true },
  });
  if (found.length !== ids.length)
    throw new DomainError("VALIDATION", undefined, undefined, { lines: ["errors.payroll.structureComponent"] });
  for (const l of lines)
    if (l.ofComponentId && !ids.includes(l.ofComponentId))
      throw new DomainError("VALIDATION", undefined, undefined, { lines: ["errors.validation.percentOf"] });
}

async function writeLines(tx: Tx, ctx: TenantContext, structureId: string, lines: StructureCreateInput["lines"]) {
  await tx.salaryStructureLine.deleteMany({ where: { tenantId: ctx.tenantId, structureId } });
  await tx.salaryStructureLine.createMany({
    data: lines.map((l, i) => ({
      tenantId: ctx.tenantId,
      structureId,
      componentId: l.componentId,
      calc: l.calc,
      percent: l.percent,
      ofComponentId: l.ofComponentId,
      position: i + 1,
    })),
  });
}

export async function createStructure(
  db: DbClient,
  ctx: TenantContext,
  input: StructureCreateInput,
): Promise<{ id: string }> {
  requirePermission(ctx, "payroll.setup.manage", companyTarget(input.companyId));
  return inTenant(db, ctx, async (tx) => {
    await findCompany(tx, ctx.tenantId, input.companyId);
    await checkLines(tx, ctx, input.companyId, input.lines);
    try {
      const s = await tx.salaryStructure.create({
        data: {
          tenantId: ctx.tenantId,
          companyId: input.companyId,
          code: input.code,
          nameAr: input.nameAr,
          nameEn: input.nameEn,
          createdBy: ctx.userId,
          updatedBy: ctx.userId,
        },
        select: { id: true },
      });
      await writeLines(tx, ctx, s.id, input.lines);
      await audit(tx, ctx, {
        action: "salary_structure.create",
        entityType: "salary_structure",
        entityId: s.id,
        changes: { code: input.code, nameEn: input.nameEn, lines: JSON.stringify(input.lines) },
      });
      return s;
    } catch (error) {
      if (isUniqueViolation(error)) throw new DomainError("BUSINESS_RULE", "errors.org.codeTaken");
      throw error;
    }
  });
}

export async function updateStructure(db: DbClient, ctx: TenantContext, input: StructureUpdateInput): Promise<void> {
  requirePermission(ctx, "payroll.setup.manage");
  await inTenant(db, ctx, async (tx) => {
    await tx.$queryRaw`SELECT id FROM salary_structure WHERE tenant_id = ${ctx.tenantId}::uuid AND id = ${input.structureId}::uuid FOR UPDATE`;
    const s = await tx.salaryStructure.findFirst({
      where: { tenantId: ctx.tenantId, id: input.structureId },
      include: { lines: { orderBy: { position: "asc" } } },
    });
    if (!s) throw new DomainError("NOT_FOUND");
    requirePermission(ctx, "payroll.setup.manage", companyTarget(s.companyId));
    if (input.expectedVersion !== undefined && input.expectedVersion !== s.version) throw new DomainError("CONFLICT");
    await checkLines(tx, ctx, s.companyId, input.lines);
    await tx.salaryStructure.update({
      where: { id: s.id },
      data: {
        nameAr: input.nameAr,
        nameEn: input.nameEn,
        active: input.active,
        updatedBy: ctx.userId,
        version: { increment: 1 },
      },
    });
    await writeLines(tx, ctx, s.id, input.lines);
    await audit(tx, ctx, {
      action: "salary_structure.update",
      entityType: "salary_structure",
      entityId: s.id,
      changes: {
        ...diff(
          { nameAr: s.nameAr, nameEn: s.nameEn, active: s.active },
          { nameAr: input.nameAr, nameEn: input.nameEn, active: input.active },
        ),
        lines: [
          JSON.stringify(
            s.lines.map((l) => ({ componentId: l.componentId, calc: l.calc, percent: l.percent?.toString() ?? null })),
          ),
          JSON.stringify(input.lines),
        ],
      },
    });
  });
}

// --- Social insurance -----------------------------------------------------------------------------

export type SiSchemeView = {
  id: string;
  nameAr: string;
  nameEn: string;
  versions: { id: string; effectiveFrom: string; ceiling: string; floor: string; prorate: boolean }[];
  rates: {
    id: string;
    branchCode: string;
    nationalityGroup: "saudi" | "non_saudi" | "any";
    cohortFrom: string | null;
    cohortTo: string | null;
    employeeRate: string;
    employerRate: string;
    effectiveFrom: string;
    effectiveTo: string | null;
  }[];
};

export async function getSiScheme(db: DbClient, ctx: TenantContext, companyId: string): Promise<SiSchemeView | null> {
  return inTenant(db, ctx, async (tx) => {
    await readableCompany(tx, ctx, companyId);
    const s = await tx.siScheme.findFirst({
      where: { tenantId: ctx.tenantId, companyId },
      include: {
        versions: { orderBy: { effectiveFrom: "desc" } },
        rates: { orderBy: [{ branchCode: "asc" }, { nationalityGroup: "asc" }, { effectiveFrom: "asc" }] },
      },
    });
    if (!s) return null;
    return {
      id: s.id,
      nameAr: s.nameAr,
      nameEn: s.nameEn,
      versions: s.versions.map((v) => ({
        id: v.id,
        effectiveFrom: iso(v.effectiveFrom),
        ceiling: v.ceiling.toString(),
        floor: v.floor.toString(),
        prorate: v.prorate,
      })),
      rates: s.rates.map((r) => ({
        id: r.id,
        branchCode: r.branchCode,
        nationalityGroup: r.nationalityGroup,
        cohortFrom: r.cohortFrom ? iso(r.cohortFrom) : null,
        cohortTo: r.cohortTo ? iso(r.cohortTo) : null,
        employeeRate: r.employeeRate.toString(),
        employerRate: r.employerRate.toString(),
        effectiveFrom: iso(r.effectiveFrom),
        effectiveTo: r.effectiveTo ? iso(r.effectiveTo) : null,
      })),
    };
  });
}

async function schemeFor(tx: Tx, ctx: TenantContext, schemeId: string) {
  requirePermission(ctx, "payroll.setup.manage");
  const s = await tx.siScheme.findFirst({ where: { tenantId: ctx.tenantId, id: schemeId } });
  if (!s) throw new DomainError("NOT_FOUND");
  requirePermission(ctx, "payroll.setup.manage", companyTarget(s.companyId));
  return s;
}

/** A new ceiling and floor from a date (today or later: earlier runs keep what they used). */
export async function addSiVersion(db: DbClient, ctx: TenantContext, input: SiVersionInput): Promise<void> {
  await inTenant(db, ctx, async (tx) => {
    const s = await schemeFor(tx, ctx, input.schemeId);
    if (input.effectiveFrom < todayOf(ctx))
      throw new DomainError("VALIDATION", undefined, undefined, { effectiveFrom: ["errors.payroll.pastDate"] });
    try {
      await tx.siSchemeVersion.create({
        data: {
          tenantId: ctx.tenantId,
          schemeId: s.id,
          effectiveFrom: day(input.effectiveFrom),
          ceiling: String(input.ceiling),
          floor: String(input.floor),
          prorate: input.prorate,
          createdBy: ctx.userId,
        },
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw new DomainError("BUSINESS_RULE", "errors.payroll.versionExists");
      throw error;
    }
    await audit(tx, ctx, {
      action: "si_scheme.version",
      entityType: "si_scheme",
      entityId: s.id,
      changes: {
        effectiveFrom: input.effectiveFrom,
        ceiling: input.ceiling,
        floor: input.floor,
        prorate: input.prorate,
      },
    });
  });
}

/** A rate row from a date (rates change by adding a row and ending the old one). */
export async function addSiRate(db: DbClient, ctx: TenantContext, input: SiRateInput): Promise<void> {
  await inTenant(db, ctx, async (tx) => {
    const s = await schemeFor(tx, ctx, input.schemeId);
    if (input.effectiveFrom < todayOf(ctx))
      throw new DomainError("VALIDATION", undefined, undefined, { effectiveFrom: ["errors.payroll.pastDate"] });
    const r = await tx.siRate.create({
      data: {
        tenantId: ctx.tenantId,
        schemeId: s.id,
        branchCode: input.branchCode,
        nationalityGroup: input.nationalityGroup,
        cohortFrom: input.cohortFrom ? day(input.cohortFrom) : null,
        cohortTo: input.cohortTo ? day(input.cohortTo) : null,
        employeeRate: String(input.employeeRate),
        employerRate: String(input.employerRate),
        effectiveFrom: day(input.effectiveFrom),
        createdBy: ctx.userId,
      },
      select: { id: true },
    });
    await audit(tx, ctx, {
      action: "si_rate.create",
      entityType: "si_scheme",
      entityId: s.id,
      changes: { rateId: r.id, ...input, cohortFrom: input.cohortFrom, cohortTo: input.cohortTo },
    });
  });
}

/** Ends a rate row from a date (today or later). */
export async function endSiRate(db: DbClient, ctx: TenantContext, input: { rateId: string; effectiveTo: string }) {
  await inTenant(db, ctx, async (tx) => {
    const r = await tx.siRate.findFirst({ where: { tenantId: ctx.tenantId, id: input.rateId } });
    if (!r) throw new DomainError("NOT_FOUND");
    await schemeFor(tx, ctx, r.schemeId);
    if (input.effectiveTo < todayOf(ctx) || input.effectiveTo <= iso(r.effectiveFrom))
      throw new DomainError("VALIDATION", undefined, undefined, { effectiveTo: ["errors.payroll.pastDate"] });
    if (r.effectiveTo && iso(r.effectiveTo) <= input.effectiveTo)
      throw new DomainError("BUSINESS_RULE", "errors.payroll.rateEnded");
    await tx.siRate.update({ where: { id: r.id }, data: { effectiveTo: day(input.effectiveTo) } });
    await audit(tx, ctx, {
      action: "si_rate.end",
      entityType: "si_scheme",
      entityId: r.schemeId,
      changes: { rateId: r.id, effectiveTo: [r.effectiveTo ? iso(r.effectiveTo) : null, input.effectiveTo] },
    });
  });
}
