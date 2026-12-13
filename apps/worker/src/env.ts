import { z } from "zod";

// The only file in apps/worker that reads process.env (ARCHITECTURE §4.1).
const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  // pg-boss uses the DIRECT connection and its own role (ARCHITECTURE §10.2).
  DATABASE_URL_JOBS: z.url({ protocol: /^postgres(ql)?$/ }),
  // The outbox relay and system jobs read across tenants with the platform role (BYPASSRLS,
  // narrow grants: ARCHITECTURE §10.2).
  DATABASE_URL_PLATFORM: z.url({ protocol: /^postgres(ql)?$/ }),
  // Report exports run as the requesting member under row-level security (Phase 16, D79).
  DATABASE_URL_APP: z.url({ protocol: /^postgres(ql)?$/ }),
  SMTP_HOST: z.string().min(1),
  SMTP_PORT: z.coerce.number().int().positive(),
  SMTP_SECURE: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  SMTP_USER: z
    .string()
    .optional()
    .transform((v) => v || undefined),
  SMTP_PASSWORD: z
    .string()
    .optional()
    .transform((v) => v || undefined),
  EMAIL_FROM: z.string().min(3),
  /** Links in emails point here. */
  APP_URL: z.url(),
  // Push (Phase 14, D72): the Expo Push Service. The URL is only set for tests and local stand-ins.
  EXPO_PUSH_URL: z
    .string()
    .optional()
    .transform((v) => v || undefined),
  EXPO_ACCESS_TOKEN: z
    .string()
    .optional()
    .transform((v) => v || undefined),
  // Billing (Phase 6): the test provider in development and CI, Moyasar in production (D88).
  PAYMENT_PROVIDER: z.enum(["test", "moyasar"]).default("test"),
  PAYMENT_WEBHOOK_SECRET: z.string().min(32, "must be at least 32 characters"),
  MOYASAR_SECRET_KEY: z
    .string()
    .optional()
    .transform((v) => v || undefined),
  MOYASAR_PUBLISHABLE_KEY: z
    .string()
    .optional()
    .transform((v) => v || undefined),
  /** Error tracking and cron monitors (D16, D89). Unset means off. */
  SENTRY_DSN: z
    .string()
    .optional()
    .transform((v) => v || undefined),
  SENTRY_ENVIRONMENT: z.string().default("development"),
  /** AES-256-GCM key for the ZATCA signing key and CSID secrets: 32 bytes, base64. */
  BILLING_ENCRYPTION_KEY: z.string().refine((v) => Buffer.from(v, "base64").length === 32, "must be 32 bytes, base64"),
  // Generated PDFs (ADR-0011).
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
});

export type WorkerEnv = z.infer<typeof schema>;

export function loadEnv(): WorkerEnv {
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`Invalid worker environment. Check .env (see .env.example):\n${problems}`);
  }
  return parsed.data;
}
