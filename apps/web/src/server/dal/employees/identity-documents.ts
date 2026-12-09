import "server-only";
import type { Tx } from "@dmhr/database";
import type { TenantContext } from "../../context";

/** Identity types with a Saudi preset document category (MODULES F). */
export const PRESET_OF: Record<string, string> = {
  national_id: "sa.national_id",
  iqama: "sa.iqama",
  passport: "sa.passport",
  visa: "sa.visa",
};

/**
 * An identity with an expiry is mirrored as a document of its preset category, so the expiry
 * dashboard and reminders (MODULES F) cover it whether HR entered the number, uploaded the
 * scan, or both. The document carries the number and dates; HR can attach the scan to it.
 * A tenant that removed the preset category simply gets no mirror.
 */
export async function syncIdentityDocument(tx: Tx, ctx: TenantContext, employeeId: string, identityId: string) {
  const identity = await tx.employeeIdentity.findFirst({ where: { tenantId: ctx.tenantId, id: identityId } });
  const presetCode = identity ? PRESET_OF[identity.type] : undefined;
  if (!identity || !presetCode) return;
  const category = await tx.documentCategory.findFirst({
    where: { tenantId: ctx.tenantId, presetCode, active: true, appliesTo: "employee" },
    select: { id: true, nameAr: true, nameEn: true },
  });
  if (!category) return;
  const existing = await tx.document.findFirst({
    where: { tenantId: ctx.tenantId, employeeId, categoryId: category.id, deletedAt: null },
    orderBy: { createdAt: "desc" },
    select: { id: true },
  });
  const data = {
    number: identity.number,
    issueDate: identity.issueDate,
    expiryDate: identity.expiryDate,
    expiryHijri: identity.expiryHijri,
  };
  if (existing) {
    await tx.document.update({ where: { id: existing.id }, data: { ...data, version: { increment: 1 } } });
    return;
  }
  const tenant = await tx.tenant.findUniqueOrThrow({ where: { id: ctx.tenantId }, select: { defaultLocale: true } });
  await tx.document.create({
    data: {
      tenantId: ctx.tenantId,
      ownerType: "employee",
      employeeId,
      categoryId: category.id,
      title: tenant.defaultLocale === "en" ? category.nameEn : category.nameAr,
      ...data,
      createdBy: ctx.userId,
    },
  });
}

/** The preset category fixed-term contracts are mirrored into (MODULES F "contract"). */
export const CONTRACT_PRESET = "sa.contract";

/**
 * The tenant's active preset categories that mirrored documents go into, by preset code, and
 * the title a new mirror gets (the category's name in the workspace's language).
 */
export async function mirrorCategories(tx: Tx, tenantId: string) {
  const rows = await tx.documentCategory.findMany({
    where: {
      tenantId,
      active: true,
      appliesTo: "employee",
      presetCode: { in: [...Object.values(PRESET_OF), CONTRACT_PRESET] },
    },
    select: { id: true, presetCode: true, nameAr: true, nameEn: true },
  });
  const tenant = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { defaultLocale: true } });
  return {
    byPreset: new Map(rows.map((r) => [r.presetCode!, r])),
    title: (c: { nameAr: string; nameEn: string }) => (tenant.defaultLocale === "en" ? c.nameEn : c.nameAr),
  };
}

/**
 * A fixed-term contract's end date is mirrored as a document of the preset contract category,
 * so contract expiry shows on the expiry dashboard and gets the category's reminders (MODULES R
 * "contract expiring"). One mirror per employee follows the active contract across renewals;
 * when there is no active fixed-term contract (open-ended, or ended by an exit) its expiry is
 * cleared, so no reminder goes out. HR can attach the signed contract to it.
 */
export async function syncContractDocument(tx: Tx, ctx: TenantContext, employeeId: string) {
  const t = ctx.tenantId;
  const contracts = await tx.contract.findMany({
    where: { tenantId: t, employeeId },
    orderBy: { startDate: "desc" },
    select: { id: true, status: true, type: true, startDate: true, endDate: true, documentId: true },
  });
  const active = contracts.find((c) => c.status === "active") ?? null;
  const expiry = active?.type === "fixed_term" ? active.endDate : null;
  const linked = contracts.find((c) => c.documentId)?.documentId ?? null;
  let documentId = linked
    ? ((await tx.document.findFirst({ where: { tenantId: t, id: linked, deletedAt: null }, select: { id: true } }))
        ?.id ?? null)
    : null;
  if (documentId) {
    await tx.document.update({
      where: { id: documentId },
      data: {
        issueDate: active?.startDate ?? undefined,
        expiryDate: expiry,
        expiryHijri: null,
        version: { increment: 1 },
      },
    });
  } else {
    if (!active || !expiry) return;
    const mirror = await mirrorCategories(tx, t);
    const category = mirror.byPreset.get(CONTRACT_PRESET);
    if (!category) return;
    const created = await tx.document.create({
      data: {
        tenantId: t,
        ownerType: "employee",
        employeeId,
        categoryId: category.id,
        title: mirror.title(category),
        issueDate: active.startDate,
        expiryDate: expiry,
        createdBy: ctx.userId,
      },
      select: { id: true },
    });
    documentId = created.id;
  }
  if (active && active.documentId !== documentId) {
    await tx.contract.update({ where: { id: active.id }, data: { documentId } });
  }
}
