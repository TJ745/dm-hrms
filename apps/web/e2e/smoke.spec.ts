import { createRequire } from "node:module";
import AxeBuilder from "@axe-core/playwright";
import type Messages from "@dmhr/i18n/messages/en.json";
import { expect, test, type Page } from "@playwright/test";

const require = createRequire(import.meta.url);
const ar = require("@dmhr/i18n/messages/ar.json") as typeof Messages;
const en = require("@dmhr/i18n/messages/en.json") as typeof Messages;

const LOCALE_COOKIE = "dmhr_locale";

async function expectNoAxeViolations(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(violations.map((v) => `${v.id}: ${v.help} (${v.nodes.length})`)).toEqual([]);
}

test.describe("setup page", () => {
  test("defaults to Arabic, right-to-left", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute("lang", "ar");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(ar.setup.title);
    await expectNoAxeViolations(page);
  });

  test("switches to English, left-to-right, and remembers it", async ({ page, context }) => {
    await page.goto("/");
    await page.getByRole("button", { name: ar.common.switchLanguage }).click();

    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(en.setup.title);

    const cookie = (await context.cookies()).find((c) => c.name === LOCALE_COOKIE);
    expect(cookie?.value).toBe("en");
    expect(cookie?.httpOnly).toBe(true);

    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expectNoAxeViolations(page);
  });

  test("ignores an unsupported locale cookie", async ({ page, context, baseURL }) => {
    await context.addCookies([{ name: LOCALE_COOKIE, value: "fr", url: baseURL! }]);
    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute("lang", "ar");
  });

  test("does not reveal the framework", async ({ request }) => {
    const res = await request.get("/");
    expect(res.headers()["x-powered-by"]).toBeUndefined();
  });
});

test.describe("health", () => {
  test("reports the database as reachable @db", async ({ request }) => {
    const res = await request.get("/api/health");
    expect(res.status()).toBe(200);
    expect(await res.json()).toMatchObject({ status: "ok", database: "ok" });
  });
});
