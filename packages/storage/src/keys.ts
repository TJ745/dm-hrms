// Object keys are opaque: t/{tenantId}/{area}/{fileId}. File names live in the database, never in the key (ADR-0011).
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const AREAS = [
  "documents",
  "identity",
  "photos",
  "payslips",
  "statements",
  "imports",
  "exports",
  "attachments",
  /** Dm HR's own tax invoices and credit notes to the tenant (Phase 6). */
  "invoices",
  /** Company logos (Phase 7). */
  "logos",
] as const;
export type Area = (typeof AREAS)[number];

export function objectKey(tenantId: string, area: Area, fileId: string): string {
  if (!UUID.test(tenantId)) throw new Error("objectKey: tenantId must be a UUID");
  if (!UUID.test(fileId)) throw new Error("objectKey: fileId must be a UUID");
  if (!(AREAS as readonly string[]).includes(area)) throw new Error("objectKey: unknown area");
  return `t/${tenantId.toLowerCase()}/${area}/${fileId.toLowerCase()}`;
}

/** True when the key belongs to the tenant. Defence in depth before any signed URL is issued. */
export function keyBelongsToTenant(key: string, tenantId: string): boolean {
  return key.startsWith(`t/${tenantId.toLowerCase()}/`);
}
