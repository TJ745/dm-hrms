import * as DocumentPicker from "expo-document-picker";
import { File } from "expo-file-system";
import { ApiError, api } from "./api";
import type { Upload } from "./types";

/**
 * Attachments (D47): a PDF, JPG or PNG up to 20 MB. The app asks the server for an upload link,
 * sends the file straight to storage, and gives the file ID back with the request; the server
 * checks the bytes before it accepts it.
 */
export const ATTACHMENT_TYPES = ["application/pdf", "image/jpeg", "image/png"] as const;
export const ATTACHMENT_MAX_BYTES = 20 * 1024 * 1024;

export type Picked = { uri: string; name: string; mimeType: string; size: number };

/** Opens the phone's file picker; null when cancelled. */
export async function pickAttachment(): Promise<Picked | null> {
  const result = await DocumentPicker.getDocumentAsync({ type: [...ATTACHMENT_TYPES], copyToCacheDirectory: true });
  const asset = result.canceled ? null : result.assets[0];
  if (!asset) return null;
  const size = asset.size ?? new File(asset.uri).size ?? 0;
  return { uri: asset.uri, name: asset.name, mimeType: asset.mimeType ?? "application/octet-stream", size };
}

/** Uploads a picked file through `requestPath` (which answers `{ fileId, uploadUrl }`). */
export async function uploadAttachment(
  tenant: string,
  requestPath: string,
  file: Picked,
  extra: Record<string, unknown> = {},
): Promise<string> {
  const { fileId, uploadUrl } = await api<Upload>(requestPath, {
    tenant,
    method: "POST",
    body: { ...extra, fileName: file.name, contentType: file.mimeType, size: file.size },
  });
  await putFile(uploadUrl, file);
  return fileId;
}

export async function putFile(uploadUrl: string, file: Picked): Promise<void> {
  const result = await new File(file.uri)
    .upload(uploadUrl, { httpMethod: "PUT", headers: { "content-type": file.mimeType } })
    .catch(() => null);
  if (!result || result.status < 200 || result.status >= 300) {
    throw new ApiError(0, { code: "UPLOAD", messageKey: "documents.upload.failed" });
  }
}
