import "server-only";
import { type DbClient, Prisma, type Tx } from "@dmhr/database";
import type { PermissionCode } from "@dmhr/permissions";
import type { Step } from "@dmhr/workflows";
import {
  DOCUMENT_MAX_BYTES,
  type HrRequestFormSchema,
  type HrRequestFulfilInput,
  type HrRequestSubmitInput,
  type HrRequestTypeCreateInput,
  type HrRequestTypeUpdateInput,
  hrRequestAnswers,
  hrRequestFormSchema,
} from "@dmhr/validation";
import { audit, diff } from "../../audit";
import { type TenantContext, allows, inTenant, requirePermission } from "../../context";
import { DomainError } from "../../result";
import { employeeTarget, listFilter, may, positionsOf, positionsSql, todayOf } from "../employees/access";
import { activateFile, createPendingFile, presignUpload, signedLink, verifyPendingFile } from "../files";
import { notify } from "../notifications";
import {
  companyTarget,
  findCompany,
  isUniqueViolation,
  reachCompanyIds,
  reachOf,
  requireAny,
} from "../organization/scope";
import {
  type SubjectDetail,
  cancelInstance,
  ensureDefaultDefinition,
  registerSubject,
  startWorkflow,
} from "../workflow";

/**
 * HR requests (MODULES M; D66). An employee asks HR for something of a type their company
 * offers (a salary certificate, an experience letter, a general request, or a type HR added),
 * answering the type's form. HR admins approve it through the workflow (owners when there are
 * none) and then fulfil it, uploading the response document when the type needs one; a type
 * without a response document is complete once approved. Managers aren't involved.
 */

export const HR_REQUEST_SUBJECT = "hr_request";
export const HR_REQUESTS_PAGE = 50;
const TYPE_READERS: readonly PermissionCode[] = ["hr_request.type.manage", "hr_request.view"];

const json = (v: unknown) => v as Prisma.InputJsonValue;

/** A stored form schema, or none if it no longer parses (never trusted blindly). */
function formOf(value: unknown): HrRequestFormSchema {
  const parsed = hrRequestFormSchema.safeParse(value);
  return parsed.success ? parsed.data : { fields: [] };
}

// --- Types ---------------------------------------------------------------------------------------

export type HrRequestTypeRow = {
  id: string;
  companyId: string;
  code: string;
  nameAr: string;
  nameEn: string;
  descriptionAr: string | null;
  descriptionEn: string | null;
  formSchema: HrRequestFormSchema;
  requiresResponseFile: boolean;
  presetCode: string | null;
  active: boolean;
  version: number;
};

const typeRow = (t: Prisma.HrRequestTypeGetPayload<object>): HrRequestTypeRow => ({
  id: t.id,
  companyId: t.companyId,
  code: t.code,
  nameAr: t.nameAr,
  nameEn: t.nameEn,
  descriptionAr: t.descriptionAr,
  descriptionEn: t.descriptionEn,
  formSchema: formOf(t.formSchema),
  requiresResponseFile: t.requiresResponseFile,
  presetCode: t.presetCode,
  active: t.active,
  version: t.version,
});

/** Companies whose request types the member may read (null: all). */
export async function hrRequestCompanies(db: DbClient, ctx: TenantContext) {
  requireAny(ctx, TYPE_READERS);
  return inTenant(db, ctx, async (tx) => {
    const ids = await reachCompanyIds(tx, ctx, await reachOf(tx, ctx, TYPE_READERS));
    return tx.company.findMany({
      where: { tenantId: ctx.tenantId, active: true, ...(ids ? { id: { in: ids } } : {}) },
      select: { id: true, nameAr: true, nameEn: true },
      orderBy: { nameEn: "asc" },
    });
  });
}

export async function listHrRequestTypes(
  db: DbClient,
  ctx: TenantContext,
  companyId: string,
): Promise<HrRequestTypeRow[]> {
  requireAny(ctx, TYPE_READERS);
  return inTenant(db, ctx, async (tx) => {
    const reach = await reachCompanyIds(tx, ctx, await reachOf(tx, ctx, TYPE_READERS));
    if (reach && !reach.includes(companyId)) throw new DomainError("NOT_FOUND");
    const rows = await tx.hrRequestType.findMany({
      where: { tenantId: ctx.tenantId, companyId },
      orderBy: [{ active: "desc" }, { code: "asc" }],
    });
    return rows.map(typeRow);
  });
}

