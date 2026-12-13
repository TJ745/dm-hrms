export { createStorage, type Storage, type StorageConfig } from "./client";
export { AREAS, type Area, keyBelongsToTenant, objectKey } from "./keys";
export { type DetectedType, detectType, MAGIC_BYTES_NEEDED, matchesDeclared } from "./magic";
export {
  type Scanner,
  ScannerUnavailableError,
  type ScanVerdict,
  createClamdScanner,
  parseClamdReply,
  parseClamdUrl,
} from "./scan";
