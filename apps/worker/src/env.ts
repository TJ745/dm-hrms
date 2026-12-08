import { z } from "zod";

// The only file in apps/worker that reads process.env (ARCHITECTURE §4.1).
const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  // pg-boss uses the DIRECT connection and its own role (ARCHITECTURE §10.2).
  DATABASE_URL_JOBS: z.url({ protocol: /^postgres(ql)?$/ }),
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
