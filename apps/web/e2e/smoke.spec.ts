import { expect, test } from "@playwright/test";
import { ar, en, expectNoAxeViolations, LOCALE_COOKIE } from "./support";

// Public pages, no database writes. The full flows are in flows.spec.ts.

test.describe("sign-in page", () => {
  test("opening the app without a session leads to sign-in, in Arabic, right-to-left", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.locator("html")).toHaveAttribute("lang", "ar");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(ar.auth.login.title);
    await expectNoAxeViolations(page);
  });

  test("switches to English, left-to-right, and remembers it", async ({ page, context }) => {
    await page.goto("/login");
    await page.getByRole("button", { name: ar.common.switchLanguage }).click();

    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(en.auth.login.title);

    const cookie = (await context.cookies()).find((c) => c.name === LOCALE_COOKIE);
    expect(cookie?.value).toBe("en");
    expect(cookie?.httpOnly).toBe(true);

    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expectNoAxeViolations(page);
  });

  test("ignores an unsupported locale cookie", async ({ page, context, baseURL }) => {
    await context.addCookies([{ name: LOCALE_COOKIE, value: "fr", url: baseURL! }]);
    await page.goto("/login");
    await expect(page.locator("html")).toHaveAttribute("lang", "ar");
  });

  test("does not reveal the framework, and sends the security headers", async ({ request }) => {
    const res = await request.get("/login");
    const h = res.headers();
    expect(h["x-powered-by"]).toBeUndefined();
    expect(h["content-security-policy"]).toMatch(/script-src 'self' 'nonce-[^']+' 'strict-dynamic'/);
    expect(h["content-security-policy"]).toContain("frame-ancestors 'none'");
    expect(h["x-frame-options"]).toBe("DENY");
    expect(h["x-content-type-options"]).toBe("nosniff");
    expect(h["x-request-id"]).toMatch(/^[0-9a-f-]{36}$/);
  });
});

test.describe("public pages", () => {
  for (const locale of ["ar", "en"] as const) {
    const m = locale === "ar" ? ar : en;
    test(`signup and password reset are accessible (${locale})`, async ({ page, context, baseURL }) => {
      await context.addCookies([{ name: LOCALE_COOKIE, value: locale, url: baseURL! }]);
      await page.goto("/signup");
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(m.auth.signup.title);
      await expectNoAxeViolations(page);
      await page.goto("/reset-password");
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(m.auth.reset.title);
      await expectNoAxeViolations(page);
    });
  }

  test("a protected page without a session redirects to sign-in and comes back after", async ({ page }) => {
    await page.goto("/some-workspace/members?tab=all");
    await expect(page).toHaveURL(/\/login\?next=%2Fsome-workspace%2Fmembers%3Ftab%3Dall$/);
  });

  test("the verification step without a pending address offers a way back", async ({ page }) => {
    await page.goto("/verify-email");
    await expect(page.getByText(ar.auth.verify.expired)).toBeVisible();
    await page.getByRole("link", { name: ar.auth.verify.backToSignIn }).click();
    await expect(page).toHaveURL(/\/login$/);
  });
});

test.describe("health", () => {
  test("reports the database as reachable @db", async ({ request }) => {
    const res = await request.get("/api/health");
    expect(res.status()).toBe(200);
    expect(await res.json()).toMatchObject({ status: "ok", database: "ok" });
  });
});
