import { loadEnv } from "./env";
import { listen } from "./listener";
import { log, startSentry } from "./log";
import { createRealtimeServer } from "./server";

const env = loadEnv();
startSentry(env.SENTRY_DSN, env.SENTRY_ENVIRONMENT);
let listener: ReturnType<typeof listen> | null = null;
const server = createRealtimeServer({
  allowedOrigin: new URL(env.APP_URL).origin,
  ticketSecret: env.REALTIME_TICKET_SECRET,
  ready: () => listener?.ready() ?? false,
});
listener = listen(env.DATABASE_URL_APP, server.deliver);

server.http.listen(env.REALTIME_PORT, () => log("info", "realtime listening", { port: env.REALTIME_PORT }));

const shutdown = (signal: string) => {
  log("info", "realtime stopping", { signal });
  void listener?.stop();
  server.io.close(() => process.exit(0));
};
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
