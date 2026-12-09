import "server-only";
import { expiryStatus } from "@dmhr/business-logic";
import { type DbClient, Prisma, type Tx } from "@dmhr/database";
import type { PermissionCode, Target } from "@dmhr/permissions";
import {
  DOCUMENT_MAX_BYTES,
  DOCUMENT_TYPES,
  type DocumentCategoryInput,
  type DocumentUpdateInput,
  type DocumentUploadInput,
} from "@dmhr/validation";
import { audit, diff } from "../audit";
import { type TenantContext, allows, inTenant, requirePermission } from "../context";
import { DomainError } from "../result";
import { day, employeeTarget, iso, isoOrNull, may, positionsSql, reachSql, todayOf } from "./employees/access";
import { fullNameAr, fullNameEn } from "./employees/employees";
import { activateFile, createPendingFile, presignUpload, signedLink, verifyPendingFile } from "./files";
import { notify } from "./notifications";
import { type Reach, findCompany, isUniqueViolation, reachOf } from "./organization/scope";

/**
 * Documents (MODULES F). Files are private; every view and download goes through a signed
 * link of at most 5 minutes, issued after the permission check and audited. A category's
 * sensitivity adds a permission: identity documents need document.identity.view and
 * confidential ones document.confidential.view, at the owner's position. Employees see their
 * own documents and upload the ones HR requested (D46).
 */

type Sensitivity = "normal" | "identity" | "confidential";
const SENSITIVE_CODE: Record<Exclude<Sensitivity, "normal">, PermissionCode> = {
  identity: "document.identity.view",
  confidential: "document.confidential.view",
};

function sensitivityAllows(ctx: TenantContext, sensitivity: Sensitivity, target: Target): boolean {
  return sensitivity === "normal" || may(ctx, SENSITIVE_CODE[sensitivity], target);
}

type Owner = { ownerType: "employee" | "company"; employeeId: string | null; companyId: string | null };

/** The owner's position as a target, and whether the member is the employee themself. */
async function ownerAccess(tx: Tx, ctx: TenantContext, owner: Owner): Promise<{ target: Target; self: boolean }> {
  if (owner.ownerType === "company") {
    await findCompany(tx, ctx.tenantId, owner.companyId!);
    return { target: { companyId: owner.companyId }, self: false };
  }
  const employee = await tx.employee.findFirst({
    where: { tenantId: ctx.tenantId, id: owner.employeeId!, deletedAt: null },
    select: { id: true },
  });
  if (!employee) throw new DomainError("NOT_FOUND");
  const { target } = await employeeTarget(tx, ctx, employee.id);
  return { target, self: ctx.employeeId !== null && ctx.employeeId === employee.id };
}

type Rights = { view: boolean; upload: boolean; remove: boolean; uploadRequested: boolean };

function rightsFor(
  ctx: TenantContext,
  access: { target: Target; self: boolean },
  sensitivity: Sensitivity,
  doc?: { requestedAt: Date | null; currentVersionId: string | null },
): Rights {
  const sens = sensitivityAllows(ctx, sensitivity, access.target);
  const selfView = access.self && allows(ctx, "self.document.view");
  return {
    view: selfView || (may(ctx, "document.view", access.target) && sens),
    upload: may(ctx, "document.upload", access.target) && sens,
    remove: may(ctx, "document.delete", access.target) && sens,
    uploadRequested:
      access.self &&
      allows(ctx, "self.document.upload_requested") &&
      !!doc?.requestedAt &&
      doc.currentVersionId === null,
  };
}

/** Throws like requirePermission: no permission at all is FORBIDDEN, out of reach NOT_FOUND. */
function deny(ctx: TenantContext, code: PermissionCode): never {
  const any: PermissionCode[] = [code, "self.document.view", "self.document.upload_requested"];
  if (any.some((c) => allows(ctx, c))) throw new DomainError("NOT_FOUND");
  requirePermission(ctx, code);
  throw new DomainError("FORBIDDEN");
}

