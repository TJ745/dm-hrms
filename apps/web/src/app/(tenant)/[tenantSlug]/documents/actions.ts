"use server";

import "server-only";
import {
  documentCategoryInput,
  documentDeleteInput,
  documentLinkInput,
  documentRequestInput,
  documentUpdateInput,
  documentUploadInput,
  uuid,
} from "@dmhr/validation";
import { z } from "zod";
import {
  confirmDocumentUpload,
  deleteDocument,
  documentLink,
  listDocumentVersions,
  requestDocumentFromEmployee,
  requestDocumentUpload,
  saveDocumentCategory,
  setDocumentCategoryActive,
  updateDocument,
} from "@/server/dal/documents";
import { appDb } from "@/server/db";
import { formObject, withoutEmpty } from "@/server/form-data";
import { tenantAction } from "@/server/tenant-action";

// Documents (MODULES F, API_AND_SERVER_ACTIONS §4). Files go straight to private storage
// through a short-lived signed URL; the confirm step checks the bytes (D47) before use.

// A document shows on the dashboard, the employee's record and their own pages: refresh all.
const DOCS = "";

/** Step 1: permission check and a signed upload URL for a new document or a new version. */
export async function requestDocumentUploadAction(slug: string, input: unknown) {
  return tenantAction(slug, documentUploadInput, input, (ctx, d) => requestDocumentUpload(appDb(), ctx, d));
}

const confirmInput = z.object({ upload: documentUploadInput, fileId: uuid });

/** Step 2: the uploaded bytes are checked, then recorded. */
export async function confirmDocumentUploadAction(slug: string, input: unknown) {
  return tenantAction(
    slug,
    confirmInput,
    input,
    (ctx, d) => confirmDocumentUpload(appDb(), ctx, d.upload, d.fileId),
    DOCS,
  );
}

/** A signed link of at most five minutes, issued after the check and audited. */
export async function documentLinkAction(slug: string, input: unknown) {
  return tenantAction(slug, documentLinkInput, input, (ctx, d) => documentLink(appDb(), ctx, d));
}

const documentIdInput = z.object({ documentId: uuid });

/** A document's versions, newest first (its history). */
export async function documentVersionsAction(slug: string, documentId: string) {
  return tenantAction(slug, documentIdInput, { documentId }, (ctx, d) =>
    listDocumentVersions(appDb(), ctx, d.documentId),
  );
}

export async function updateDocumentAction(slug: string, _prev: unknown, fd: FormData) {
  const input = withoutEmpty(formObject(fd), ["expectedVersion"]);
  return tenantAction(slug, documentUpdateInput, input, (ctx, d) => updateDocument(appDb(), ctx, d), DOCS);
}

export async function deleteDocumentAction(slug: string, _prev: unknown, fd: FormData) {
  return tenantAction(slug, documentDeleteInput, formObject(fd), (ctx, d) => deleteDocument(appDb(), ctx, d), DOCS);
}

/** HR asks the employee to upload a document (D46). */
export async function requestFromEmployeeAction(slug: string, _prev: unknown, fd: FormData) {
  return tenantAction(
    slug,
    documentRequestInput,
    formObject(fd),
    (ctx, d) => requestDocumentFromEmployee(appDb(), ctx, d),
    DOCS,
  );
}

export async function saveCategoryAction(slug: string, _prev: unknown, fd: FormData) {
  const input = withoutEmpty(formObject(fd), ["id"]);
  return tenantAction(slug, documentCategoryInput, input, (ctx, d) => saveDocumentCategory(appDb(), ctx, d), DOCS);
}

const activeInput = z.object({ id: uuid, active: z.boolean() });

export async function setCategoryActiveAction(slug: string, id: string, active: boolean) {
  return tenantAction(
    slug,
    activeInput,
    { id, active },
    (ctx, d) => setDocumentCategoryActive(appDb(), ctx, d.id, d.active),
    DOCS,
  );
}
