import "server-only";
import { type DbClient, Prisma } from "@dmhr/database";
import {
  type Condition,
  type Step,
  WORKFLOW_SUBJECT_TYPES,
  conditionSchema,
  isWorkflowSubject,
  stepsSchema,
} from "@dmhr/workflows";
import { audit } from "../audit";
import { type TenantContext, inTenant, requirePermission } from "../context";
import { DomainError } from "../result";
import { type SaveDefinitionInput, saveWorkflowDefinition } from "./workflow";

/**
 * The workflow designer (MODULES O, Phase 14): the tenant's approval flows per request type,
 * each with an optional company, a condition that selects it, a priority and its steps.
 * Saving publishes a new version (`saveWorkflowDefinition`); running requests keep theirs.
 */

export type DefinitionRow = {
  id: string;
  subjectType: string;
  companyId: string | null;
  companyNameAr: string | null;
  companyNameEn: string | null;
  nameAr: string;
  nameEn: string;
  priority: number;
  hasCondition: boolean;
  active: boolean;
  version: number;
  stepCount: number;
  publishedAt: Date | null;
};

export async function listDefinitions(db: DbClient, ctx: TenantContext): Promise<DefinitionRow[]> {
  requirePermission(ctx, "workflow.definition.manage");
  const rows = await inTenant(db, ctx, async (tx) => {
    const defs = await tx.workflowDefinition.findMany({
      where: { tenantId: ctx.tenantId },
      orderBy: [{ subjectType: "asc" }, { priority: "desc" }, { createdAt: "asc" }],
      select: {
        id: true,
        subjectType: true,
        companyId: true,
        nameAr: true,
        nameEn: true,
        priority: true,
        condition: true,
        active: true,
        versions: {
          where: { publishedAt: { not: null } },
          orderBy: { version: "desc" },
          take: 1,
          select: { version: true, steps: true, publishedAt: true },
        },
      },
    });
    const companyIds = [...new Set(defs.flatMap((d) => (d.companyId ? [d.companyId] : [])))];
    const companies = await tx.company.findMany({
      where: { tenantId: ctx.tenantId, id: { in: companyIds } },
      select: { id: true, nameAr: true, nameEn: true },
    });
    return { defs, companies: new Map(companies.map((c) => [c.id, c])) };
  });
  return rows.defs.map((d) => {
    const v = d.versions[0];
    const steps = v ? stepsSchema.safeParse(v.steps) : null;
    const company = d.companyId ? rows.companies.get(d.companyId) : undefined;
    return {
      id: d.id,
      subjectType: d.subjectType,
      companyId: d.companyId,
      companyNameAr: company?.nameAr ?? null,
      companyNameEn: company?.nameEn ?? null,
      nameAr: d.nameAr,
      nameEn: d.nameEn,
      priority: d.priority,
      hasCondition: d.condition !== null,
      active: d.active,
      version: v?.version ?? 0,
      stepCount: steps?.success ? steps.data.length : 0,
      publishedAt: v?.publishedAt ?? null,
    };
  });
}

export type DefinitionDetail = {
  id: string;
  subjectType: string;
  companyId: string | null;
  nameAr: string;
  nameEn: string;
  priority: number;
  condition: Condition | null;
  active: boolean;
  steps: Step[];
  versions: { version: number; publishedAt: Date | null }[];
};

