// Runs once when the server starts (ARCHITECTURE §4.1). Node-only checks live in a
// separate module so the Edge compilation of this file stays free of Node APIs.
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { assertServerEnvironment } = await import("./instrumentation-node");
    assertServerEnvironment();
  }
}
