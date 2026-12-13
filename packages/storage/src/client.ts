import {
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { MAGIC_BYTES_NEEDED } from "./magic";

export type StorageConfig = {
  /** Omit for AWS; set for S3-compatible services (local RustFS, other providers). */
  endpoint?: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle?: boolean;
};

/** Signed URLs live at most 5 minutes (ADR-0011). */
const MAX_URL_SECONDS = 300;

export type Storage = ReturnType<typeof createStorage>;

/** Private-bucket access. Callers (the DAL) authorize first; this module only signs and reads. */
export function createStorage(config: StorageConfig) {
  const s3 = new S3Client({
    region: config.region,
    endpoint: config.endpoint,
    forcePathStyle: config.forcePathStyle ?? false,
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
  });
  const Bucket = config.bucket;
  const ttl = (seconds: number) => Math.min(seconds, MAX_URL_SECONDS);

  return {
    s3,
    bucket: Bucket,

    /** Pre-signed PUT with content type and length fixed in the signature, so the client can't change them. */
    presignUpload(
      key: string,
      contentType: string,
      contentLength: number,
      expiresIn = MAX_URL_SECONDS,
    ): Promise<string> {
      const command = new PutObjectCommand({
        Bucket,
        Key: key,
        ContentType: contentType,
        ContentLength: contentLength,
      });
      return getSignedUrl(s3, command, {
        expiresIn: ttl(expiresIn),
        signableHeaders: new Set(["content-type", "content-length"]),
      });
    },

    /** Pre-signed GET that downloads as an attachment under the stored (database) file name. */
    presignDownload(key: string, fileName: string, expiresIn = MAX_URL_SECONDS): Promise<string> {
      const command = new GetObjectCommand({
        Bucket,
        Key: key,
        ResponseContentDisposition: `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`,
      });
      return getSignedUrl(s3, command, { expiresIn: ttl(expiresIn) });
    },

    /**
     * Pre-signed GET shown inline (an <img> source), with the content type fixed by us rather
     * than the uploader. Only for types the app has verified by magic bytes.
     */
    presignView(key: string, contentType: string, expiresIn = MAX_URL_SECONDS): Promise<string> {
      const command = new GetObjectCommand({
        Bucket,
        Key: key,
        ResponseContentType: contentType,
        ResponseContentDisposition: "inline",
      });
      return getSignedUrl(s3, command, { expiresIn: ttl(expiresIn) });
    },

    /** Size and declared type of a stored object, or null when it doesn't exist. */
    async head(key: string): Promise<{ size: number; contentType: string | undefined } | null> {
      try {
        const res = await s3.send(new HeadObjectCommand({ Bucket, Key: key }));
        return { size: res.ContentLength ?? 0, contentType: res.ContentType };
      } catch (error) {
        if ((error as { name?: string }).name === "NotFound") return null;
        throw error;
      }
    },

    /** First bytes of an object (ranged GET) for magic-byte checks. */
    async readHead(key: string, bytes = MAGIC_BYTES_NEEDED): Promise<Uint8Array> {
      const res = await s3.send(new GetObjectCommand({ Bucket, Key: key, Range: `bytes=0-${bytes - 1}` }));
      return res.Body ? new Uint8Array(await res.Body.transformToByteArray()) : new Uint8Array();
    },

    /** The whole object, for files the server processes itself (imports). Callers cap the size first. */
    async read(key: string): Promise<Uint8Array> {
      const res = await s3.send(new GetObjectCommand({ Bucket, Key: key }));
      return res.Body ? new Uint8Array(await res.Body.transformToByteArray()) : new Uint8Array();
    },

    /** The whole object as a stream (the malware scan), without holding it in memory. */
    async stream(key: string): Promise<AsyncIterable<Uint8Array>> {
      const res = await s3.send(new GetObjectCommand({ Bucket, Key: key }));
      if (!res.Body) return (async function* () {})();
      // In Node the body is a Readable, which is async iterable.
      return res.Body as unknown as AsyncIterable<Uint8Array>;
    },

    /** Deletes an object. Deleting one that doesn't exist succeeds (S3 semantics). */
    async remove(key: string): Promise<void> {
      await s3.send(new DeleteObjectCommand({ Bucket, Key: key }));
    },

    /**
     * Deletes every object under a prefix except the keys in `keep` (the tenant purge, Phase 17),
     * a thousand at a time. Returns how many were deleted. Safe to run again after a failure.
     */
    async removePrefix(prefix: string, keep: ReadonlySet<string> = new Set()): Promise<number> {
      if (!prefix.endsWith("/") || prefix.length < 3) throw new Error("removePrefix: prefix must end with /");
      let removed = 0;
      let token: string | undefined;
      do {
        const page = await s3.send(
          new ListObjectsV2Command({ Bucket, Prefix: prefix, ContinuationToken: token, MaxKeys: 1000 }),
        );
        const keys = (page.Contents ?? []).map((o) => o.Key!).filter((k) => !keep.has(k));
        if (keys.length > 0) {
          const res = await s3.send(
            new DeleteObjectsCommand({ Bucket, Delete: { Objects: keys.map((Key) => ({ Key })), Quiet: true } }),
          );
          if (res.Errors && res.Errors.length > 0)
            throw new Error(`removePrefix: ${res.Errors.length} objects could not be deleted`);
          removed += keys.length;
        }
        token = page.IsTruncated ? page.NextContinuationToken : undefined;
      } while (token);
      return removed;
    },

    /** Server-side write for generated documents (payslips, statements). */
    async put(key: string, body: Uint8Array, contentType: string): Promise<void> {
      await s3.send(new PutObjectCommand({ Bucket, Key: key, Body: body, ContentType: contentType }));
    },
  };
}
