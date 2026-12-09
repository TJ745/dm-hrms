import "server-only";
import { decryptSecret, encryptSecret, parseEncryptionKey } from "@dmhr/auth/secret-box";
import { serverEnv } from "@/env";

let key: Buffer | undefined;

/** DATA_ENCRYPTION_KEY: tenant secrets stored in the database (QR station keys). */
function dataKey(): Buffer {
  key ??= parseEncryptionKey(serverEnv().DATA_ENCRYPTION_KEY, "DATA_ENCRYPTION_KEY");
  return key;
}

/** `context` names the row and column, e.g. `qr_station:<id>:secret`. */
export function sealSecret(plaintext: string, context: string): string {
  return encryptSecret(dataKey(), plaintext, context);
}

export function openSecret(sealed: string, context: string): string {
  return decryptSecret(dataKey(), sealed, context);
}