export async function getHrRequestType(db: DbClient, ctx: TenantContext, typeId: string): Promise<HrRequestTypeRow> {
  requirePermission(ctx, "hr_request.type.manage");
  return inTenant(db, ctx, async (tx) => {
    const t = await tx.hrRequestType.findFirst({ where: { tenantId: ctx.tenantId, id: typeId } });
    if (!t) throw new DomainError("NOT_FOUND");
    requirePermission(ctx, "hr_request.type.manage", companyTarget(t.companyId));
    return typeRow(t);
  });
}

const typeFields = (input: Omit<HrRequestTypeUpdateInput, "typeId" | "expectedVersion" | "active">) => ({
  nameAr: input.nameAr,
  nameEn: input.nameEn,
  descriptionAr: input.descriptionAr,
  descriptionEn: input.descriptionEn,
  requiresResponseFile: input.requiresResponseFile,
  formSchema: input.formSchema,
});

export async function createHrRequestType(
  db: DbClient,
  ctx: TenantContext,
  input: HrRequestTypeCreateInput,
): Promise<{ id: string }> {
  requirePermission(ctx, "hr_request.type.manage", companyTarget(input.companyId));
  return inTenant(db, ctx, async (tx) => {
    const company = await findCompany(tx, ctx.tenantId, input.companyId);
    if (!company.active) throw new DomainError("BUSINESS_RULE", "errors.payroll.companyInactive");
    const data = typeFields(input);
    try {
      const t = await tx.hrRequestType.create({
        data: {
          tenantId: ctx.tenantId,
          companyId: input.companyId,
          code: input.code,
          ...data,
          formSchema: json(data.formSchema),
          createdBy: ctx.userId,
        },
        select: { id: true },
      });
      await audit(tx, ctx, {
        action: "hr_request_type.create",
        entityType: "hr_request_type",
        entityId: t.id,
        changes: { companyId: input.companyId, code: input.code, ...data },
      });
      return t;
    } catch (error) {
      if (isUniqueViolation(error)) throw new DomainError("BUSINESS_RULE", "errors.org.codeTaken");
      throw error;
    }
  });
}

/** Changes apply to new requests; submitted ones keep the answers they were given. */
export async function updateHrRequestType(
  db: DbClient,
  ctx: TenantContext,
  input: HrRequestTypeUpdateInput,
): Promise<void> {
  requirePermission(ctx, "hr_request.type.manage");
  await inTenant(db, ctx, async (tx) => {
    await tx.$queryRaw`SELECT id FROM hr_request_type WHERE tenant_id = ${ctx.tenantId}::uuid AND id = ${input.typeId}::uuid FOR UPDATE`;
    const t = await tx.hrRequestType.findFirst({ where: { tenantId: ctx.tenantId, id: input.typeId } });
    if (!t) throw new DomainError("NOT_FOUND");
    requirePermission(ctx, "hr_request.type.manage", companyTarget(t.companyId));
    if (input.expectedVersion !== undefined && input.expectedVersion !== t.version) throw new DomainError("CONFLICT");
    const before = typeRow(t);
    const data = typeFields(input);
    const changes = diff(
      { ...typeFields(before), formSchema: JSON.stringify(before.formSchema), active: before.active },
      { ...data, formSchema: JSON.stringify(data.formSchema), active: input.active },
    );
    if (Object.keys(changes).length === 0) return;
    await tx.hrRequestType.update({
      where: { id: t.id },
      data: { ...data, formSchema: json(data.formSchema), active: input.active, version: { increment: 1 } },
    });
    await audit(tx, ctx, { action: "hr_request_type.update", entityType: "hr_request_type", entityId: t.id, changes });
  });
}

// --- Submitting ----------------------------------------------------------------------------------

/** The member's own employee record, employed today, with its company. */
async function selfPosition(tx: Tx, ctx: TenantContext) {
  requirePermission(ctx, "self.hr_request.submit");
  if (!ctx.employeeId) throw new DomainError("BUSINESS_RULE", "errors.attendance.noEmployee");
  const position = (await positionsOf(tx, ctx.tenantId, [ctx.employeeId], todayOf(ctx))).get(ctx.employeeId);
  const employee = await tx.employee.findFirst({
    where: { tenantId: ctx.tenantId, id: ctx.employeeId, deletedAt: null },
    select: { status: true },
  });
  if (!position || !employee || employee.status === "exited")
    throw new DomainError("BUSINESS_RULE", "errors.payroll.notEmployed");
  return { employeeId: ctx.employeeId, position };
}

