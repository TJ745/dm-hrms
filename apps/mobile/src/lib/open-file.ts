import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { Linking } from "react-native";
import { ApiError, api } from "./api";

/**
 * Opens a private file (a payslip, a document) from its short-lived link: downloaded to the
 * app's cache, then the system's viewer and share sheet. Without sharing, the link opens.
 */
export async function openPrivateFile(tenant: string, linkPath: string, fileName: string): Promise<void> {
  const { url } = await api<{ url: string }>(linkPath, { tenant });
  if (!(await Sharing.isAvailableAsync())) {
    await Linking.openURL(url);
    return;
  }
  const safe = fileName.replace(/[^\p{L}\p{N}._-]+/gu, "_").slice(0, 80) || "file";
  let file: File;
  try {
    file = await File.downloadFileAsync(url, new File(Paths.cache, safe), { idempotent: true });
  } catch {
    throw new ApiError(0, { code: "DOWNLOAD", messageKey: "mobile.download.failed" });
  }
  await Sharing.shareAsync(file.uri);
}
