import "server-only";
import { type DbClient, type Tx, uuidv7 } from "@dmhr/database";
import { type Area, detectType, keyBelongsToTenant, matchesDeclared, objectKey } from "@dmhr/storage";
import { type TenantContext, inTenant } from "../context";
import { scanUpload } from "../malware";
import { DomainError } from "../result";
import { storage } from "../storage";
import { assertStorageCapacity } from "./organization/companies";

/**
 * Private uploads (ADR-0011), shared by documents, photos and imports. Step 1 creates a
 * pending file row and a signed PUT with type and size fixed; step 2 checks what arrived
 * (size, magic bytes against the declared type, never the browser's word, and a malware scan)
 * before the caller makes the file active in its own transaction. Unconfirmed uploads are
 * removed by the daily cleanup.
 */
export type FilePurpose =
  | "employee_photo"
  | "document"
  | "employee_import"
  | "attendance_correction"
  | "leave_attachment"
  | "leave_import"
  | "loan_consent"
  | "payroll_import"
  | "hr_request_response";

/** What the member is told when the bytes don't match what the file claims to be. */
const MISMATCH: Record<FilePurpose, string> = {
  employee_photo: "errors.files.typeMismatch",
  document: "errors.files.documentMismatch",
  employee_import: "errors.files.importMismatch",
  attendance_correction: "errors.files.documentMismatch",
  leave_attachment: "errors.files.documentMismatch",
  leave_import: "errors.files.importMismatch",
  loan_consent: "errors.files.documentMismatch",
  payroll_import: "errors.files.importMismatch",
  hr_request_response: "errors.files.documentMismatch",
};

export async function createPendingFile(
  tx: Tx,
  ctx: TenantContext,
  input: { area: Area; purpose: FilePurpose; fileName: string; contentType: string; size: number },
): Promise<{ id: string; storageKey: string }> {
  await assertStorageCapacity(tx, ctx, input.size);
  const id = uuidv7();
  return tx.fileObject.create({
    data: {
      id,
      tenantId: ctx.tenantId,
      storageKey: objectKey(ctx.tenantId, input.area, id),
      originalName: input.fileName,
      mimeType: input.contentType,
      sizeBytes: input.size,
      purpose: input.purpose,
      uploadedBy: ctx.userId,
    },
    select: { id: true, storageKey: true },
  });
}

export function presignUpload(file: { storageKey: string }, contentType: string, size: number): Promise<string> {
  return storage().presignUpload(file.storageKey, contentType, size, 300);
}

export type VerifiedFile = {
  id: string;
  storageKey: string;
  mimeType: string;
  sizeBytes: number;
  originalName: string;
};

/**
 * Step 2: the uploader's own pending file of this purpose, checked. A file that fails the
 * checks is discarded and its object removed.
 */
export async function verifyPendingFile(
  db: DbClient,
  ctx: TenantContext,
  input: { fileId: string; purpose: FilePurpose; maxBytes: number },
): Promise<VerifiedFile> {
  const file = await inTenant(db, ctx, (tx) =>
    tx.fileObject.findFirst({
      where: {
        tenantId: ctx.tenantId,
        id: input.fileId,
        purpose: input.purpose,
        state: "pending",
        uploadedBy: ctx.userId,
      },
      select: { id: true, storageKey: true, mimeType: true, sizeBytes: true, originalName: true },
    }),
  );
  if (!file) throw new DomainError("NOT_FOUND");
  const store = storage();
  const head = await store.head(file.storageKey);
  if (!head) throw new DomainError("BUSINESS_RULE", "errors.files.notUploaded");
  const valid =
    head.size === file.sizeBytes &&
    head.size <= input.maxBytes &&
    matchesDeclared(file.mimeType, detectType(await store.readHead(file.storageKey)));
  if (!valid) {
    await inTenant(db, ctx, (tx) =>
      tx.fileObject.updateMany({
        where: { tenantId: ctx.tenantId, id: file.id, state: "pending" },
        data: { state: "deleted", deletedAt: ctx.now() },
      }),
    );
    await store.remove(file.storageKey);
    throw new DomainError("BUSINESS_RULE", MISMATCH[input.purpose]);
  }
  await scanUpload(db, ctx, file, input.purpose);
  return file;
}

/** Makes a verified pending file active inside the caller's transaction (NOT_FOUND if it changed). */
export async function activateFile(tx: Tx, ctx: TenantContext, fileId: string): Promise<void> {
  const activated = await tx.fileObject.updateMany({
    where: { tenantId: ctx.tenantId, id: fileId, state: "pending" },
    data: { state: "active", confirmedAt: ctx.now() },
  });
  if (activated.count === 0) throw new DomainError("NOT_FOUND");
}

/** A short-lived signed link (≤ 5 minutes, MODULES F), after the caller has authorized. */
export async function signedLink(
  tenantId: string,
  file: { storageKey: string; mimeType: string; originalName: string },
  disposition: "inline" | "attachment",
): Promise<string> {
  if (!keyBelongsToTenant(file.storageKey, tenantId)) throw new DomainError("NOT_FOUND");
  return disposition === "inline"
    ? storage().presignView(file.storageKey, file.mimeType, 300)
    : storage().presignDownload(file.storageKey, file.originalName, 300);
}
