import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { canAdd } from "@dmhr/business-logic";
import { type DbClient, type Prisma, type Tx, uuidv7 } from "@dmhr/database";
import type { PermissionCode } from "@dmhr/permissions";
import type { BranchInput, GeofenceInput, OrgAddress, QrStationInput } from "@dmhr/validation";
import { audit, diff } from "../../audit";
import { type TenantContext, inTenant, requirePermission } from "../../context";
import { DomainError } from "../../result";
import { sealSecret } from "../../secrets";
import { readAddress } from "./companies";
import {
  branchTarget,
  branchWhere,
  companyTarget,
  findCompany,
  isUniqueViolation,
  lockTenant,
  reachOf,
  requireAny,
} from "./scope";

/** Branch pages open for branch admins and for kiosk admins (QR stations live on branches). */
const BRANCH_READERS: readonly PermissionCode[] = ["branch.manage", "kiosk.manage"];

export type BranchRow = {
  id: string;
  companyId: string;
  code: string;
  nameAr: string;
  nameEn: string;
  active: boolean;
  geofenceCount: number;
  qrStationCount: number;
};

export type GeofenceView = {
  id: string;
  name: string;
  latitude: string;
  longitude: string;
  radiusM: number;
  accuracyAllowanceM: number;
  active: boolean;
};

export type QrStationView = {
  id: string;
  name: string;
  rotationSeconds: number;
  paired: boolean;
  pairedAt: Date | null;
  lastSeenAt: Date | null;
  active: boolean;
};

export type BranchDetail = BranchRow & {
  version: number;
  timezone: string | null;
  address: OrgAddress;
  workCalendarId: string | null;
  companyTimezone: string;
  geofences: GeofenceView[];
  qrStations: QrStationView[];
};

export async function listBranches(db: DbClient, ctx: TenantContext, companyId?: string): Promise<BranchRow[]> {
  requireAny(ctx, BRANCH_READERS);
  return inTenant(db, ctx, async (tx) => {
    const reach = await reachOf(tx, ctx, BRANCH_READERS);
    const rows = await tx.branch.findMany({
      where: { tenantId: ctx.tenantId, ...(companyId ? { companyId } : {}), ...branchWhere(reach) },
      select: {
        id: true,
        companyId: true,
        code: true,
        nameAr: true,
        nameEn: true,
        active: true,
        _count: { select: { geofences: { where: { active: true } }, qrStations: { where: { active: true } } } },
      },
      orderBy: [{ active: "desc" }, { code: "asc" }],
    });
    return rows.map(({ _count, ...b }) => ({
      ...b,
      geofenceCount: _count.geofences,
      qrStationCount: _count.qrStations,
    }));
  });
}

async function findBranch(tx: Tx, tenantId: string, branchId: string) {
  const branch = await tx.branch.findFirst({ where: { tenantId, id: branchId } });
  if (!branch) throw new DomainError("NOT_FOUND");
  return branch;
}

