import { expect as baseExpect, test, type Browser, type BrowserContext } from "@playwright/test";
import {
  ar,
  CODE,
  en,
  expectNoAxeViolations,
  mailpitReachable,
  PASSWORD,
  totp,
  uniqueEmail,
  setLocaleCookie,
  waitForMail,
} from "./support";

/**
 * Phase 5 flows end to end @db @email: signup with an emailed code (D32, D33), inviting a member
 * who signs up in Arabic and joins, and sign-in with two-step verification. Needs the database,
 * the worker (it sends the email from the outbox) and Mailpit. CI runs all three.
 */
test.describe.configure({ mode: "serial" });

// Submits hash passwords (Argon2id, ADR-0005) and wait on the database and the outbox.
const expect = baseExpect.configure({ timeout: 30_000 });
test.skip(({ isMobile }) => isMobile, "Runs once, on desktop: it creates accounts.");

test.beforeAll(async () => {
  const up = await mailpitReachable();
  if (!up && process.env.CI) throw new Error("Mailpit is not reachable");
  test.skip(!up, "Needs Mailpit and the worker: `docker compose up -d` and `pnpm dev`.");
});

/**
 * Each browser gets its own client address. Without a proxy in front, Next.js keeps the
 * X-Forwarded-For the client sends, so this keeps reruns clear of the per-IP signup limit.
 */
async function newContext(browser: Browser, baseURL: string, locale: "ar" | "en"): Promise<BrowserContext> {
  const ip = `198.18.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}`;
  const context = await browser.newContext({ baseURL, extraHTTPHeaders: { "x-forwarded-for": ip } });
  await setLocaleCookie(context, baseURL, locale);
  return context;
}

const owner = {
  name: "Noura Al-Qahtani",
  email: uniqueEmail("owner"),
  slug: `e2e-${Date.now().toString(36)}`,
};

test("signs up, verifies the emailed code and lands in the new workspace", async ({ browser, baseURL }) => {
  const context = await newContext(browser, baseURL!, "en");
  const page = await context.newPage();
  const started = new Date();

  await page.goto("/signup");
  await page.getByLabel(en.auth.signup.name).fill(owner.name);
  await page.getByLabel(en.auth.signup.email).fill(owner.email);
  await page.getByLabel(en.auth.signup.password).fill(PASSWORD);
  await page.getByLabel(en.auth.signup.workspaceName).fill("E2E Trading Co");
  await page.getByLabel(en.auth.signup.workspaceSlug).fill(owner.slug);
  await page.getByRole("button", { name: en.auth.signup.submit }).click();

  await expect(page).toHaveURL(/\/verify-email$/);
  await expect(page.getByText(owner.email)).toBeVisible();
  await expectNoAxeViolations(page);

  const [, code] = await waitForMail(owner.email, CODE, started);
  await page.getByLabel(en.auth.verify.code).fill(code!);
  await page.getByRole("button", { name: en.auth.verify.submit }).click();

  await expect(page).toHaveURL(new RegExp(`/${owner.slug}$`));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(`Welcome, ${owner.name}`);
  await expectNoAxeViolations(page);
  await context.close();
});

