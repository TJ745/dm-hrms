// Structured JSON logs to stdout (ARCHITECTURE §15). Never log personal data.
type Level = "debug" | "info" | "warn" | "error";

export function log(level: Level, msg: string, fields: Record<string, unknown> = {}): void {
  const line = JSON.stringify({ time: new Date().toISOString(), level, service: "realtime", msg, ...fields });
  if (level === "error" || level === "warn") console.error(line);
  else console.log(line);
}
