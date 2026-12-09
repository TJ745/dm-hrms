import { parseEncryptionKey as parseKey } from "@dmhr/auth/secret-box";

// The AES-256-GCM helpers live in @dmhr/auth/secret-box, shared with other secrets (QR stations).
export { decryptSecret, encryptSecret } from "@dmhr/auth/secret-box";

/** BILLING_ENCRYPTION_KEY: 32 bytes, base64-encoded. */
export function parseEncryptionKey(base64: string): Buffer {
  return parseKey(base64, "BILLING_ENCRYPTION_KEY");
}