/** The types the member can request: their company's active ones. */
export async function requestableHrRequestTypes(db: DbClient, ctx: TenantContext): Promise<HrRequestTypeRow[]> {
  return inTenant(db, ctx, async (tx) => {
    const { position } = await selfPosition(tx, ctx);
    const rows = await tx.hrRequestType.findMany({
      where: { tenantId: ctx.tenantId, companyId: position.companyId, active: true },
      orderBy: { nameEn: "asc" },
    });
    return rows.map(typeRow);
  });
}

/** HR admins approve (owners when there are none, D66). */
export async function hrSteps(tx: Tx, tenantId: string): Promise<Step[]> {
  const hr = await tx.role.findFirst({
    where: { tenantId, templateCode: "hr_admin", active: true },
    select: { id: true },
  });
  // An HR admin role with nobody in it falls back to account owners in the engine.
  if (!hr) throw new DomainError("BUSINESS_RULE", "errors.workflow.noApprover");
  return [{ resolver: { kind: "role", roleId: hr.id }, mode: "single" }];
}

export async function submitHrRequest(
  db: DbClient,
  ctx: TenantContext,
  input: HrRequestSubmitInput,
): Promise<{ requestId: string; status: "pending" | "approved" | "fulfilled" }> {
  return inTenant(db, ctx, async (tx) => {
    const { employeeId, position } = await selfPosition(tx, ctx);
    const type = await tx.hrRequestType.findFirst({
      where: { tenantId: ctx.tenantId, id: input.typeId, companyId: position.companyId, active: true },
    });
    if (!type) throw new DomainError("VALIDATION", undefined, undefined, { typeId: ["errors.hrRequests.type"] });
    const parsed = hrRequestAnswers(formOf(type.formSchema)).safeParse(input.answers);
    if (!parsed.success) {
      const fieldErrors: Record<string, string[]> = {};
      for (const issue of parsed.error.issues) {
        const key = `answers.${String(issue.path[0] ?? "")}`;
        (fieldErrors[key] ??= []).push(issue.message);
      }
      throw new DomainError("VALIDATION", undefined, undefined, fieldErrors);
    }
    const request = await tx.hrRequest.create({
      data: {
        tenantId: ctx.tenantId,
        companyId: position.companyId,
        employeeId,
        typeId: type.id,
        payload: json(parsed.data),
        requestedBy: ctx.membershipId,
      },
      select: { id: true },
    });
    await ensureDefaultDefinition(tx, ctx, {
      subjectType: HR_REQUEST_SUBJECT,
      nameAr: "طلب إلى الموارد البشرية",
      nameEn: "HR request",
      steps: await hrSteps(tx, ctx.tenantId),
    });
    const started = await startWorkflow(tx, ctx, {
      subjectType: HR_REQUEST_SUBJECT,
      subjectId: request.id,
      attrs: { companyId: position.companyId, branchId: position.branchId, requestType: type.code },
      employeeId,
      companyId: position.companyId,
    });
    await tx.hrRequest.update({ where: { id: request.id }, data: { workflowInstanceId: started.instanceId } });
    await audit(tx, ctx, {
      action: "hr_request.submit",
      entityType: "hr_request",
      entityId: request.id,
      changes: { typeId: type.id, code: type.code },
    });
    if (started.status === "approved") {
      const status = await approveRequest(tx, ctx, request.id);
      return { requestId: request.id, status };
    }
    return { requestId: request.id, status: "pending" };
  });
}

/** Approved: complete at once when the type needs no response document. */
async function approveRequest(tx: Tx, ctx: TenantContext, requestId: string): Promise<"approved" | "fulfilled"> {
  const r = await tx.hrRequest.findFirst({
    where: { tenantId: ctx.tenantId, id: requestId },
    select: { status: true, type: { select: { requiresResponseFile: true } } },
  });
  if (!r || r.status !== "pending") return "approved";
  const fulfilled = !r.type.requiresResponseFile;
  await tx.hrRequest.updateMany({
    where: { tenantId: ctx.tenantId, id: requestId, status: "pending" },
    data: fulfilled
      ? { status: "fulfilled", fulfilledAt: ctx.now(), fulfilledBy: ctx.userId, version: { increment: 1 } }
      : { status: "approved", version: { increment: 1 } },
  });
  return fulfilled ? "fulfilled" : "approved";
}

