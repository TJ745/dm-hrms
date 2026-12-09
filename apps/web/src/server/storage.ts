import "server-only";
import { createStorage, type Storage } from "@dmhr/storage";
import { serverEnv } from "@/env";

const g = globalThis as unknown as { dmhrStorage?: Storage };

/**
 * Private object storage (ADR-0011). Callers authorize first: this only signs URLs and reads
 * or writes objects, always under the tenant's own key prefix.
 */
export function storage(): Storage {
  const env = serverEnv();
  g.dmhrStorage ??= createStorage({
    endpoint: env.S3_ENDPOINT,
    region: env.S3_REGION,
    bucket: env.S3_BUCKET,
    accessKeyId: env.S3_ACCESS_KEY_ID,
    secretAccessKey: env.S3_SECRET_ACCESS_KEY,
    forcePathStyle: env.S3_FORCE_PATH_STYLE,
  });
  return g.dmhrStorage;
}
