import { z } from "zod";

// The only file in apps/worker that reads process.env (ARCHITECTURE §4.1).
const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  // pg-boss uses the DIRECT connection and its own role (ARCHITECTURE §10.2).
  DATABASE_URL_JOBS: z.url({ protocol: /^postgres(ql)?$/ }),
  // The outbox relay and system jobs read across tenants with the platform role (BYPASSRLS,
  // narrow grants: ARCHITECTURE §10.2).
  DATABASE_URL_PLATFORM: z.url({ protocol: /^postgres(ql)?$/ }),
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