export async function withdrawHrRequest(db: DbClient, ctx: TenantContext, requestId: string): Promise<void> {
  const r = await inTenant(db, ctx, (tx) =>
    tx.hrRequest.findFirst({ where: { tenantId: ctx.tenantId, id: requestId } }),
  );
  if (!r || r.requestedBy !== ctx.membershipId) throw new DomainError("NOT_FOUND");
  if (r.status !== "pending" || !r.workflowInstanceId)
    throw new DomainError("BUSINESS_RULE", "errors.payroll.notPending");
  await cancelInstance(db, ctx, { instanceId: r.workflowInstanceId });
}

// --- Reading -------------------------------------------------------------------------------------

export type HrRequestListRow = {
  id: string;
  employeeId: string;
  employeeNumber: string;
  employeeNameAr: string;
  employeeNameEn: string;
  typeNameAr: string;
  typeNameEn: string;
  status: string;
  createdAt: Date;
  fulfilledAt: Date | null;
};

/** HR's queue: requests of employees in reach of `hr_request.view`, newest first. */
export async function listHrRequests(
  db: DbClient,
  ctx: TenantContext,
  query: { status?: string; page: number },
): Promise<{ rows: HrRequestListRow[]; total: number }> {
  requirePermission(ctx, "hr_request.view");
  return inTenant(db, ctx, async (tx) => {
    const filter = await listFilter(tx, ctx, ["hr_request.view"]);
    if (!filter) return { rows: [], total: 0 };
    const status = query.status ? Prisma.sql`AND r.status = ${query.status}::hr_request_status` : Prisma.empty;
    const base = Prisma.sql`
      FROM hr_request r
      JOIN employee e ON e.tenant_id = r.tenant_id AND e.id = r.employee_id
      JOIN p ON p.employee_id = e.id
     WHERE r.tenant_id = ${ctx.tenantId}::uuid AND ${filter.sql} ${status}`;
    const [count] = await tx.$queryRaw<{ n: number }[]>`
      WITH p AS (${positionsSql(ctx.tenantId, todayOf(ctx))}) SELECT count(*)::int AS n ${base}`;
    const ids = await tx.$queryRaw<{ id: string }[]>`
      WITH p AS (${positionsSql(ctx.tenantId, todayOf(ctx))})
      SELECT r.id::text AS id ${base}
       ORDER BY (r.status IN ('pending', 'approved')) DESC, r.created_at DESC
       LIMIT ${HR_REQUESTS_PAGE} OFFSET ${(query.page - 1) * HR_REQUESTS_PAGE}`;
    const rows = await tx.hrRequest.findMany({
      where: { tenantId: ctx.tenantId, id: { in: ids.map((i) => i.id) } },
      include: {
        employee: {
          select: {
            employeeNumber: true,
            firstNameAr: true,
            familyNameAr: true,
            firstNameEn: true,
            familyNameEn: true,
          },
        },
        type: { select: { nameAr: true, nameEn: true } },
      },
    });
    const byId = new Map(rows.map((r) => [r.id, r]));
    return {
      total: count?.n ?? 0,
      rows: ids.flatMap(({ id }) => {
        const r = byId.get(id);
        return r ? [listRow(r)] : [];
      }),
    };
  });
}

type ListSource = Prisma.HrRequestGetPayload<{
  include: {
    employee: {
      select: { employeeNumber: true; firstNameAr: true; familyNameAr: true; firstNameEn: true; familyNameEn: true };
    };
    type: { select: { nameAr: true; nameEn: true } };
  };
}>;

const listRow = (r: ListSource): HrRequestListRow => ({
  id: r.id,
  employeeId: r.employeeId,
  employeeNumber: r.employee.employeeNumber,
  employeeNameAr: `${r.employee.firstNameAr} ${r.employee.familyNameAr}`,
  employeeNameEn: `${r.employee.firstNameEn} ${r.employee.familyNameEn}`,
  typeNameAr: r.type.nameAr,
  typeNameEn: r.type.nameEn,
  status: r.status,
  createdAt: r.createdAt,
  fulfilledAt: r.fulfilledAt,
});

/** The member's own requests, newest first. */
export async function listMyHrRequests(db: DbClient, ctx: TenantContext): Promise<HrRequestListRow[]> {
  requirePermission(ctx, "self.hr_request.submit");
  if (!ctx.employeeId) return [];
  const employeeId = ctx.employeeId;
  return inTenant(db, ctx, async (tx) => {
    const rows = await tx.hrRequest.findMany({
      where: { tenantId: ctx.tenantId, employeeId },
      orderBy: { createdAt: "desc" },
      take: 100,
      include: {
        employee: {
          select: {
            employeeNumber: true,
            firstNameAr: true,
            familyNameAr: true,
            firstNameEn: true,
            familyNameEn: true,
          },
        },
        type: { select: { nameAr: true, nameEn: true } },
      },
    });
    return rows.map(listRow);
  });
}

