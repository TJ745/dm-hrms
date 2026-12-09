// Usage: pnpm storage:setup [extra origins...] (runs the bucket:setup script of @dmhr/storage)
// Creates the bucket if it's missing and lets browsers upload to it (ARCHITECTURE §11: the
// browser PUTs straight to storage with a pre-signed URL, so the bucket needs a CORS rule for
// the app's origin). Only PUT is allowed: downloads are plain links, not cross-origin requests.
import { existsSync } from "node:fs";
import path from "node:path";
import { CreateBucketCommand, HeadBucketCommand, PutBucketCorsCommand } from "@aws-sdk/client-s3";
import { createStorage } from "../src";

const envFile = path.resolve(import.meta.dirname, "../../../.env");
if (existsSync(envFile)) process.loadEnvFile(envFile);

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set (see .env.example)`);
  return value;
}

const storage = createStorage({
  endpoint: process.env.S3_ENDPOINT || undefined,
  region: required("S3_REGION"),
  bucket: required("S3_BUCKET"),
  accessKeyId: required("S3_ACCESS_KEY_ID"),
  secretAccessKey: required("S3_SECRET_ACCESS_KEY"),
  forcePathStyle: process.env.S3_FORCE_PATH_STYLE === "true",
});

// The app's own origin, and the end-to-end server (apps/web/playwright.config.ts) locally.
const origins = new Set([new URL(required("APP_URL")).origin, ...process.argv.slice(2).map((o) => new URL(o).origin)]);
if (new URL(required("APP_URL")).hostname === "localhost") origins.add("http://127.0.0.1:3100");

try {
  await storage.s3.send(new HeadBucketCommand({ Bucket: storage.bucket }));
  console.log(`✔ bucket ${storage.bucket} exists`);
} catch {
  await storage.s3.send(new CreateBucketCommand({ Bucket: storage.bucket }));
  console.log(`✔ created bucket ${storage.bucket}`);
}

await storage.s3.send(
  new PutBucketCorsCommand({
    Bucket: storage.bucket,
    CORSConfiguration: {
      CORSRules: [
        {
          AllowedOrigins: [...origins],
          AllowedMethods: ["PUT"],
          AllowedHeaders: ["content-type"],
          MaxAgeSeconds: 3600,
        },
      ],
    },
  }),
);
console.log(`✔ uploads allowed from ${[...origins].join(", ")}`);