export async function getDefinition(db: DbClient, ctx: TenantContext, definitionId: string): Promise<DefinitionDetail> {
  requirePermission(ctx, "workflow.definition.manage");
  const d = await inTenant(db, ctx, (tx) =>
    tx.workflowDefinition.findFirst({
      where: { tenantId: ctx.tenantId, id: definitionId },
      select: {
        id: true,
        subjectType: true,
        companyId: true,
        nameAr: true,
        nameEn: true,
        priority: true,
        condition: true,
        active: true,
        versions: {
          where: { publishedAt: { not: null } },
          orderBy: { version: "desc" },
          select: { version: true, steps: true, publishedAt: true },
        },
      },
    }),
  );
  if (!d) throw new DomainError("NOT_FOUND");
  const latest = d.versions[0];
  const condition = d.condition === null ? null : conditionSchema.safeParse(d.condition);
  return {
    id: d.id,
    subjectType: d.subjectType,
    companyId: d.companyId,
    nameAr: d.nameAr,
    nameEn: d.nameEn,
    priority: d.priority,
    condition: condition?.success ? condition.data : null,
    active: d.active,
    steps: latest ? (stepsSchema.safeParse(latest.steps).data ?? []) : [],
    versions: d.versions.map((v) => ({ version: v.version, publishedAt: v.publishedAt })),
  };
}

/**
 * Turns a flow on or off. Every request type keeps at least one active flow without a company
 * or condition, so a request always finds one (the preset is created only when there's none).
 */
export async function setDefinitionActive(
  db: DbClient,
  ctx: TenantContext,
  input: { definitionId: string; active: boolean },
): Promise<void> {
  requirePermission(ctx, "workflow.definition.manage");
  await inTenant(db, ctx, async (tx) => {
    const d = await tx.workflowDefinition.findFirst({
      where: { tenantId: ctx.tenantId, id: input.definitionId },
      select: { subjectType: true, companyId: true, condition: true, active: true },
    });
    if (!d) throw new DomainError("NOT_FOUND");
    if (d.active === input.active) return;
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`workflow-default:${ctx.tenantId}:${d.subjectType}`}))::text`;
    if (!input.active && d.companyId === null && d.condition === null) {
      const others = await tx.workflowDefinition.count({
        where: {
          tenantId: ctx.tenantId,
          subjectType: d.subjectType,
          active: true,
          companyId: null,
          condition: { equals: Prisma.AnyNull },
          id: { not: input.definitionId },
        },
      });
      if (others === 0) throw new DomainError("BUSINESS_RULE", "errors.workflow.lastDefinition");
    }
    await tx.workflowDefinition.updateMany({
      where: { tenantId: ctx.tenantId, id: input.definitionId },
      data: { active: input.active, version: { increment: 1 } },
    });
    await audit(tx, ctx, {
      action: input.active ? "workflow_definition.activate" : "workflow_definition.deactivate",
      entityType: "workflow_definition",
      entityId: input.definitionId,
    });
  });
}

/** What the designer offers: request types, companies, active roles and members. */
export async function designerOptions(db: DbClient, ctx: TenantContext) {
  requirePermission(ctx, "workflow.definition.manage");
  return inTenant(db, ctx, async (tx) => {
    const [companies, roles, members] = await Promise.all([
      tx.company.findMany({
        where: { tenantId: ctx.tenantId, active: true },
        orderBy: { nameEn: "asc" },
        select: { id: true, nameAr: true, nameEn: true },
      }),
      tx.role.findMany({
        where: { tenantId: ctx.tenantId, active: true },
        orderBy: { nameEn: "asc" },
        select: { id: true, nameAr: true, nameEn: true },
      }),
      tx.tenantMembership.findMany({
        where: { tenantId: ctx.tenantId, status: "active", isSupportGrant: false },
        orderBy: { user: { name: "asc" } },
        take: 500,
        select: { id: true, user: { select: { name: true } } },
      }),
    ]);
    return {
      subjectTypes: WORKFLOW_SUBJECT_TYPES,
      companies,
      roles,
      members: members.map((m) => ({ id: m.id, name: m.user.name })),
    };
  });
}

/** Saves a flow from the designer: only request types the product knows (MODULES O). */
export async function saveDesignedDefinition(
  db: DbClient,
  ctx: TenantContext,
  input: SaveDefinitionInput,
): Promise<{ definitionId: string; version: number }> {
  requirePermission(ctx, "workflow.definition.manage");
  if (!isWorkflowSubject(input.subjectType)) throw new DomainError("NOT_FOUND");
  return saveWorkflowDefinition(db, ctx, input);
}
