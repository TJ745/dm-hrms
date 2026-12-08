import { loadEnv } from "./env";
import { log } from "./log";
import { createRealtimeServer } from "./server";

const env = loadEnv();
const { http, io } = createRealtimeServer(new URL(env.APP_URL).origin);

http.listen(env.REALTIME_PORT, () => log("info", "realtime listening", { port: env.REALTIME_PORT }));

const shutdown = (signal: string) => {
  log("info", "realtime stopping", { signal });
  io.close(() => process.exit(0));
};
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