export type HrRequestDetail = HrRequestListRow & {
  version: number;
  answers: {
    key: string;
    labelAr: string;
    labelEn: string;
    kind: string;
    value: string | null;
    display: string | null;
  }[];
  requiresResponseFile: boolean;
  workflowInstanceId: string | null;
  responseNote: string | null;
  hasResponseFile: boolean;
  own: boolean;
  canFulfil: boolean;
  canWithdraw: boolean;
};

/** Loads a request the member may read: HR with `hr_request.view` at the employee, or their own. */
async function readableRequest(tx: Tx, ctx: TenantContext, requestId: string) {
  const codes: PermissionCode[] = ["hr_request.view", "self.hr_request.submit"];
  if (!codes.some((c) => allows(ctx, c))) requirePermission(ctx, "hr_request.view");
  const r = await tx.hrRequest.findFirst({
    where: { tenantId: ctx.tenantId, id: requestId },
    include: {
      employee: {
        select: { employeeNumber: true, firstNameAr: true, familyNameAr: true, firstNameEn: true, familyNameEn: true },
      },
      type: true,
    },
  });
  if (!r) throw new DomainError("NOT_FOUND");
  const own = ctx.employeeId !== null && r.employeeId === ctx.employeeId;
  const { target } = await employeeTarget(tx, ctx, r.employeeId);
  const staff = may(ctx, "hr_request.view", target);
  if (!own && !staff) throw new DomainError("NOT_FOUND");
  return { r, own, staff, canFulfil: may(ctx, "hr_request.fulfil", target) };
}

function answersOf(schema: HrRequestFormSchema, payload: unknown): HrRequestDetail["answers"] {
  const values = (payload && typeof payload === "object" ? payload : {}) as Record<string, unknown>;
  return schema.fields.map((f) => {
    const raw = values[f.key];
    const value = raw === undefined || raw === null ? null : String(raw);
    const option = f.kind === "select" ? f.options?.find((o) => o.value === value) : undefined;
    return {
      key: f.key,
      labelAr: f.labelAr,
      labelEn: f.labelEn,
      kind: f.kind,
      value,
      display: option ? `${option.labelAr} · ${option.labelEn}` : value,
    };
  });
}

export async function getHrRequest(db: DbClient, ctx: TenantContext, requestId: string): Promise<HrRequestDetail> {
  return inTenant(db, ctx, async (tx) => {
    const { r, own, canFulfil } = await readableRequest(tx, ctx, requestId);
    return {
      ...listRow(r),
      version: r.version,
      answers: answersOf(formOf(r.type.formSchema), r.payload),
      requiresResponseFile: r.type.requiresResponseFile,
      workflowInstanceId: r.workflowInstanceId,
      responseNote: r.responseNote,
      hasResponseFile: r.responseFileId !== null,
      own,
      canFulfil: canFulfil && r.status === "approved",
      canWithdraw: r.requestedBy === ctx.membershipId && r.status === "pending",
    };
  });
}

/** A short-lived link to the response document, for the employee and HR; every opening is audited. */
export async function hrResponseLink(
  db: DbClient,
  ctx: TenantContext,
  input: { requestId: string; disposition: "inline" | "attachment" },
): Promise<{ url: string }> {
  const file = await inTenant(db, ctx, async (tx) => {
    const { r } = await readableRequest(tx, ctx, input.requestId);
    if (!r.responseFileId || r.status !== "fulfilled") throw new DomainError("NOT_FOUND");
    const f = await tx.fileObject.findFirst({
      where: { tenantId: ctx.tenantId, id: r.responseFileId, state: "active" },
      select: { storageKey: true, mimeType: true, originalName: true },
    });
    if (!f) throw new DomainError("NOT_FOUND");
    await audit(tx, ctx, {
      action: input.disposition === "inline" ? "hr_request.response.view" : "hr_request.response.download",
      entityType: "hr_request",
      entityId: r.id,
    });
    return f;
  });
  return { url: await signedLink(ctx.tenantId, file, input.disposition) };
}

// --- Fulfilment ----------------------------------------------------------------------------------

