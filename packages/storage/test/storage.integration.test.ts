import { randomUUID } from "node:crypto";
import { CreateBucketCommand, HeadBucketCommand } from "@aws-sdk/client-s3";
import { beforeAll, describe, expect, it } from "vitest";
import { createClamdScanner, createStorage, detectType, objectKey, parseClamdUrl } from "../src";

/**
 * Storage adapter against an S3-compatible service (local RustFS, D28).
 * Checks the guarantees ADR-0011 relies on: signed type and length, short-lived URLs,
 * attachment downloads, magic-byte reads.
 */
function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set (copy .env.example to .env and run docker compose up -d)`);
  return value;
}

const storage = createStorage({
  endpoint: required("S3_ENDPOINT"),
  region: required("S3_REGION"),
  bucket: required("S3_BUCKET"),
  accessKeyId: required("S3_ACCESS_KEY_ID"),
  secretAccessKey: required("S3_SECRET_ACCESS_KEY"),
  forcePathStyle: process.env.S3_FORCE_PATH_STYLE === "true",
});

const PDF = new TextEncoder().encode("%PDF-1.7\n% Dm HR integration test\n%%EOF\n");
const tenantId = randomUUID();

beforeAll(async () => {
  try {
    await storage.s3.send(new HeadBucketCommand({ Bucket: storage.bucket }));
  } catch {
    await storage.s3.send(new CreateBucketCommand({ Bucket: storage.bucket }));
  }
});

async function upload(url: string, body: Uint8Array<ArrayBuffer>, contentType: string) {
  return fetch(url, { method: "PUT", body, headers: { "content-type": contentType } });
}

describe("storage adapter on S3-compatible storage", () => {
  it("accepts an upload that matches the signed type and length", async () => {
    const key = objectKey(tenantId, "documents", randomUUID());
    const url = await storage.presignUpload(key, "application/pdf", PDF.byteLength);

    const res = await upload(url, PDF, "application/pdf");
    expect(res.status).toBe(200);
    expect(await storage.head(key)).toEqual({ size: PDF.byteLength, contentType: "application/pdf" });
    expect(detectType(await storage.readHead(key))).toBe("application/pdf");
  });

  it("rejects an upload with a different content type than signed", async () => {
    const key = objectKey(tenantId, "documents", randomUUID());
    const url = await storage.presignUpload(key, "application/pdf", PDF.byteLength);

    const res = await upload(url, PDF, "text/html");
    expect(res.status).toBe(403);
    expect(await storage.head(key)).toBeNull();
  });

  it("rejects an upload larger than the signed length", async () => {
    const key = objectKey(tenantId, "documents", randomUUID());
    const url = await storage.presignUpload(key, "application/pdf", PDF.byteLength);

    const bigger = new Uint8Array(PDF.byteLength + 1024);
    bigger.set(PDF);
    const res = await upload(url, bigger, "application/pdf");
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(await storage.head(key)).toBeNull();
  });

  it("rejects an expired upload URL", async () => {
    const key = objectKey(tenantId, "documents", randomUUID());
    const url = await storage.presignUpload(key, "application/pdf", PDF.byteLength, 1);
    await new Promise((resolve) => setTimeout(resolve, 2_100));

    const res = await upload(url, PDF, "application/pdf");
    expect(res.status).toBe(403);
  });

  it("downloads as an attachment under an Arabic file name", async () => {
    const key = objectKey(tenantId, "documents", randomUUID());
    await storage.put(key, PDF, "application/pdf");

    const fileName = "عقد العمل.pdf";
    const res = await fetch(await storage.presignDownload(key, fileName));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toBe(`attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`);
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(PDF);
  });

  it("caps signed URLs at five minutes", async () => {
    const url = new URL(await storage.presignDownload(objectKey(tenantId, "documents", randomUUID()), "a.pdf", 3_600));
    expect(url.searchParams.get("X-Amz-Expires")).toBe("300");
  });
});

describe("prefix removal (the tenant purge, Phase 17)", () => {
  it("deletes everything under the tenant's prefix except the kept keys, and only that tenant's", async () => {
    const tenant = randomUUID();
    const neighbour = randomUUID();
    const keys = Array.from({ length: 5 }, () => objectKey(tenant, "documents", randomUUID()));
    const invoice = objectKey(tenant, "invoices", randomUUID());
    const theirs = objectKey(neighbour, "documents", randomUUID());
    for (const key of [...keys, invoice, theirs]) await storage.put(key, PDF, "application/pdf");

    expect(await storage.removePrefix(`t/${tenant}/`, new Set([invoice]))).toBe(5);
    for (const key of keys) expect(await storage.head(key)).toBeNull();
    expect(await storage.head(invoice)).not.toBeNull();
    expect(await storage.head(theirs)).not.toBeNull();
    // Again: nothing left to delete.
    expect(await storage.removePrefix(`t/${tenant}/`, new Set([invoice]))).toBe(0);
    await expect(storage.removePrefix("t/")).rejects.toThrow();
  });
});

// Phase 17: the malware scan against a real clamd (CI's ClamAV service, or docker compose).
// Skipped where CLAMAV_URL is unset or "off". EICAR is the industry's harmless test file.
const clamav = process.env.CLAMAV_URL && process.env.CLAMAV_URL !== "off" ? process.env.CLAMAV_URL : null;
const EICAR = new TextEncoder().encode(
  // Joined at run time, so desktop antivirus doesn't quarantine this source file.
  ["X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR", "-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*"].join(""),
);

describe.skipIf(!clamav)("malware scan of stored objects (clamd)", () => {
  it("passes a clean PDF and catches the EICAR test file, streamed from storage", async () => {
    const scanner = createClamdScanner(parseClamdUrl(clamav!));
    const clean = objectKey(tenantId, "documents", randomUUID());
    await storage.put(clean, PDF, "application/pdf");
    await expect(scanner.scan(await storage.stream(clean))).resolves.toEqual({ clean: true });

    const infected = objectKey(tenantId, "documents", randomUUID());
    await storage.put(infected, EICAR, "application/pdf");
    const verdict = await scanner.scan(await storage.stream(infected));
    expect(verdict.clean).toBe(false);
    expect(verdict.clean ? "" : verdict.signature).toMatch(/eicar/i);
  });
});