async function loadDocument(tx: Tx, ctx: TenantContext, documentId: string, lock = false) {
  if (lock) {
    await tx.$queryRaw`SELECT id FROM document WHERE tenant_id = ${ctx.tenantId}::uuid AND id = ${documentId}::uuid FOR UPDATE`;
  }
  const doc = await tx.document.findFirst({
    where: { tenantId: ctx.tenantId, id: documentId, deletedAt: null },
    include: { category: true },
  });
  if (!doc) throw new DomainError("NOT_FOUND");
  const access = await ownerAccess(tx, ctx, doc);
  return { doc, access, rights: rightsFor(ctx, access, doc.category.sensitivity, doc) };
}

// ---------------------------------------------------------------------------------------
// Categories
// ---------------------------------------------------------------------------------------

export type DocumentCategoryView = {
  id: string;
  code: string;
  nameAr: string;
  nameEn: string;
  tracksExpiry: boolean;
  reminderOffsets: number[];
  sensitivity: Sensitivity;
  appliesTo: "employee" | "company";
  presetCode: string | null;
  active: boolean;
};

export async function listDocumentCategories(db: DbClient, ctx: TenantContext): Promise<DocumentCategoryView[]> {
  const readers: PermissionCode[] = ["document.view", "document.category.manage", "self.document.view"];
  if (!readers.some((c) => allows(ctx, c))) requirePermission(ctx, "document.view");
  return inTenant(db, ctx, (tx) =>
    tx.documentCategory.findMany({
      where: { tenantId: ctx.tenantId },
      orderBy: [{ active: "desc" }, { presetCode: { sort: "asc", nulls: "last" } }, { nameEn: "asc" }],
      select: {
        id: true,
        code: true,
        nameAr: true,
        nameEn: true,
        tracksExpiry: true,
        reminderOffsets: true,
        sensitivity: true,
        appliesTo: true,
        presetCode: true,
        active: true,
      },
    }),
  );
}

