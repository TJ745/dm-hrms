import "server-only";
import { z } from "zod";

// The only file in apps/web that reads process.env (ARCHITECTURE §4.1).
// Variables are added here as features start using them.
const serverSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    APP_URL: z.url(),
    DATABASE_URL_APP: z.url({ protocol: /^postgres(ql)?$/ }),
    DATABASE_URL_PLATFORM: z.url({ protocol: /^postgres(ql)?$/ }),
    /** BetterAuth: signs cookies and encrypts two-factor secrets (ADR-0005). */
    BETTER_AUTH_SECRET: z.string().min(32, "must be at least 32 characters"),
    /** Signs the short-lived tickets the browser shows the realtime server (ADR-0008). */
    REALTIME_TICKET_SECRET: z.string().min(32, "must be at least 32 characters"),
    NEXT_PUBLIC_REALTIME_URL: z.url(),
    /**
     * How many proxies in front of the app append to X-Forwarded-For. The client address is read
     * that many entries from the right, so a forged header can't dodge per-IP rate limits.
     */
    TRUSTED_PROXY_HOPS: z.coerce.number().int().min(1).max(5).default(1),
    // Billing (Phase 6): the test provider in development and CI, Moyasar in production (D88).
    PAYMENT_PROVIDER: z.enum(["test", "moyasar"]).default("test"),
    /** Verifies payment webhooks: the test provider's signing key, Moyasar's webhook secret_token. */
    PAYMENT_WEBHOOK_SECRET: z.string().min(32, "must be at least 32 characters"),
    /** Moyasar API keys (sk_/pk_, test or live): the secret key stays on the server. */
    MOYASAR_SECRET_KEY: z
      .string()
      .optional()
      .transform((v) => v || undefined),
    MOYASAR_PUBLISHABLE_KEY: z
      .string()
      .optional()
      .transform((v) => v || undefined),
    /** Error tracking (D16, D89): Sentry, EU region. Unset means off (development, CI). */
    SENTRY_DSN: z
      .string()
      .optional()
      .transform((v) => v || undefined),
    SENTRY_ENVIRONMENT: z.string().default("development"),
    /** Bearer token for /api/health/ops (queue depth, dead letters, outbox lag), for uptime checks. */
    OPS_HEALTH_TOKEN: z
      .string()
      .optional()
      .transform((v) => v || undefined)
      .pipe(z.string().min(32, "must be at least 32 characters").optional()),
    /** AES-256-GCM key for the ZATCA signing key and CSID secrets: 32 bytes, base64. Shared with the worker. */
    BILLING_ENCRYPTION_KEY: z
      .string()
      .refine((v) => Buffer.from(v, "base64").length === 32, "must be 32 bytes, base64"),
    /** AES-256-GCM key for tenant secrets kept in the database (QR station keys): 32 bytes, base64. */
    DATA_ENCRYPTION_KEY: z.string().refine((v) => Buffer.from(v, "base64").length === 32, "must be 32 bytes, base64"),
    // Private object storage (ADR-0011): files up- and download through short-lived signed URLs.
    S3_ENDPOINT: z
      .string()
      .optional()
      .transform((v) => v || undefined),
    S3_REGION: z.string().min(1),
    S3_BUCKET: z.string().min(1),
    S3_ACCESS_KEY_ID: z.string().min(1),
    S3_SECRET_ACCESS_KEY: z.string().min(1),
    S3_FORCE_PATH_STYLE: z
      .enum(["true", "false"])
      .default("false")
      .transform((v) => v === "true"),
    /**
     * The ClamAV daemon every upload is scanned with before it's usable (Phase 17), as
     * tcp://host:3310, or "off". Required in production; "off" there is a deliberate choice.
     */
    CLAMAV_URL: z.union([z.literal("off"), z.url({ protocol: /^tcp$/ })]).optional(),
  })
  .refine((env) => env.NODE_ENV !== "production" || env.CLAMAV_URL !== undefined, {
    path: ["CLAMAV_URL"],
    message: 'required in production (tcp://host:3310, or "off" to run without malware scanning)',
  })
  .refine((env) => env.PAYMENT_PROVIDER !== "moyasar" || (!!env.MOYASAR_SECRET_KEY && !!env.MOYASAR_PUBLISHABLE_KEY), {
    path: ["MOYASAR_SECRET_KEY"],
    message: "required with PAYMENT_PROVIDER=moyasar (with MOYASAR_PUBLISHABLE_KEY)",
  });

export type ServerEnv = z.infer<typeof serverSchema>;

let cached: ServerEnv | undefined;

/** Parses and caches the server environment. Throws a readable error listing every problem. */
export function serverEnv(): ServerEnv {
  if (cached) return cached;
  const parsed = serverSchema.safeParse(process.env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`Invalid server environment. Check .env (see .env.example):\n${problems}`);
  }
  cached = parsed.data;
  return cached;
}

/** True while `next build` runs: the database isn't needed to build. */
export function isBuildPhase(): boolean {
  return process.env.NEXT_PHASE === "phase-production-build";
}
