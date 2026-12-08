import { z } from "zod";

// The only file in apps/realtime that reads process.env (ARCHITECTURE §4.1).
const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  REALTIME_PORT: z.coerce.number().int().positive().default(4001),
  // Browsers may only connect from the web app's origin.
  APP_URL: z.url(),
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