async function fulfillable(tx: Tx, ctx: TenantContext, requestId: string, lock = false) {
  requirePermission(ctx, "hr_request.fulfil");
  if (lock)
    await tx.$queryRaw`SELECT id FROM hr_request WHERE tenant_id = ${ctx.tenantId}::uuid AND id = ${requestId}::uuid FOR UPDATE`;
  const r = await tx.hrRequest.findFirst({ where: { tenantId: ctx.tenantId, id: requestId }, include: { type: true } });
  if (!r) throw new DomainError("NOT_FOUND");
  const { target } = await employeeTarget(tx, ctx, r.employeeId);
  requirePermission(ctx, "hr_request.fulfil", target);
  if (r.status !== "approved") throw new DomainError("BUSINESS_RULE", "errors.hrRequests.notApproved");
  return r;
}

export async function requestResponseUpload(
  db: DbClient,
  ctx: TenantContext,
  input: { requestId: string; fileName: string; contentType: string; size: number },
): Promise<{ fileId: string; uploadUrl: string }> {
  const file = await inTenant(db, ctx, async (tx) => {
    await fulfillable(tx, ctx, input.requestId);
    return createPendingFile(tx, ctx, {
      area: "documents",
      purpose: "hr_request_response",
      fileName: input.fileName,
      contentType: input.contentType,
      size: input.size,
    });
  });
  return { fileId: file.id, uploadUrl: await presignUpload(file, input.contentType, input.size) };
}

/** HR completes an approved request, with the response document when the type needs one. */
export async function fulfilHrRequest(db: DbClient, ctx: TenantContext, input: HrRequestFulfilInput): Promise<void> {
  const file = input.fileId
    ? await verifyPendingFile(db, ctx, {
        fileId: input.fileId,
        purpose: "hr_request_response",
        maxBytes: DOCUMENT_MAX_BYTES,
      })
    : null;
  await inTenant(db, ctx, async (tx) => {
    const r = await fulfillable(tx, ctx, input.requestId, true);
    if (r.type.requiresResponseFile && !file)
      throw new DomainError("VALIDATION", "errors.hrRequests.fileRequired", undefined, {
        fileId: ["errors.hrRequests.fileRequired"],
      });
    if (file) await activateFile(tx, ctx, file.id);
    await tx.hrRequest.update({
      where: { id: r.id },
      data: {
        status: "fulfilled",
        responseFileId: file?.id ?? null,
        responseNote: input.note ?? null,
        fulfilledBy: ctx.userId,
        fulfilledAt: ctx.now(),
        version: { increment: 1 },
      },
    });
    await notify(tx, ctx.tenantId, {
      recipientMembershipId: r.requestedBy,
      category: "requests",
      eventCode: "engagement.hrRequestFulfilled",
      params: { typeAr: r.type.nameAr, typeEn: r.type.nameEn },
      entityType: "hr_request",
      entityId: r.id,
      linkPath: `/requests/${r.id}`,
    });
    await audit(tx, ctx, {
      action: "hr_request.fulfil",
      entityType: "hr_request",
      entityId: r.id,
      changes: { status: ["approved", "fulfilled"], fileId: file?.id ?? null },
    });
  });
}

// --- Workflow ------------------------------------------------------------------------------------

async function describeHrRequest(tx: Tx, ctx: TenantContext, requestId: string): Promise<SubjectDetail[]> {
  const r = await tx.hrRequest.findFirst({ where: { tenantId: ctx.tenantId, id: requestId }, include: { type: true } });
  if (!r) return [];
  return [
    { label: "hrRequests.fields.type", value: `${r.type.nameAr} · ${r.type.nameEn}`, kind: "text" },
    ...answersOf(formOf(r.type.formSchema), r.payload).map((a): SubjectDetail => ({
      label: "hrRequests.fields.answer",
      value: `${a.labelAr} · ${a.labelEn}: ${a.display ?? "—"}`,
      kind: "text",
    })),
  ];
}

registerSubject(HR_REQUEST_SUBJECT, {
  linkPath: (id) => `/requests/${id}`,
  describe: describeHrRequest,
  onFinished: async (tx, ctx, finished) => {
    if (finished.status === "changes_requested") return;
    if (finished.status === "approved") {
      await approveRequest(tx, ctx, finished.subjectId);
      return;
    }
    await tx.hrRequest.updateMany({
      where: { tenantId: ctx.tenantId, id: finished.subjectId, status: "pending" },
      data: { status: finished.status, version: { increment: 1 } },
    });
  },
});
