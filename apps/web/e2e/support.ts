import { createHmac } from "node:crypto";
import { createRequire } from "node:module";
import AxeBuilder from "@axe-core/playwright";
import type Messages from "@dmhr/i18n/messages/en.json";
import { expect, type BrowserContext, type Page } from "@playwright/test";

const require = createRequire(import.meta.url);
export const ar = require("@dmhr/i18n/messages/ar.json") as typeof Messages;
export const en = require("@dmhr/i18n/messages/en.json") as typeof Messages;

export const LOCALE_COOKIE = "dmhr_locale";
export const PASSWORD = "e2e-Passw0rd-long";

export async function expectNoAxeViolations(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  // Each violation names its elements, so a failure says where to look.
  expect(
    violations.map(
      (v) => `${v.id}: ${v.help} (${v.nodes.length}): ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`,
    ),
  ).toEqual([]);
}

export async function setLocaleCookie(context: BrowserContext, baseURL: string, locale: "ar" | "en") {
  await context.addCookies([{ name: LOCALE_COOKIE, value: locale, url: baseURL }]);
}

/** A fresh address per run, so runs and retries never collide. */
export function uniqueEmail(label: string): string {
  return `e2e-${label}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}@example.test`;
}

// --- Mailpit (docker-compose.yml locally, a service container in CI) -----------------------

const MAILPIT = process.env.MAILPIT_URL ?? "http://127.0.0.1:8025";

export async function mailpitReachable(): Promise<boolean> {
  try {
    return (await fetch(`${MAILPIT}/api/v1/info`, { signal: AbortSignal.timeout(2_000) })).ok;
  } catch {
    return false;
  }
}

type Summary = { ID: string; Subject: string; Created: string };

/**
 * The newest message to `to` whose text matches `pattern`, waiting for the worker to relay it
 * from the outbox. Returns the match.
 */
export async function waitForMail(to: string, pattern: RegExp, after = new Date(0)): Promise<RegExpMatchArray> {
  const deadline = Date.now() + 45_000;
  while (Date.now() < deadline) {
    const res = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}&limit=20`);
    const { messages } = (await res.json()) as { messages: Summary[] | null };
    for (const m of messages ?? []) {
      if (new Date(m.Created) < after) continue;
      const full = (await (await fetch(`${MAILPIT}/api/v1/message/${m.ID}`)).json()) as { Text: string };
      const match = full.Text.match(pattern);
      if (match) return match;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`No email to ${to} matching ${pattern} within 45 s. Is the worker running?`);
}

export const CODE = /\b(\d{6})\b/;

// --- TOTP (RFC 6238: SHA-1, 30 s, 6 digits, as BetterAuth issues) --------------------------

function base32(input: string): Buffer {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const c of input.replace(/=+$/, "").toUpperCase()) {
    const v = alphabet.indexOf(c);
    if (v < 0) throw new Error("not base32");
    bits += v.toString(2).padStart(5, "0");
  }
  const bytes = bits.match(/.{8}/g) ?? [];
  return Buffer.from(bytes.map((b) => parseInt(b, 2)));
}

export function totp(secret: string, now = Date.now()): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(now / 1000 / 30)));
  const mac = createHmac("sha1", base32(secret)).update(counter).digest();
  const offset = mac[mac.length - 1]! & 0x0f;
  const code = (mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
  return code.toString().padStart(6, "0");
}
