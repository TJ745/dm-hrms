// Runs the standalone server exactly as the Docker image does (apps/web/Dockerfile):
// static assets and public files are copied next to server.js first.
// Used by the Playwright smoke suite so CI exercises the production artefact.
import { spawn } from "node:child_process";
import { cpSync, existsSync } from "node:fs";
import path from "node:path";

const appDir = path.resolve(import.meta.dirname, "..");
const standaloneApp = path.join(appDir, ".next/standalone/apps/web");
const server = path.join(standaloneApp, "server.js");

if (!existsSync(server)) {
  console.error(`No standalone build at ${server}. Run "pnpm build" first.`);
  process.exit(1);
}

cpSync(path.join(appDir, ".next/static"), path.join(standaloneApp, ".next/static"), { recursive: true });
cpSync(path.join(appDir, "public"), path.join(standaloneApp, "public"), { recursive: true });

const child = spawn(process.execPath, [server], { stdio: "inherit", env: process.env });
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
child.on("exit", (code) => process.exit(code ?? 0));
