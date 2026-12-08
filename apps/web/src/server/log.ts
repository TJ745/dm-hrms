import "server-only";

// Structured JSON logs to stdout (ARCHITECTURE §15). Never log personal data: IDs only.
type Level = "debug" | "info" | "warn" | "error";

export function log(level: Level, msg: string, fields: Record<string, unknown> = {}): void {
  const line = JSON.stringify({ time: new Date().toISOString(), level, service: "web", msg, ...fields });
  if (level === "error" || level === "warn") console.error(line);
  else console.log(line);
}

export function errorFields(error: unknown): Record<string, unknown> {
  return error instanceof Error ? { error: error.message, name: error.name } : { error: String(error) };
}
