// Content-type detection from the first bytes of a file ("magic bytes"). The type a browser
// declares is never trusted: confirmUpload compares it with what the bytes say (ADR-0011).
export type DetectedType = "application/pdf" | "image/png" | "image/jpeg" | "image/webp" | "application/zip";

/** Bytes to fetch with a ranged GET to run detectType. */
export const MAGIC_BYTES_NEEDED = 16;

export function detectType(head: Uint8Array): DetectedType | null {
  const starts = (...sig: number[]) => sig.every((b, i) => head[i] === b);
  if (starts(0x25, 0x50, 0x44, 0x46, 0x2d)) return "application/pdf"; // %PDF-
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (starts(0xff, 0xd8, 0xff)) return "image/jpeg";
  if (starts(0x52, 0x49, 0x46, 0x46) && head[8] === 0x57 && head[9] === 0x45 && head[10] === 0x42 && head[11] === 0x50)
    return "image/webp"; // RIFF....WEBP
  if (starts(0x50, 0x4b, 0x03, 0x04)) return "application/zip"; // also .docx and .xlsx
  return null;
}

const ZIP_BASED = new Set([
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
]);

/** Does the detected type match the declared content type? Office files are ZIP containers. */
export function matchesDeclared(declared: string, detected: DetectedType | null): boolean {
  if (!detected) return false;
  if (detected === "application/zip") return ZIP_BASED.has(declared);
  return declared === detected;
}