export async function getBranch(db: DbClient, ctx: TenantContext, branchId: string): Promise<BranchDetail> {
  requireAny(ctx, BRANCH_READERS);
  return inTenant(db, ctx, async (tx) => {
    const b = await tx.branch.findFirst({
      where: { tenantId: ctx.tenantId, id: branchId },
      include: {
        company: { select: { timezone: true } },
        geofences: { orderBy: [{ active: "desc" }, { createdAt: "asc" }] },
        qrStations: {
          select: {
            id: true,
            name: true,
            rotationSeconds: true,
            deviceCredentialHash: true,
            deviceCredentialIssuedAt: true,
            lastSeenAt: true,
            active: true,
          },
          orderBy: [{ active: "desc" }, { createdAt: "asc" }],
        },
      },
    });
    if (!b) throw new DomainError("NOT_FOUND");
    requireAny(ctx, BRANCH_READERS, branchTarget(b));
    return {
      id: b.id,
      companyId: b.companyId,
      code: b.code,
      nameAr: b.nameAr,
      nameEn: b.nameEn,
      active: b.active,
      version: b.version,
      timezone: b.timezone,
      address: readAddress(b.address),
      workCalendarId: b.workCalendarId,
      companyTimezone: b.company.timezone,
      geofenceCount: b.geofences.filter((g) => g.active).length,
      qrStationCount: b.qrStations.filter((q) => q.active).length,
      geofences: b.geofences.map((g) => ({
        id: g.id,
        name: g.name,
        latitude: g.latitude.toString(),
        longitude: g.longitude.toString(),
        radiusM: g.radiusM,
        accuracyAllowanceM: g.accuracyAllowanceM,
        active: g.active,
      })),
      // The device credential's hash never leaves the server: only whether a kiosk is paired.
      qrStations: b.qrStations.map((q) => ({
        id: q.id,
        name: q.name,
        rotationSeconds: q.rotationSeconds,
        paired: q.deviceCredentialHash !== null,
        pairedAt: q.deviceCredentialIssuedAt,
        lastSeenAt: q.lastSeenAt,
        active: q.active,
      })),
    };
  });
}

/** Branches limit (PRD §4): active branches of active companies. */
async function assertBranchCapacity(tx: Tx, ctx: TenantContext): Promise<void> {
  const limit = ctx.entitlements?.limits.branches ?? null;
  if (limit === null) return;
  await lockTenant(tx, ctx.tenantId);
  const used = await tx.branch.count({ where: { tenantId: ctx.tenantId, active: true, company: { active: true } } });
  if (!canAdd(used, limit)) throw new DomainError("LIMIT_REACHED", "errors.limits.branches", { limit });
}

async function assertCalendarOfCompany(tx: Tx, tenantId: string, companyId: string, workCalendarId: string | null) {
  if (!workCalendarId) return;
  const cal = await tx.workCalendar.findFirst({ where: { tenantId, companyId, id: workCalendarId, active: true } });
  if (!cal) throw new DomainError("NOT_FOUND");
}

/**
 * Creates or updates a branch (MODULES B). A new branch needs `branch.manage` at the company
 * (or tenant) and room under the branches limit; its company must be active. The company
 * of an existing branch never changes.
 */