export async function saveDocumentCategory(db: DbClient, ctx: TenantContext, input: DocumentCategoryInput) {
  requirePermission(ctx, "document.category.manage");
  try {
    return await inTenant(db, ctx, async (tx) => {
      const data = {
        nameAr: input.nameAr,
        nameEn: input.nameEn,
        tracksExpiry: input.tracksExpiry,
        reminderOffsets: input.tracksExpiry ? input.reminderOffsets : [],
        sensitivity: input.sensitivity,
        appliesTo: input.appliesTo,
      };
      if (input.id) {
        const before = await tx.documentCategory.findFirst({ where: { tenantId: ctx.tenantId, id: input.id } });
        if (!before) throw new DomainError("NOT_FOUND");
        // A preset keeps its code (identity documents and imports find it by preset).
        const code = before.presetCode ? before.code : input.code;
        if (
          data.appliesTo !== before.appliesTo &&
          (await tx.document.count({ where: { categoryId: before.id } })) > 0
        ) {
          throw new DomainError("BUSINESS_RULE", "errors.documents.categoryInUse");
        }
        await tx.documentCategory.update({ where: { id: before.id }, data: { ...data, code } });
        await audit(tx, ctx, {
          action: "document_category.update",
          entityType: "document_category",
          entityId: before.id,
          changes: diff(before as unknown as Record<string, unknown>, { ...data, code }),
        });
        return { id: before.id };
      }
      const created = await tx.documentCategory.create({
        data: { tenantId: ctx.tenantId, code: input.code, ...data },
        select: { id: true },
      });
      await audit(tx, ctx, {
        action: "document_category.create",
        entityType: "document_category",
        entityId: created.id,
        changes: { code: input.code, ...data },
      });
      return created;
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw new DomainError("CONFLICT", "errors.documents.categoryCodeTaken");
    throw error;
  }
}

export async function setDocumentCategoryActive(db: DbClient, ctx: TenantContext, id: string, active: boolean) {
  requirePermission(ctx, "document.category.manage");
  await inTenant(db, ctx, async (tx) => {
    const updated = await tx.documentCategory.updateMany({ where: { tenantId: ctx.tenantId, id }, data: { active } });
    if (updated.count === 0) throw new DomainError("NOT_FOUND");
    await audit(tx, ctx, {
      action: active ? "document_category.activate" : "document_category.deactivate",
      entityType: "document_category",
      entityId: id,
    });
  });
}

// ---------------------------------------------------------------------------------------
// Lists
// ---------------------------------------------------------------------------------------

export type DocumentStatus = "valid" | "expiring" | "expired" | "requested" | "none";

export type DocumentItem = {
  id: string;
  title: string;
  number: string | null;
  category: { id: string; nameAr: string; nameEn: string; sensitivity: Sensitivity };
  issueDate: string | null;
  expiryDate: string | null;
  expiryHijri: string | null;
  status: DocumentStatus;
  requestNote: string | null;
  current: { versionId: string; version: number; fileName: string; mimeType: string; size: number; at: Date } | null;
  versions: number;
  version: number;
  can: Rights;
};

function statusOf(
  doc: { expiryDate: Date | null; requestedAt: Date | null; currentVersionId: string | null },
  category: { tracksExpiry: boolean; reminderOffsets: number[] },
  today: string,
): DocumentStatus {
  if (doc.requestedAt && !doc.currentVersionId) return "requested";
  if (!category.tracksExpiry || !doc.expiryDate) return "none";
  return expiryStatus(iso(doc.expiryDate), today, category.reminderOffsets);
}

async function documentItems(tx: Tx, ctx: TenantContext, owner: Owner): Promise<DocumentItem[]> {
  const access = await ownerAccess(tx, ctx, owner);
  const docs = await tx.document.findMany({
    where: {
      tenantId: ctx.tenantId,
      deletedAt: null,
      ...(owner.ownerType === "employee" ? { employeeId: owner.employeeId } : { companyId: owner.companyId }),
    },
    include: {
      category: true,
      currentVersion: {
        select: {
          id: true,
          version: true,
          createdAt: true,
          file: { select: { originalName: true, mimeType: true, sizeBytes: true } },
        },
      },
      _count: { select: { versions: true } },
    },
    orderBy: [{ category: { nameEn: "asc" } }, { createdAt: "desc" }],
  });
  const today = todayOf(ctx);
  const visible = docs
    .map((d) => ({ d, rights: rightsFor(ctx, access, d.category.sensitivity, d) }))
    .filter((x) => x.rights.view);
  if (!visible.length && !rightsFor(ctx, access, "normal").view && !rightsFor(ctx, access, "normal").upload) {
    deny(ctx, "document.view");
  }
  const sensitive = visible.filter((x) => x.d.category.sensitivity !== "normal" && !access.self);
  if (sensitive.length > 0) {
    await audit(tx, ctx, {
      action: "document.sensitive_list",
      entityType: owner.ownerType,
      entityId: owner.employeeId ?? owner.companyId,
      changes: { documents: sensitive.map((x) => x.d.id) },
    });
  }
  return visible.map(({ d, rights }) => ({
    id: d.id,
    title: d.title,
    number: d.number,
    category: {
      id: d.category.id,
      nameAr: d.category.nameAr,
      nameEn: d.category.nameEn,
      sensitivity: d.category.sensitivity,
    },
    issueDate: isoOrNull(d.issueDate),
    expiryDate: isoOrNull(d.expiryDate),
    expiryHijri: d.expiryHijri,
    status: statusOf(d, d.category, today),
    requestNote: d.requestNote,
    current: d.currentVersion
      ? {
          versionId: d.currentVersion.id,
          version: d.currentVersion.version,
          fileName: d.currentVersion.file.originalName,
          mimeType: d.currentVersion.file.mimeType,
          size: d.currentVersion.file.sizeBytes,
          at: d.currentVersion.createdAt,
        }
      : null,
    versions: d._count.versions,
    version: d.version,
    can: rights,
  }));
}

export async function listEmployeeDocuments(db: DbClient, ctx: TenantContext, employeeId: string) {
  return inTenant(db, ctx, async (tx) => {
    const items = await documentItems(tx, ctx, { ownerType: "employee", employeeId, companyId: null });
    const access = await ownerAccess(tx, ctx, { ownerType: "employee", employeeId, companyId: null });
    return {
      items,
      canUpload: may(ctx, "document.upload", access.target),
      canRequest: may(ctx, "document.upload", access.target),
    };
  });
}

export async function listCompanyDocuments(db: DbClient, ctx: TenantContext, companyId: string) {
  return inTenant(db, ctx, async (tx) => {
    const items = await documentItems(tx, ctx, { ownerType: "company", employeeId: null, companyId });
    return { items, canUpload: may(ctx, "document.upload", { companyId }) };
  });
}

/** Versions of one document, newest first (document history, MODULES F). */
export async function listDocumentVersions(db: DbClient, ctx: TenantContext, documentId: string) {
  return inTenant(db, ctx, async (tx) => {
    const { doc, rights } = await loadDocument(tx, ctx, documentId);
    if (!rights.view) deny(ctx, "document.view");
    const versions = await tx.documentVersion.findMany({
      where: { tenantId: ctx.tenantId, documentId: doc.id },
      orderBy: { version: "desc" },
      select: {
        id: true,
        version: true,
        note: true,
        createdAt: true,
        file: { select: { originalName: true, mimeType: true, sizeBytes: true } },
      },
    });
    return versions.map((v) => ({
      id: v.id,
      version: v.version,
      note: v.note,
      at: v.createdAt,
      fileName: v.file.originalName,
      mimeType: v.file.mimeType,
      size: v.file.sizeBytes,
      current: v.id === doc.currentVersionId,
    }));
  });
}

// ---------------------------------------------------------------------------------------
// Upload: new document, new version, or the file HR requested
// ---------------------------------------------------------------------------------------

async function checkUpload(tx: Tx, ctx: TenantContext, input: DocumentUploadInput) {
  if (input.mode === "version") {
    const { doc, rights } = await loadDocument(tx, ctx, input.documentId, true);
    if (!rights.upload && !rights.uploadRequested) deny(ctx, "document.upload");
    return { sensitivity: doc.category.sensitivity, doc };
  }
  const category = await tx.documentCategory.findFirst({
    where: { tenantId: ctx.tenantId, id: input.categoryId, active: true },
  });
  if (!category || category.appliesTo !== input.ownerType) throw new DomainError("NOT_FOUND");
  const access = await ownerAccess(tx, ctx, {
    ownerType: input.ownerType,
    employeeId: input.ownerType === "employee" ? input.employeeId : null,
    companyId: input.ownerType === "company" ? input.companyId : null,
  });
  if (!rightsFor(ctx, access, category.sensitivity).upload) deny(ctx, "document.upload");
  return { sensitivity: category.sensitivity, doc: null };
}

export async function requestDocumentUpload(
  db: DbClient,
  ctx: TenantContext,
  input: DocumentUploadInput,
): Promise<{ fileId: string; uploadUrl: string }> {
  const file = await inTenant(db, ctx, async (tx) => {
    const { sensitivity } = await checkUpload(tx, ctx, input);
    return createPendingFile(tx, ctx, {
      area: sensitivity === "identity" ? "identity" : "documents",
      purpose: "document",
      fileName: input.fileName,
      contentType: input.contentType,
      size: input.size,
    });
  });
  return { fileId: file.id, uploadUrl: await presignUpload(file, input.contentType, input.size) };
}

/**
 * Step 2: checks the file (magic bytes, D47), then records it as a new document or the next
 * version. A requested document fulfilled by the employee tells whoever asked for it.
 */
export async function confirmDocumentUpload(
  db: DbClient,
  ctx: TenantContext,
  input: DocumentUploadInput,
  fileId: string,
): Promise<{ documentId: string }> {
  await inTenant(db, ctx, (tx) => checkUpload(tx, ctx, input));
  const file = await verifyPendingFile(db, ctx, { fileId, purpose: "document", maxBytes: DOCUMENT_MAX_BYTES });
  if (!(DOCUMENT_TYPES as readonly string[]).includes(file.mimeType)) {
    throw new DomainError("BUSINESS_RULE", "errors.files.documentMismatch");
  }
  return inTenant(db, ctx, async (tx) => {
    const { doc } = await checkUpload(tx, ctx, input);
    await activateFile(tx, ctx, file.id);
    let documentId: string;
    let version = 1;
    if (doc) {
      documentId = doc.id;
      const last = await tx.documentVersion.findFirst({
        where: { tenantId: ctx.tenantId, documentId },
        orderBy: { version: "desc" },
        select: { version: true },
      });
      version = (last?.version ?? 0) + 1;
    } else if (input.mode === "new") {
      const created = await tx.document.create({
        data: {
          tenantId: ctx.tenantId,
          ownerType: input.ownerType,
          employeeId: input.ownerType === "employee" ? input.employeeId : null,
          companyId: input.ownerType === "company" ? input.companyId : null,
          categoryId: input.categoryId,
          title: input.title,
          number: input.number,
          issueDate: input.issueDate ? day(input.issueDate) : null,
          expiryDate: input.expiryDate ? day(input.expiryDate) : null,
          expiryHijri: input.expiryHijri,
          createdBy: ctx.userId,
        },
        select: { id: true },
      });
      documentId = created.id;
    } else throw new DomainError("NOT_FOUND");
    const v = await tx.documentVersion.create({
      data: {
        tenantId: ctx.tenantId,
        documentId,
        version,
        fileId: file.id,
        note: input.mode === "version" ? input.note : null,
        uploadedBy: ctx.membershipId,
      },
      select: { id: true },
    });
    await tx.document.update({
      where: { id: documentId },
      data: { currentVersionId: v.id, version: { increment: 1 } },
    });
    await audit(tx, ctx, {
      action: "document.upload",
      entityType: "document",
      entityId: documentId,
      changes: { version, fileId: file.id, size: file.sizeBytes, mimeType: file.mimeType },
    });
    if (doc?.requestedAt && doc.requestedBy && !doc.currentVersionId) {
      await notify(tx, ctx.tenantId, {
        recipientMembershipId: doc.requestedBy,
        category: "documents",
        eventCode: "documents.requestFulfilled",
        params: { title: doc.title },
        entityType: "document",
        entityId: doc.id,
        linkPath: doc.employeeId ? `/employees/${doc.employeeId}/documents` : "/documents",
      });
    }
    return { documentId };
  });
}

// ---------------------------------------------------------------------------------------
// Signed links (≤ 5 minutes), audited
// ---------------------------------------------------------------------------------------

export async function documentLink(
  db: DbClient,
  ctx: TenantContext,
  input: { versionId: string; disposition: "inline" | "attachment" },
): Promise<{ url: string }> {
  const file = await inTenant(db, ctx, async (tx) => {
    const version = await tx.documentVersion.findFirst({
      where: { tenantId: ctx.tenantId, id: input.versionId },
      select: {
        documentId: true,
        version: true,
        file: { select: { storageKey: true, mimeType: true, originalName: true, state: true } },
      },
    });
    if (!version) throw new DomainError("NOT_FOUND");
    const { rights } = await loadDocument(tx, ctx, version.documentId);
    if (!rights.view) deny(ctx, "document.view");
    if (version.file.state !== "active") throw new DomainError("NOT_FOUND");
    await audit(tx, ctx, {
      action: input.disposition === "inline" ? "document.view" : "document.download",
      entityType: "document",
      entityId: version.documentId,
      changes: { version: version.version },
    });
    return version.file;
  });
  return { url: await signedLink(ctx.tenantId, file, input.disposition) };
}

// ---------------------------------------------------------------------------------------
// Details, delete, requests
// ---------------------------------------------------------------------------------------

export async function updateDocument(db: DbClient, ctx: TenantContext, input: DocumentUpdateInput): Promise<void> {
  await inTenant(db, ctx, async (tx) => {
    const { doc, rights } = await loadDocument(tx, ctx, input.documentId, true);
    if (!rights.upload) deny(ctx, "document.upload");
    if (input.expectedVersion && input.expectedVersion !== doc.version) throw new DomainError("CONFLICT");
    const category = await tx.documentCategory.findFirst({
      where: { tenantId: ctx.tenantId, id: input.categoryId, active: true, appliesTo: doc.ownerType },
    });
    if (!category) throw new DomainError("NOT_FOUND");
    const access = await ownerAccess(tx, ctx, doc);
    if (!rightsFor(ctx, access, category.sensitivity).upload) deny(ctx, "document.upload");
    const next = {
      categoryId: category.id,
      title: input.title,
      number: input.number,
      issueDate: input.issueDate ? day(input.issueDate) : null,
      expiryDate: input.expiryDate ? day(input.expiryDate) : null,
      expiryHijri: input.expiryHijri,
    };
    await tx.document.update({ where: { id: doc.id }, data: { ...next, version: { increment: 1 } } });
    await audit(tx, ctx, {
      action: "document.update",
      entityType: "document",
      entityId: doc.id,
      changes: diff(doc as unknown as Record<string, unknown>, next),
    });
  });
}

/** Soft delete with a reason (MODULES F). The files stay as the record. */
export async function deleteDocument(db: DbClient, ctx: TenantContext, input: { documentId: string; reason: string }) {
  await inTenant(db, ctx, async (tx) => {
    const { doc, rights } = await loadDocument(tx, ctx, input.documentId, true);
    if (!rights.remove) deny(ctx, "document.delete");
    await tx.document.update({
      where: { id: doc.id },
      data: {
        deletedAt: ctx.now(),
        deletedReason: input.reason,
        deletedBy: ctx.membershipId,
        version: { increment: 1 },
      },
    });
    await audit(tx, ctx, {
      action: "document.delete",
      entityType: "document",
      entityId: doc.id,
      changes: { reason: input.reason },
    });
  });
}

/** HR asks the employee for a document (D46); the employee is told in the app. */
export async function requestDocumentFromEmployee(
  db: DbClient,
  ctx: TenantContext,
  input: { employeeId: string; categoryId: string; title: string; requestNote: string | null },
): Promise<{ documentId: string }> {
  return inTenant(db, ctx, async (tx) => {
    const category = await tx.documentCategory.findFirst({
      where: { tenantId: ctx.tenantId, id: input.categoryId, active: true, appliesTo: "employee" },
    });
    if (!category) throw new DomainError("NOT_FOUND");
    const access = await ownerAccess(tx, ctx, { ownerType: "employee", employeeId: input.employeeId, companyId: null });
    if (!rightsFor(ctx, access, category.sensitivity).upload) deny(ctx, "document.upload");
    const created = await tx.document.create({
      data: {
        tenantId: ctx.tenantId,
        ownerType: "employee",
        employeeId: input.employeeId,
        categoryId: category.id,
        title: input.title,
        requestedAt: ctx.now(),
        requestedBy: ctx.membershipId,
        requestNote: input.requestNote,
        createdBy: ctx.userId,
      },
      select: { id: true },
    });
    const member = await tx.tenantMembership.findFirst({
      where: { tenantId: ctx.tenantId, employeeId: input.employeeId, status: "active" },
      select: { id: true },
    });
    if (member) {
      await notify(tx, ctx.tenantId, {
        recipientMembershipId: member.id,
        category: "documents",
        eventCode: "documents.requested",
        params: { title: input.title },
        entityType: "document",
        entityId: created.id,
        linkPath: "/me/documents",
      });
    }
    await audit(tx, ctx, {
      action: "document.request",
      entityType: "document",
      entityId: created.id,
      changes: { employeeId: input.employeeId, categoryId: category.id, title: input.title },
    });
    return { documentId: created.id };
  });
}

// ---------------------------------------------------------------------------------------
// Expiry dashboard (MODULES F)
// ---------------------------------------------------------------------------------------

export const EXPIRY_PAGE = 50;

export type ExpiryRow = {
  id: string;
  title: string;
  category: { nameAr: string; nameEn: string };
  expiryDate: string | null;
  status: DocumentStatus;
  owner:
    | { type: "employee"; id: string; number: string; nameAr: string; nameEn: string }
    | { type: "company"; id: string; nameAr: string; nameEn: string };
};

function visibilitySql(view: Reach, identity: Reach, confidential: Reach): Prisma.Sql {
  const none = Prisma.sql`FALSE`;
  const has = (r: Reach) => r.all || r.companyIds.length + r.branchIds.length + r.departmentIds.length > 0;
  const emp = (r: Reach) => (has(r) ? reachSql(r, "p") : none);
  const comp = (r: Reach) =>
    r.all ? Prisma.sql`TRUE` : r.companyIds.length ? Prisma.sql`d.company_id = ANY(${r.companyIds}::uuid[])` : none;
  const level = (forOwner: (r: Reach) => Prisma.Sql) => Prisma.sql`(
      (c.sensitivity = 'normal' AND ${forOwner(view)})
   OR (c.sensitivity = 'identity' AND ${forOwner(view)} AND ${forOwner(identity)})
   OR (c.sensitivity = 'confidential' AND ${forOwner(view)} AND ${forOwner(confidential)}))`;
  return Prisma.sql`((d.owner_type = 'employee' AND ${level(emp)}) OR (d.owner_type = 'company' AND ${level(comp)}))`;
}

/**
 * Documents needing attention, in the member's reach: expired, expiring (inside the category's
 * first reminder window) and requested, or all tracked documents. Exited employees' documents
 * are left out.
 */
export async function expiryDashboard(
  db: DbClient,
  ctx: TenantContext,
  query: {
    status: "attention" | "expired" | "expiring" | "requested" | "all";
    categoryId?: string | null;
    page: number;
  },
): Promise<{ items: ExpiryRow[]; total: number; page: number; counts: Record<string, number> }> {
  requirePermission(ctx, "document.view");
  return inTenant(db, ctx, async (tx) => {
    const view = await reachOf(tx, ctx, ["document.view"]);
    const identity = await reachOf(tx, ctx, ["document.identity.view"]);
    const confidential = await reachOf(tx, ctx, ["document.confidential.view"]);
    const today = todayOf(ctx);
    const window = Prisma.sql`(SELECT coalesce(max(x), 0) FROM unnest(c.reminder_offsets) x)`;
    const expired = Prisma.sql`(c.tracks_expiry AND d.expiry_date < ${today}::date)`;
    const expiring = Prisma.sql`(c.tracks_expiry AND d.expiry_date >= ${today}::date
      AND d.expiry_date - ${window} <= ${today}::date)`;
    const requested = Prisma.sql`(d.requested_at IS NOT NULL AND d.current_version_id IS NULL)`;
    const statusSql =
      query.status === "expired"
        ? expired
        : query.status === "expiring"
          ? expiring
          : query.status === "requested"
            ? requested
            : query.status === "all"
              ? Prisma.sql`(c.tracks_expiry AND d.expiry_date IS NOT NULL OR ${requested})`
              : Prisma.sql`(${expired} OR ${expiring} OR ${requested})`;
    const base = Prisma.sql`
      FROM document d
      JOIN document_category c ON c.tenant_id = d.tenant_id AND c.id = d.category_id
      LEFT JOIN employee e ON e.tenant_id = d.tenant_id AND e.id = d.employee_id
      LEFT JOIN (${positionsSql(ctx.tenantId, today)}) p ON p.employee_id = d.employee_id
      LEFT JOIN company co ON co.tenant_id = d.tenant_id AND co.id = d.company_id
     WHERE d.tenant_id = ${ctx.tenantId}::uuid AND d.deleted_at IS NULL
       AND (d.employee_id IS NULL OR (e.deleted_at IS NULL AND e.status <> 'exited'))
       AND ${visibilitySql(view, identity, confidential)}
       ${query.categoryId ? Prisma.sql`AND d.category_id = ${query.categoryId}::uuid` : Prisma.empty}`;
    const counted = await tx.$queryRaw<{ expired: bigint; expiring: bigint; requested: bigint; total: bigint }[]>`
      SELECT count(*) FILTER (WHERE ${expired}) AS expired, count(*) FILTER (WHERE ${expiring}) AS expiring,
             count(*) FILTER (WHERE ${requested}) AS requested, count(*) FILTER (WHERE ${statusSql}) AS total
      ${base}`;
    const c0 = counted[0];
    const total = Number(c0?.total ?? 0);
    const page = Math.min(query.page, Math.max(1, Math.ceil(total / EXPIRY_PAGE)));
    const rows = await tx.$queryRaw<
      {
        id: string;
        title: string;
        catAr: string;
        catEn: string;
        tracks: boolean;
        offsets: number[];
        expiryDate: Date | null;
        requestedAt: Date | null;
        currentVersionId: string | null;
        ownerType: "employee" | "company";
        employeeId: string | null;
        number: string | null;
        firstNameAr: string | null;
        fatherNameAr: string | null;
        grandfatherNameAr: string | null;
        familyNameAr: string | null;
        firstNameEn: string | null;
        fatherNameEn: string | null;
        grandfatherNameEn: string | null;
        familyNameEn: string | null;
        companyId: string | null;
        companyAr: string | null;
        companyEn: string | null;
      }[]
    >`
      SELECT d.id::text AS id, d.title, c.name_ar AS "catAr", c.name_en AS "catEn", c.tracks_expiry AS tracks,
             c.reminder_offsets AS offsets, d.expiry_date AS "expiryDate", d.requested_at AS "requestedAt",
             d.current_version_id::text AS "currentVersionId", d.owner_type::text AS "ownerType",
             d.employee_id::text AS "employeeId", e.employee_number AS number,
             e.first_name_ar AS "firstNameAr", e.father_name_ar AS "fatherNameAr",
             e.grandfather_name_ar AS "grandfatherNameAr", e.family_name_ar AS "familyNameAr",
             e.first_name_en AS "firstNameEn", e.father_name_en AS "fatherNameEn",
             e.grandfather_name_en AS "grandfatherNameEn", e.family_name_en AS "familyNameEn",
             d.company_id::text AS "companyId", co.name_ar AS "companyAr", co.name_en AS "companyEn"
      ${base} AND ${statusSql}
      ORDER BY d.expiry_date ASC NULLS LAST, d.created_at
      LIMIT ${EXPIRY_PAGE} OFFSET ${(page - 1) * EXPIRY_PAGE}`;
    return {
      total,
      page,
      counts: {
        expired: Number(c0?.expired ?? 0),
        expiring: Number(c0?.expiring ?? 0),
        requested: Number(c0?.requested ?? 0),
      },
      items: rows.map((r) => ({
        id: r.id,
        title: r.title,
        category: { nameAr: r.catAr, nameEn: r.catEn },
        expiryDate: isoOrNull(r.expiryDate),
        status: statusOf(r, { tracksExpiry: r.tracks, reminderOffsets: r.offsets }, today),
        owner:
          r.ownerType === "employee"
            ? {
                type: "employee" as const,
                id: r.employeeId!,
                number: r.number!,
                nameAr: fullNameAr(r as Parameters<typeof fullNameAr>[0]),
                nameEn: fullNameEn(r as Parameters<typeof fullNameEn>[0]),
              }
            : { type: "company" as const, id: r.companyId!, nameAr: r.companyAr!, nameEn: r.companyEn! },
      })),
    };
  });
}

/**
 * Companies whose own documents (CR, licences) the member may open: document.view across the
 * whole company. Branch or department reach covers employees' documents only.
 */
export async function documentCompanies(
  db: DbClient,
  ctx: TenantContext,
): Promise<{ id: string; nameAr: string; nameEn: string }[]> {
  if (!allows(ctx, "document.view")) return [];
  return inTenant(db, ctx, async (tx) => {
    const reach = await reachOf(tx, ctx, ["document.view"]);
    if (!reach.all && reach.companyIds.length === 0) return [];
    return tx.company.findMany({
      where: { tenantId: ctx.tenantId, ...(reach.all ? {} : { id: { in: reach.companyIds } }) },
      select: { id: true, nameAr: true, nameEn: true },
      orderBy: { createdAt: "asc" },
    });
  });
}
