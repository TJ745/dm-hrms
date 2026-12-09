import { createClient } from "@dmhr/database";
import { expect as baseExpect, test, type Browser, type BrowserContext } from "@playwright/test";
import {
  CODE,
  en,
  expectNoAxeViolations,
  mailpitReachable,
  PASSWORD,
  setLocaleCookie,
  totp,
  uniqueEmail,
  waitForMail,
} from "./support";

/**
 * Phase 6 flows end to end @db @email: an owner subscribes through the hosted test checkout
 * (D34), and the platform console stays hidden from customers and needs two-step sign-in from
 * staff (MODULES A). Needs the database, the worker and Mailpit, like the Phase 5 flows.
 */
test.describe.configure({ mode: "serial" });

const expect = baseExpect.configure({ timeout: 30_000 });
test.skip(({ isMobile }) => isMobile, "Runs once, on desktop: it creates accounts.");

test.beforeAll(async () => {
  const up = await mailpitReachable();
  if (!up && process.env.CI) throw new Error("Mailpit is not reachable");
  test.skip(!up, "Needs Mailpit and the worker: `docker compose up -d` and `pnpm dev`.");
});

async function newContext(browser: Browser, baseURL: string): Promise<BrowserContext> {
  const ip = `198.19.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}`;
  const context = await browser.newContext({ baseURL, extraHTTPHeaders: { "x-forwarded-for": ip } });
  await setLocaleCookie(context, baseURL, "en");
  return context;
}

const owner = { name: "Faisal Al-Harbi", email: uniqueEmail("billing"), slug: `e2e-b-${Date.now().toString(36)}` };

test("subscribes to a plan through the test checkout", async ({ browser, baseURL }) => {
  test.setTimeout(150_000);
  const context = await newContext(browser, baseURL!);
  const page = await context.newPage();
  const started = new Date();

  await page.goto("/signup");
  await page.getByLabel(en.auth.signup.name).fill(owner.name);
  await page.getByLabel(en.auth.signup.email).fill(owner.email);
  await page.getByLabel(en.auth.signup.password).fill(PASSWORD);
  await page.getByLabel(en.auth.signup.workspaceName).fill("E2E Billing Co");
  await page.getByLabel(en.auth.signup.workspaceSlug).fill(owner.slug);
  await page.getByRole("button", { name: en.auth.signup.submit }).click();
  const [, code] = await waitForMail(owner.email, CODE, started);
  await page.getByLabel(en.auth.verify.code).fill(code!);
  await page.getByRole("button", { name: en.auth.verify.submit }).click();
  // No company yet, so the owner lands in the setup wizard (D42).
  await expect(page).toHaveURL(new RegExp(`/${owner.slug}/setup$`));

  // The console doesn't exist for customers.
  await page.goto("/platform");
  await expect(page.getByRole("heading", { name: en.states.notFound.title })).toBeVisible();

  await page.goto(`/${owner.slug}/billing`);
  await expect(page.getByRole("heading", { level: 1, name: en.billing.title })).toBeVisible();
  await expect(page.getByText(en.billing.testMode)).toBeVisible();
  await expectNoAxeViolations(page);

  // Billing details first (ZATCA needs the buyer's VAT or CR number and national address).
  const p = en.billing.profile;
  await page.getByLabel(p.legalName).fill("E2E Billing Co LLC");
  await page.getByLabel(p.vatNumber).fill("300000000000003");
  await page.getByLabel(p.street).fill("Olaya Street");
  await page.getByLabel(p.building).fill("1234");
  await page.getByLabel(p.district).fill("Al Olaya");
  await page.getByLabel(p.city).fill("Riyadh");
  await page.getByLabel(p.postalCode).fill("12211");
  await page.getByLabel(p.billingEmail).fill(owner.email);
  await page.getByRole("button", { name: p.save }).click();
  await expect(page.getByText(p.saved)).toBeVisible();

  await page.getByRole("button", { name: en.billing.plans.subscribe }).first().click();
  await expect(page).toHaveURL(/\/test-gateway\/tc_[0-9a-f]+/);
  await expect(page.getByText(en.testGateway.notice)).toBeVisible();
  await expectNoAxeViolations(page);
  await page.getByRole("button", { name: en.testGateway.cards.success }).click();

  await expect(page).toHaveURL(new RegExp(`/${owner.slug}/billing$`));
  await expect(page.getByText(en.billing.status.active, { exact: true })).toBeVisible();
  await expect(page.getByText(/ending 1111/)).toBeVisible();
  await context.close();
});

test("lets platform staff into the console only with two-step sign-in", async ({ browser, baseURL }) => {
  test.setTimeout(150_000);
  // Make the owner platform staff, as `pnpm db:grant-admin` does.
  const platform = createClient({
    connectionString: process.env.DATABASE_URL_PLATFORM!,
    max: 1,
    applicationName: "dmhr-e2e",
  });
  try {
    const user = await platform.user.findUniqueOrThrow({ where: { email: owner.email }, select: { id: true } });
    await platform.platformAdmin.create({ data: { userId: user.id, role: "super_admin" } });
  } finally {
    await platform.$disconnect();
  }

  const context = await newContext(browser, baseURL!);
  const page = await context.newPage();
  await page.goto("/platform");
  await page.getByLabel(en.auth.login.email).fill(owner.email);
  await page.getByLabel(en.auth.login.password).fill(PASSWORD);
  await page.getByRole("button", { name: en.auth.login.submit }).click();

  // No two-step sign-in yet: sent to set it up.
  await expect(page).toHaveURL(/\/account\?require=2fa$/);
  await expect(page.getByText(en.account.twoFactor.requiredForPlatform)).toBeVisible();
  await page.getByLabel(en.account.twoFactor.passwordToEnable).fill(PASSWORD);
  await page.getByRole("button", { name: en.account.twoFactor.enable }).click();
  const secret = (await page.getByText(en.account.twoFactor.manual).locator("bdi").textContent())?.trim() ?? "";
  await page.getByLabel(en.account.twoFactor.code).fill(totp(secret));
  await page.getByRole("button", { name: en.account.twoFactor.confirm }).click();
  await expect(page.getByText(en.account.twoFactor.enabled)).toBeVisible();

  await page.goto("/platform");
  await expect(page.getByRole("heading", { level: 1, name: en.platform.dashboard.title })).toBeVisible();
  await expectNoAxeViolations(page);

  await page.goto(`/platform/tenants?q=${owner.slug}`);
  await page.getByRole("link", { name: "E2E Billing Co" }).click();
  await expect(page.getByText(en.platform.tenant.subscription, { exact: true })).toBeVisible();
  await expect(page.getByText(en.billing.status.active, { exact: true }).first()).toBeVisible();
  await expectNoAxeViolations(page);

  await page.goto("/platform/plans");
  await expect(page.getByRole("heading", { level: 1, name: en.platform.plans.title })).toBeVisible();
  await expectNoAxeViolations(page);
  await context.close();
});