test("invites a member, who creates an account in Arabic and joins", async ({ browser, baseURL }) => {
  test.setTimeout(120_000);
  const invitee = { name: "خالد العتيبي", email: uniqueEmail("member") };

  // The owner signs in and sends the invitation.
  const ownerContext = await newContext(browser, baseURL!, "en");
  const ownerPage = await ownerContext.newPage();
  await ownerPage.goto(`/${owner.slug}/members`);
  await expect(ownerPage).toHaveURL(/\/login\?next=/);
  await ownerPage.getByLabel(en.auth.login.email).fill(owner.email);
  await ownerPage.getByLabel(en.auth.login.password).fill(PASSWORD);
  await ownerPage.getByRole("button", { name: en.auth.login.submit }).click();
  await expect(ownerPage).toHaveURL(new RegExp(`/${owner.slug}/members$`));
  await expectNoAxeViolations(ownerPage);

  const sentAt = new Date();
  await ownerPage.getByRole("button", { name: en.members.invite.open }).click();
  const dialog = ownerPage.getByRole("dialog", { name: en.members.invite.title });
  await dialog.getByLabel(en.members.invite.email).fill(invitee.email);
  await dialog.getByRole("checkbox", { name: "Employee", exact: true }).check();
  await dialog.getByRole("button", { name: en.members.invite.send }).click();
  await expect(ownerPage.getByText(en.members.invite.sent)).toBeVisible();

  const [link] = await waitForMail(invitee.email, /https?:\/\/\S+\/invite\/[A-Za-z0-9_-]+/, sentAt);
  const invitePath = new URL(link).pathname;

  // The invitee has no account yet, and reads the app in Arabic.
  const context = await newContext(browser, baseURL!, "ar");
  const page = await context.newPage();
  await page.goto(invitePath);
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.getByText(ar.invite.signInFirst)).toBeVisible();
  await expectNoAxeViolations(page);
  await page.getByRole("link", { name: ar.invite.createAccount }).click();

  const signupAt = new Date();
  await page.getByLabel(ar.auth.signup.name).fill(invitee.name);
  await page.getByLabel(ar.auth.signup.email).fill(invitee.email);
  await page.getByLabel(ar.auth.signup.password).fill(PASSWORD);
  await page.getByRole("button", { name: ar.auth.signup.submitInvited }).click();
  await expect(page).toHaveURL(/\/verify-email$/);

  const [, code] = await waitForMail(invitee.email, CODE, signupAt);
  await page.getByLabel(ar.auth.verify.code).fill(code!);
  await page.getByRole("button", { name: ar.auth.verify.submit }).click();

  // Verification returns to the invitation, which the invitee accepts.
  await expect(page).toHaveURL(new RegExp(`${invitePath}$`));
  await expectNoAxeViolations(page);
  await page.getByRole("button", { name: ar.invite.accept }).click();
  await expect(page).toHaveURL(new RegExp(`/${owner.slug}$`));
  await expect(page.getByRole("heading", { level: 1 })).toContainText(invitee.name);
  await expectNoAxeViolations(page);

  // The owner now sees the new member.
  await ownerPage.reload();
  await expect(ownerPage.getByText(invitee.name)).toBeVisible();

  // An invitation works once.
  await page.goto(invitePath);
  await expect(page.getByText(ar.invite.invalidTitle)).toBeVisible();

  await context.close();
  await ownerContext.close();
});

test("turns on two-step verification and signs in with an authenticator code", async ({ browser, baseURL }) => {
  test.setTimeout(150_000);
  const context = await newContext(browser, baseURL!, "en");
  const page = await context.newPage();

  await page.goto("/account");
  await page.getByLabel(en.auth.login.email).fill(owner.email);
  await page.getByLabel(en.auth.login.password).fill(PASSWORD);
  await page.getByRole("button", { name: en.auth.login.submit }).click();
  await expect(page).toHaveURL(/\/account$/);

  await page.getByLabel(en.account.twoFactor.passwordToEnable).fill(PASSWORD);
  await page.getByRole("button", { name: en.account.twoFactor.enable }).click();
  const secret = (await page.getByText(en.account.twoFactor.manual).locator("bdi").textContent())?.trim() ?? "";
  expect(secret).toMatch(/^[A-Z2-7]+=*$/);
  await expectNoAxeViolations(page);

  const enabledAt = Date.now();
  await page.getByLabel(en.account.twoFactor.code).fill(totp(secret));
  await page.getByRole("button", { name: en.account.twoFactor.confirm }).click();
  await expect(page.getByText(en.account.twoFactor.enabled)).toBeVisible();
  await context.close();

  // A new device: the password alone isn't enough.
  const device = await newContext(browser, baseURL!, "en");
  const p = await device.newPage();
  await p.goto("/login");
  await p.getByLabel(en.auth.login.email).fill(owner.email);
  await p.getByLabel(en.auth.login.password).fill(PASSWORD);
  await p.getByRole("button", { name: en.auth.login.submit }).click();
  await expect(p).toHaveURL(/\/two-factor/);
  await expect(p.getByRole("heading", { level: 1 })).toHaveText(en.auth.twoFactor.title);
  await expectNoAxeViolations(p);

  // A wrong code is refused.
  await p.getByLabel(en.auth.twoFactor.totp.label).fill("000000");
  await p.getByRole("button", { name: en.auth.twoFactor.submit }).click();
  await expect(p.getByRole("alert")).toBeVisible();

  // Use a fresh time step, so the code that turned 2FA on isn't reused.
  const step = (t: number) => Math.floor(t / 30_000);
  while (step(Date.now()) === step(enabledAt)) await p.waitForTimeout(1_000);
  await p.getByLabel(en.auth.twoFactor.totp.label).fill(totp(secret));
  await p.getByRole("button", { name: en.auth.twoFactor.submit }).click();
  await expect(p).toHaveURL(new RegExp(`/${owner.slug}$`));
  await device.close();
});