export async function saveBranch(db: DbClient, ctx: TenantContext, input: BranchInput): Promise<{ branchId: string }> {
  requirePermission(ctx, "branch.manage");
  try {
    return await inTenant(db, ctx, async (tx) => {
      const fields = {
        code: input.code,
        nameAr: input.nameAr,
        nameEn: input.nameEn,
        timezone: input.timezone,
        address: input.address as Prisma.InputJsonValue,
        workCalendarId: input.workCalendarId,
      };
      if (!input.branchId) {
        const company = await findCompany(tx, ctx.tenantId, input.companyId);
        requirePermission(ctx, "branch.manage", companyTarget(company.id));
        if (!company.active) throw new DomainError("BUSINESS_RULE", "errors.company.inactive");
        await assertBranchCapacity(tx, ctx);
        await assertCalendarOfCompany(tx, ctx.tenantId, company.id, input.workCalendarId);
        await assertBranchCodeFree(tx, ctx.tenantId, company.id, input.code);
        const created = await tx.branch.create({
          data: {
            tenantId: ctx.tenantId,
            companyId: company.id,
            ...fields,
            createdBy: ctx.userId,
            updatedBy: ctx.userId,
          },
          select: { id: true },
        });
        await audit(tx, ctx, {
          action: "branch.create",
          entityType: "branch",
          entityId: created.id,
          changes: { companyId: [null, company.id], code: [null, input.code], nameEn: [null, input.nameEn] },
        });
        return { branchId: created.id };
      }

      const before = await findBranch(tx, ctx.tenantId, input.branchId);
      requirePermission(ctx, "branch.manage", branchTarget(before));
      if (before.companyId !== input.companyId) throw new DomainError("NOT_FOUND");
      if (input.expectedVersion !== undefined && input.expectedVersion !== before.version) {
        throw new DomainError("CONFLICT");
      }
      await assertCalendarOfCompany(tx, ctx.tenantId, before.companyId, input.workCalendarId);
      if (input.code !== before.code) await assertBranchCodeFree(tx, ctx.tenantId, before.companyId, input.code);
      const updated = await tx.branch.updateMany({
        where: { tenantId: ctx.tenantId, id: before.id, version: before.version },
        data: { ...fields, updatedBy: ctx.userId, version: { increment: 1 } },
      });
      if (updated.count === 0) throw new DomainError("CONFLICT");
      const changes = diff(
        { ...before, address: readAddress(before.address) } as unknown as Record<string, unknown>,
        { ...fields, address: input.address } as unknown as Record<string, unknown>,
      );
      if (Object.keys(changes).length > 0) {
        await audit(tx, ctx, { action: "branch.update", entityType: "branch", entityId: before.id, changes });
      }
      return { branchId: before.id };
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw new DomainError("BUSINESS_RULE", "errors.org.codeTaken");
    throw error;
  }
}

async function assertBranchCodeFree(tx: Tx, tenantId: string, companyId: string, code: string) {
  const taken = await tx.branch.findFirst({ where: { tenantId, companyId, code }, select: { id: true } });
  if (taken) throw new DomainError("BUSINESS_RULE", "errors.org.codeTaken");
}

/**
 * Branches are deactivated, never deleted (MODULES B). Reactivating counts against the limit.
 * Deactivating also stops its kiosks: their paired devices are unpaired. Phase 8 adds the
 * check that blocks deactivating a branch with active employees (MODULES B AC2).
 */
export async function setBranchActive(
  db: DbClient,
  ctx: TenantContext,
  input: { id: string; active: boolean },
): Promise<void> {
  requirePermission(ctx, "branch.manage");
  await inTenant(db, ctx, async (tx) => {
    const branch = await findBranch(tx, ctx.tenantId, input.id);
    requirePermission(ctx, "branch.manage", branchTarget(branch));
    if (branch.active === input.active) return;
    if (input.active) {
      const company = await findCompany(tx, ctx.tenantId, branch.companyId);
      if (!company.active) throw new DomainError("BUSINESS_RULE", "errors.company.inactive");
      await assertBranchCapacity(tx, ctx);
    } else {
      await tx.qrStation.updateMany({
        where: { tenantId: ctx.tenantId, branchId: branch.id, deviceCredentialHash: { not: null } },
        data: { deviceCredentialHash: null, deviceCredentialIssuedAt: null, updatedBy: ctx.userId },
      });
    }
    await tx.branch.update({
      where: { id: branch.id },
      data: { active: input.active, updatedBy: ctx.userId, version: { increment: 1 } },
    });
    await audit(tx, ctx, {
      action: input.active ? "branch.reactivate" : "branch.deactivate",
      entityType: "branch",
      entityId: branch.id,
      changes: { active: [branch.active, input.active] },
    });
  });
}

// ---------------------------------------------------------------------------------------
// Geofences (CALCULATIONS §4.2): circles for GPS check-in, used from Phase 9.
// ---------------------------------------------------------------------------------------

export async function saveGeofence(
  db: DbClient,
  ctx: TenantContext,
  input: GeofenceInput,
): Promise<{ geofenceId: string }> {
  requirePermission(ctx, "branch.manage");
  return inTenant(db, ctx, async (tx) => {
    const branch = await findBranch(tx, ctx.tenantId, input.branchId);
    requirePermission(ctx, "branch.manage", branchTarget(branch));
    const fields = {
      name: input.name,
      latitude: input.latitude.toFixed(6),
      longitude: input.longitude.toFixed(6),
      radiusM: input.radiusM,
      accuracyAllowanceM: input.accuracyAllowanceM,
    };
    if (!input.geofenceId) {
      const created = await tx.geofence.create({
        data: { tenantId: ctx.tenantId, branchId: branch.id, ...fields, createdBy: ctx.userId, updatedBy: ctx.userId },
        select: { id: true },
      });
      await audit(tx, ctx, {
        action: "geofence.create",
        entityType: "geofence",
        entityId: created.id,
        changes: fields,
      });
      return { geofenceId: created.id };
    }
    const before = await tx.geofence.findFirst({
      where: { tenantId: ctx.tenantId, id: input.geofenceId, branchId: branch.id },
    });
    if (!before) throw new DomainError("NOT_FOUND");
    await tx.geofence.update({ where: { id: before.id }, data: { ...fields, updatedBy: ctx.userId } });
    const changes = diff(
      {
        ...before,
        latitude: before.latitude.toFixed(6),
        longitude: before.longitude.toFixed(6),
      } as unknown as Record<string, unknown>,
      fields,
    );
    if (Object.keys(changes).length > 0) {
      await audit(tx, ctx, { action: "geofence.update", entityType: "geofence", entityId: before.id, changes });
    }
    return { geofenceId: before.id };
  });
}

export async function setGeofenceActive(
  db: DbClient,
  ctx: TenantContext,
  input: { id: string; active: boolean },
): Promise<void> {
  requirePermission(ctx, "branch.manage");
  await inTenant(db, ctx, async (tx) => {
    const g = await tx.geofence.findFirst({
      where: { tenantId: ctx.tenantId, id: input.id },
      include: { branch: { select: { id: true, companyId: true } } },
    });
    if (!g) throw new DomainError("NOT_FOUND");
    requirePermission(ctx, "branch.manage", branchTarget(g.branch));
    if (g.active === input.active) return;
    await tx.geofence.update({ where: { id: g.id }, data: { active: input.active, updatedBy: ctx.userId } });
    await audit(tx, ctx, {
      action: input.active ? "geofence.reactivate" : "geofence.deactivate",
      entityType: "geofence",
      entityId: g.id,
      changes: { active: [g.active, input.active] },
    });
  });
}

// ---------------------------------------------------------------------------------------
// QR stations (CALCULATIONS §4.2). Each has an HMAC secret for its rotating codes, sealed
// with DATA_ENCRYPTION_KEY, and at most one paired kiosk device. The device's credential is
// shown once; only its SHA-256 is stored. The kiosk screen and punching are Phase 9.
// ---------------------------------------------------------------------------------------

/** Prefix of kiosk device credentials, so a leaked one is recognisable in logs and scanners. */
export const KIOSK_CREDENTIAL_PREFIX = "dmk_";

export function hashKioskCredential(credential: string): string {
  return createHash("sha256").update(credential).digest("hex");
}

async function findStation(tx: Tx, tenantId: string, id: string) {
  const s = await tx.qrStation.findFirst({
    where: { tenantId, id },
    include: { branch: { select: { id: true, companyId: true, active: true } } },
  });
  if (!s) throw new DomainError("NOT_FOUND");
  return s;
}

export async function saveQrStation(
  db: DbClient,
  ctx: TenantContext,
  input: QrStationInput,
): Promise<{ qrStationId: string }> {
  requirePermission(ctx, "kiosk.manage");
  return inTenant(db, ctx, async (tx) => {
    const branch = await findBranch(tx, ctx.tenantId, input.branchId);
    requirePermission(ctx, "kiosk.manage", branchTarget(branch));
    if (!input.qrStationId) {
      if (!branch.active) throw new DomainError("BUSINESS_RULE", "errors.branch.inactive");
      const id = uuidv7();
      await tx.qrStation.create({
        data: {
          id,
          tenantId: ctx.tenantId,
          branchId: branch.id,
          name: input.name,
          rotationSeconds: input.rotationSeconds,
          secretEnc: sealSecret(randomBytes(32).toString("base64url"), `qr_station:${id}:secret`),
          createdBy: ctx.userId,
          updatedBy: ctx.userId,
        },
      });
      await audit(tx, ctx, {
        action: "qr_station.create",
        entityType: "qr_station",
        entityId: id,
        changes: { name: [null, input.name], rotationSeconds: [null, input.rotationSeconds] },
      });
      return { qrStationId: id };
    }
    const before = await findStation(tx, ctx.tenantId, input.qrStationId);
    if (before.branchId !== branch.id) throw new DomainError("NOT_FOUND");
    const fields = { name: input.name, rotationSeconds: input.rotationSeconds };
    await tx.qrStation.update({ where: { id: before.id }, data: { ...fields, updatedBy: ctx.userId } });
    const changes = diff(before as unknown as Record<string, unknown>, fields);
    if (Object.keys(changes).length > 0) {
      await audit(tx, ctx, { action: "qr_station.update", entityType: "qr_station", entityId: before.id, changes });
    }
    return { qrStationId: before.id };
  });
}

/**
 * Pairs a kiosk device: a new credential, shown once. Pairing again replaces the device,
 * so the previous one stops working at once.
 */
export async function pairKiosk(
  db: DbClient,
  ctx: TenantContext,
  qrStationId: string,
): Promise<{ credential: string }> {
  requirePermission(ctx, "kiosk.manage");
  return inTenant(db, ctx, async (tx) => {
    const s = await findStation(tx, ctx.tenantId, qrStationId);
    requirePermission(ctx, "kiosk.manage", branchTarget(s.branch));
    if (!s.active || !s.branch.active) throw new DomainError("BUSINESS_RULE", "errors.kiosk.inactive");
    const credential = `${KIOSK_CREDENTIAL_PREFIX}${randomBytes(32).toString("base64url")}`;
    await tx.qrStation.update({
      where: { id: s.id },
      data: {
        deviceCredentialHash: hashKioskCredential(credential),
        deviceCredentialIssuedAt: ctx.now(),
        lastSeenAt: null,
        updatedBy: ctx.userId,
      },
    });
    await audit(tx, ctx, {
      action: s.deviceCredentialHash ? "qr_station.repair" : "qr_station.pair",
      entityType: "qr_station",
      entityId: s.id,
    });
    return { credential };
  });
}

export async function unpairKiosk(db: DbClient, ctx: TenantContext, qrStationId: string): Promise<void> {
  requirePermission(ctx, "kiosk.manage");
  await inTenant(db, ctx, async (tx) => {
    const s = await findStation(tx, ctx.tenantId, qrStationId);
    requirePermission(ctx, "kiosk.manage", branchTarget(s.branch));
    if (!s.deviceCredentialHash) return;
    await tx.qrStation.update({
      where: { id: s.id },
      data: { deviceCredentialHash: null, deviceCredentialIssuedAt: null, updatedBy: ctx.userId },
    });
    await audit(tx, ctx, { action: "qr_station.unpair", entityType: "qr_station", entityId: s.id });
  });
}

/** Deactivating a station also unpairs its device. */
export async function setQrStationActive(
  db: DbClient,
  ctx: TenantContext,
  input: { id: string; active: boolean },
): Promise<void> {
  requirePermission(ctx, "kiosk.manage");
  await inTenant(db, ctx, async (tx) => {
    const s = await findStation(tx, ctx.tenantId, input.id);
    requirePermission(ctx, "kiosk.manage", branchTarget(s.branch));
    if (s.active === input.active) return;
    if (input.active && !s.branch.active) throw new DomainError("BUSINESS_RULE", "errors.branch.inactive");
    await tx.qrStation.update({
      where: { id: s.id },
      data: {
        active: input.active,
        ...(input.active ? {} : { deviceCredentialHash: null, deviceCredentialIssuedAt: null }),
        updatedBy: ctx.userId,
      },
    });
    await audit(tx, ctx, {
      action: input.active ? "qr_station.reactivate" : "qr_station.deactivate",
      entityType: "qr_station",
      entityId: s.id,
      changes: { active: [s.active, input.active] },
    });
  });
}
