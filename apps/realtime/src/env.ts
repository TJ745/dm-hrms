import { z } from "zod";

// The only file in apps/realtime that reads process.env (ARCHITECTURE §4.1).
const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  REALTIME_PORT: z.coerce.number().int().positive().default(4001),
  // Browsers may only connect from the web app's origin.
  APP_URL: z.url(),
  // Verifies the one-minute tickets the web app signs (ADR-0008). Shared with web.
  REALTIME_TICKET_SECRET: z.string().min(32, "must be at least 32 characters"),
  // The app role (no BYPASSRLS). Realtime only LISTENs; it never reads tables.
  DATABASE_URL_APP: z.url(),
  /** Error tracking (D16, D89). Unset means off. */
  SENTRY_DSN: z
    .string()
    .optional()
    .transform((v) => v || undefined),
  SENTRY_ENVIRONMENT: z.string().default("development"),
});

export type RealtimeEnv = z.infer<typeof schema>;

export function loadEnv(): RealtimeEnv {
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`Invalid realtime environment. Check .env (see .env.example):\n${problems}`);
  }
  return parsed.data;
}
