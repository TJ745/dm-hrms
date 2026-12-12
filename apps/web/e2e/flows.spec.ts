import {
  expect as baseExpect,
  test,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
} from "@playwright/test";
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
 * X-Forwarded-For the client sends, so this keeps reruns clear of the per-IP signup limit. Only
 * the app's own requests carry it: on the direct upload to storage it would be an extra header
 * the bucket's CORS rule doesn't allow.
 */
async function newContext(browser: Browser, baseURL: string, locale: "ar" | "en"): Promise<BrowserContext> {
  const ip = `198.18.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}`;
  const context = await browser.newContext({ baseURL });
  await context.route(`${new URL(baseURL).origin}/**`, (route) =>
    route.continue({ headers: { ...route.request().headers(), "x-forwarded-for": ip } }),
  );
  await setLocaleCookie(context, baseURL, locale);
  return context;
}

const owner = {
  name: "Noura Al-Qahtani",
  email: uniqueEmail("owner"),
  slug: `e2e-${Date.now().toString(36)}`,
};

test("signs up, verifies the emailed code and lands in the new workspace", async ({ browser, baseURL }) => {
  test.setTimeout(120_000);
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

  // A new workspace has no company, so the owner lands in the setup wizard (D42).
  await expect(page).toHaveURL(new RegExp(`/${owner.slug}/setup$`));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(en.setup.title);
  await expectNoAxeViolations(page);
  await page.goto(`/${owner.slug}`);
  await expect(page).toHaveURL(new RegExp(`/${owner.slug}/setup$`));

  // The company step is required; the rest can be skipped.
  const o = en.organization;
  await page.getByLabel(o.fields.nameAr).fill("شركة التجارة التجريبية");
  await page.getByLabel(o.fields.nameEn).fill("E2E Trading Co");
  await page.getByLabel(o.company.crNumber).fill(`7${String(Date.now()).slice(-9)}`);
  await page.getByRole("button", { name: o.company.create }).click();
  await expect(page).toHaveURL(new RegExp(`/${owner.slug}/setup\\?step=branches$`));
  await expectNoAxeViolations(page);

  await page.getByRole("textbox", { name: o.fields.code, exact: true }).fill("RUH");
  await page.getByLabel(o.fields.nameAr).fill("فرع الرياض");
  await page.getByLabel(o.fields.nameEn).fill("Riyadh branch");
  await page.getByRole("button", { name: en.setup.addBranch }).click();
  await expect(page.getByRole("list", { name: en.setup.added })).toContainText("Riyadh branch");
  await page.getByRole("link", { name: en.setup.continue }).click();
  await expect(page).toHaveURL(/step=departments$/);
  await page.getByRole("link", { name: en.setup.skip }).click();
  // The leave presets came with the company (D54): the step is done already.
  await expect(page).toHaveURL(/step=leave$/);
  await expect(page.getByRole("list", { name: en.setup.leaveTypes })).toContainText("Annual leave");
  await expectNoAxeViolations(page);
  await page.getByRole("link", { name: en.setup.continue }).click();
  await expect(page).toHaveURL(/step=holidays$/);
  await expectNoAxeViolations(page);

  // Home now shows the welcome and the checklist of what's left.
  await page.goto(`/${owner.slug}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(`Welcome, ${owner.name}`);
  await expect(page.getByText(en.setup.checklistTitle)).toBeVisible();
  await expectNoAxeViolations(page);
  await context.close();
});

test("shows the organization pages in English and Arabic", async ({ browser, baseURL }) => {
  test.setTimeout(180_000);
  for (const locale of ["en", "ar"] as const) {
    const m = locale === "en" ? en : ar;
    const context = await newContext(browser, baseURL!, locale);
    const page = await context.newPage();
    await page.goto(`/${owner.slug}/organization`);
    await page.getByLabel(m.auth.login.email).fill(owner.email);
    await page.getByLabel(m.auth.login.password).fill(PASSWORD);
    await page.getByRole("button", { name: m.auth.login.submit }).click();
    await expect(page).toHaveURL(new RegExp(`/${owner.slug}/organization$`));
    await expect(page.locator("html")).toHaveAttribute("dir", locale === "ar" ? "rtl" : "ltr");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(m.organization.title);
    await expectNoAxeViolations(page);

    // The company's pages, each through its tab.
    await page.getByRole("link", { name: locale === "en" ? "E2E Trading Co" : "شركة التجارة التجريبية" }).click();
    await expect(page.getByRole("heading", { level: 2, name: m.organization.company.profileTitle })).toBeVisible();
    await expectNoAxeViolations(page);
    const tabs = page.getByRole("navigation", { name: m.organization.tabsLabel });
    for (const tab of ["settings", "branches", "departments", "jobs", "calendars"] as const) {
      await tabs.getByRole("link", { name: m.organization.tabs[tab] }).click();
      await expect(tabs.getByRole("link", { name: m.organization.tabs[tab] })).toHaveAttribute("aria-current", "page");
      await expectNoAxeViolations(page);
    }

    // The default calendar, and the Saudi holiday estimate for HR to confirm (D43).
    const calendar = locale === "en" ? "Main calendar" : "التقويم الرئيسي";
    await page.getByRole("link", { name: calendar }).click();
    await expect(page.getByRole("heading", { level: 2, name: calendar })).toBeVisible();
    await expectNoAxeViolations(page);
    if (locale === "en") {
      await page.getByRole("button", { name: /^Saudi holidays \d{4}$/ }).click();
      const dialog = page.getByRole("dialog");
      await expect(dialog.getByText(en.organization.preset.estimateNote)).toBeVisible();
      await expect(dialog.getByLabel("National Day")).toBeChecked();
      await expectNoAxeViolations(page);
      await dialog.getByRole("button", { name: en.organization.preset.save }).click();
      await expect(page.getByRole("dialog")).toBeHidden();
      await expect(page.getByRole("cell", { name: "National Day", exact: true })).toBeVisible();
    }

    await page.goto(`/${owner.slug}/organization/chart`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(m.organization.chart.title);
    await expectNoAxeViolations(page);
    await context.close();
  }
});

/** Picks an option of a labelled select (a Radix listbox, not a native select). */
async function choose(scope: Page | Locator, page: Page, label: string, option: string) {
  await scope.getByRole("combobox", { name: label }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

async function signIn(page: Page, m: typeof en, path: string) {
  await page.goto(path);
  await page.getByLabel(m.auth.login.email).fill(owner.email);
  await page.getByLabel(m.auth.login.password).fill(PASSWORD);
  await page.getByRole("button", { name: m.auth.login.submit }).click();
  await expect(page).toHaveURL(new RegExp(`${path.replace(/[?]/g, "\\?")}$`));
}

test("hires an employee and keeps their documents, in English and Arabic", async ({ browser, baseURL }) => {
  test.setTimeout(240_000);
  const context = await newContext(browser, baseURL!, "en");
  const page = await context.newPage();
  const o = en.organization;
  const f = en.employees.fields;

  // The departments step was skipped at signup; a hire needs one.
  await signIn(page, en, `/${owner.slug}/setup?step=departments`);
  await page.getByRole("textbox", { name: o.fields.code, exact: true }).fill("OPS");
  await page.getByLabel(o.fields.nameAr).fill("العمليات");
  await page.getByLabel(o.fields.nameEn).fill("Operations");
  await page.getByRole("button", { name: en.setup.addDepartment }).click();
  await expect(page.getByRole("list", { name: en.setup.added })).toContainText("Operations");

  await page.goto(`/${owner.slug}/employees`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(en.employees.title);
  await expectNoAxeViolations(page);
  await page.getByRole("link", { name: en.employees.hireAction }).click();
  await expect(page).toHaveURL(new RegExp(`/${owner.slug}/employees/new$`));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(en.employees.hire.title);
  await expectNoAxeViolations(page);

  // The only company is chosen already; the hire date defaults to today.
  await choose(page, page, f.branch, "Riyadh branch (RUH)");
  await choose(page, page, f.department, "Operations (OPS)");
  const arabic = page.getByRole("group", { name: f.nameAr });
  await arabic.getByLabel(f.nameParts.first).fill("سارة");
  await arabic.getByLabel(f.nameParts.family).fill("القحطاني");
  const english = page.getByRole("group", { name: f.nameEn });
  await english.getByLabel(f.nameParts.first).fill("Sara");
  await english.getByLabel(f.nameParts.family).fill("Al-Qahtani");
  await choose(page, page, f.gender, en.employees.genders.female);
  await page.getByRole("button", { name: en.employees.hire.submit }).click();
  await expect(page).toHaveURL(new RegExp(`/${owner.slug}/employees/[0-9a-f-]{36}$`));
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Sara");
  await expectNoAxeViolations(page);

  const tabs = page.getByRole("navigation", { name: en.employees.tabsLabel });
  for (const tab of ["employment", "family", "documents"] as const) {
    await tabs.getByRole("link", { name: en.employees.tabs[tab] }).click();
    await expect(tabs.getByRole("link", { name: en.employees.tabs[tab] })).toHaveAttribute("aria-current", "page");
    await expectNoAxeViolations(page);
  }

  // A document, uploaded straight to storage and checked by its bytes (D47).
  await page.getByRole("button", { name: en.documents.upload.trigger }).click();
  const dialog = page.getByRole("dialog");
  await choose(dialog, page, en.documents.fields.category, "Certificates");
  await dialog.getByLabel(en.documents.fields.title).fill("Degree certificate");
  await dialog.getByLabel(en.documents.upload.file).setInputFiles({
    name: "degree.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4\n% e2e\n%%EOF\n"),
  });
  await expectNoAxeViolations(page);
  await dialog.getByRole("button", { name: en.documents.upload.submit }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(page.getByText("Degree certificate")).toBeVisible();
  await expectNoAxeViolations(page);

  await page.goto(`/${owner.slug}/documents`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(en.documents.title);
  await expectNoAxeViolations(page);
  await page.goto(`/${owner.slug}/employees/import`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(en.employees.import.title);
  await expectNoAxeViolations(page);
  await context.close();

  // The same pages, right to left.
  const arContext = await newContext(browser, baseURL!, "ar");
  const arPage = await arContext.newPage();
  await signIn(arPage, ar, `/${owner.slug}/employees`);
  await expect(arPage.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(arPage.getByRole("heading", { level: 1 })).toHaveText(ar.employees.title);
  await expectNoAxeViolations(arPage);
  await arPage.getByRole("link", { name: /سارة/ }).first().click();
  await expect(arPage.getByRole("heading", { level: 1 })).toContainText("سارة");
  await expectNoAxeViolations(arPage);
  const arTabs = arPage.getByRole("navigation", { name: ar.employees.tabsLabel });
  await arTabs.getByRole("link", { name: ar.employees.tabs.documents }).click();
  await expect(arPage.getByText("Degree certificate")).toBeVisible();
  await expectNoAxeViolations(arPage);
  await arPage.goto(`/${owner.slug}/documents`);
  await expect(arPage.getByRole("heading", { level: 1 })).toHaveText(ar.documents.title);
  await expectNoAxeViolations(arPage);
  await arContext.close();
});

/** Now on the company's clock (Asia/Riyadh, UTC+3, no daylight saving), less five minutes. */
function minutesAgoInRiyadh(): string {
  const now = new Date(Date.now() + 3 * 3_600_000);
  const minutes = Math.max(0, now.getUTCHours() * 60 + now.getUTCMinutes() - 5);
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

test("sets up a shift, schedules the employee and records their attendance, in English and Arabic", async ({
  browser,
  baseURL,
}) => {
  // Two languages and a dozen pages and dialogs, each checked with axe.
  test.setTimeout(420_000);
  const context = await newContext(browser, baseURL!, "en");
  const page = await context.newPage();
  const s = en.shifts;
  const o = en.organization;

  // A day shift: 08:00–17:00 with an hour's unpaid break, from today.
  await signIn(page, en, `/${owner.slug}/shifts/definitions`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(s.title);
  await expectNoAxeViolations(page);
  await page.getByRole("button", { name: s.form.create }).first().click();
  const create = page.getByRole("dialog");
  await create.getByRole("textbox", { name: o.fields.code, exact: true }).fill("DAY");
  await create.getByLabel(o.fields.nameAr).fill("الوردية الصباحية");
  await create.getByLabel(o.fields.nameEn).fill("Day shift");
  await create.getByLabel(s.form.start.replace("{n}", "1")).fill("08:00");
  await create.getByLabel(s.form.end.replace("{n}", "1")).fill("17:00");
  await create.getByLabel(s.form.breakMinutes.replace("{n}", "1")).fill("60");
  await expectNoAxeViolations(page);
  await create.getByRole("button", { name: s.form.createSubmit }).click();
  await expect(page).toHaveURL(new RegExp(`/${owner.slug}/shifts/definitions/[0-9a-f-]{36}$`));
  await expect(page.getByRole("heading", { level: 2, name: s.detail.versions })).toBeVisible();
  await expectNoAxeViolations(page);

  // The schedule from the employee's record.
  await page.goto(`/${owner.slug}/employees`);
  await page.getByRole("link", { name: /Sara/ }).first().click();
  const tabs = page.getByRole("navigation", { name: en.employees.tabsLabel });
  await tabs.getByRole("link", { name: en.employees.tabs.schedule }).click();
  await expect(tabs.getByRole("link", { name: en.employees.tabs.schedule })).toHaveAttribute("aria-current", "page");
  await expectNoAxeViolations(page);
  await page.getByRole("button", { name: s.employee.assign }).click();
  const assign = page.getByRole("dialog");
  await choose(assign, page, s.assign.shift, "DAY · Day shift");
  await expectNoAxeViolations(page);
  await assign.getByRole("button", { name: s.assign.submit }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(page.getByRole("cell", { name: "DAY", exact: true }).first()).toBeVisible();

  // A missed check-in added by hand, with its reason.
  await tabs.getByRole("link", { name: en.employees.tabs.attendance }).click();
  await expect(tabs.getByRole("link", { name: en.employees.tabs.attendance })).toHaveAttribute("aria-current", "page");
  await expectNoAxeViolations(page);
  await page.getByRole("button", { name: en.attendance.manual.add }).click();
  const manual = page.getByRole("dialog");
  await manual.getByRole("textbox", { name: en.attendance.manual.time, exact: true }).fill(minutesAgoInRiyadh());
  await manual.getByLabel(en.attendance.manual.note).fill("The kiosk was offline");
  await expectNoAxeViolations(page);
  await manual.getByRole("button", { name: en.attendance.manual.submit }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(page.getByText("The kiosk was offline")).toBeVisible();

  // The board, the review queue and overtime.
  await page.goto(`/${owner.slug}/attendance`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(en.attendance.title);
  await expect(page.getByRole("row", { name: /Sara/ })).toBeVisible();
  await expectNoAxeViolations(page);
  const attTabs = page.getByRole("navigation", { name: en.attendance.tabsLabel });
  for (const tab of ["reviews", "overtime"] as const) {
    await attTabs.getByRole("link", { name: en.attendance.tabs[tab] }).click();
    await expect(attTabs.getByRole("link", { name: en.attendance.tabs[tab] })).toHaveAttribute("aria-current", "page");
    await expectNoAxeViolations(page);
  }

  // The schedule grid shows the shift. Next week, so that the test doesn't depend on today
  // being a working day: the employee was hired today, and Friday and Saturday are rest days.
  await page.goto(`/${owner.slug}/shifts?from=${nextMondayInRiyadh()}`);
  await expect(page.getByRole("table", { name: s.grid.caption })).toContainText("DAY");
  await expectNoAxeViolations(page);
  await page.goto(`/${owner.slug}/shifts/rotations`);
  await expectNoAxeViolations(page);

  // The same pages, right to left, in the same session (the owner's sign-ins are rate limited).
  await setLocaleCookie(context, baseURL!, "ar");
  const arPage = page;
  await arPage.goto(`/${owner.slug}/shifts?from=${nextMondayInRiyadh()}`);
  await expect(arPage.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(arPage.getByRole("heading", { level: 1 })).toHaveText(ar.shifts.title);
  await expect(arPage.getByRole("table", { name: ar.shifts.grid.caption })).toContainText("DAY");
  await expectNoAxeViolations(arPage);
  await arPage.goto(`/${owner.slug}/attendance`);
  await expect(arPage.getByRole("heading", { level: 1 })).toHaveText(ar.attendance.title);
  await expect(arPage.getByRole("row", { name: /سارة/ })).toBeVisible();
  await expectNoAxeViolations(arPage);
  await arPage.getByRole("row", { name: /سارة/ }).getByRole("link").first().click();
  await expect(arPage.getByText("The kiosk was offline")).toBeVisible();
  await expectNoAxeViolations(arPage);
  await context.close();
});

/** The next Monday on the company's calendar (a working day in a Sunday–Thursday week), as YYYY-MM-DD. */
function nextMondayInRiyadh(): string {
  const d = new Date(Date.now() + 3 * 3_600_000);
  d.setUTCDate(d.getUTCDate() + ((8 - d.getUTCDay()) % 7 || 7));
  return d.toISOString().slice(0, 10);
}

test("adjusts a balance; the employee asks for leave, the owner approves it, in English and Arabic", async ({
  browser,
  baseURL,
}) => {
  // Two languages, two people, an emailed invitation and a dozen pages, each checked with axe;
  // then a payroll run the worker calculates (Phase 11).
  test.setTimeout(720_000);
  const context = await newContext(browser, baseURL!, "en");
  const page = await context.newPage();
  const l = en.leave;
  const monday = nextMondayInRiyadh();

  // Two days added by hand to Sara's annual leave.
  await signIn(page, en, `/${owner.slug}/employees`);
  await page.getByRole("link", { name: /Sara/ }).first().click();
  await page.waitForURL(/\/employees\/[0-9a-f-]{36}$/);
  const sara = page.url();
  const tabs = page.getByRole("navigation", { name: en.employees.tabsLabel });
  await tabs.getByRole("link", { name: en.employees.tabs.leave }).click();
  await expect(tabs.getByRole("link", { name: en.employees.tabs.leave })).toHaveAttribute("aria-current", "page");
  await expectNoAxeViolations(page);
  await page.getByRole("button", { name: l.adjust.trigger }).click();
  const adjust = page.getByRole("dialog");
  await choose(adjust, page, l.adjust.type, "Annual leave");
  await adjust.getByLabel(l.adjust.amount).fill("2");
  await adjust.getByLabel(l.adjust.note).fill("Brought over from the old system");
  await expectNoAxeViolations(page);
  await adjust.getByRole("button", { name: l.adjust.submit }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await page.getByRole("link", { name: `${l.balances.history} Annual leave` }).click();
  await expect(page.getByText("Brought over from the old system")).toBeVisible();
  await expectNoAxeViolations(page);

  // The owner is the only one who could approve, and nobody approves their own request.
  await page.getByRole("button", { name: l.request.trigger }).click();
  const onBehalf = page.getByRole("dialog");
  await choose(onBehalf, page, l.request.type, "Annual leave");
  await onBehalf.getByRole("textbox", { name: l.request.startDate, exact: true }).fill(monday);
  await onBehalf.getByRole("textbox", { name: l.request.endDate, exact: true }).fill(monday);
  await expect(onBehalf.getByText(/Available on the first day/)).toBeVisible();
  await expectNoAxeViolations(page);
  await onBehalf.getByRole("button", { name: l.request.send }).click();
  await expect(onBehalf.getByRole("alert")).toHaveText(en.errors.workflow.noApprover);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();

  // Sara gets self-service access instead and asks for the day herself.
  const saraEmail = uniqueEmail("sara");
  await page.goto(sara);
  const sentAt = new Date();
  await page.getByRole("button", { name: en.employees.invite.trigger, exact: true }).click();
  const invite = page.getByRole("dialog");
  await invite.getByLabel(en.employees.invite.email).fill(saraEmail);
  await invite.getByRole("button", { name: en.employees.invite.send }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  const [link] = await waitForMail(saraEmail, /https?:\/\/\S+\/invite\/[A-Za-z0-9_-]+/, sentAt);
  const invitePath = new URL(link).pathname;

  const saraContext = await newContext(browser, baseURL!, "en");
  const saraPage = await saraContext.newPage();
  await saraPage.goto(invitePath);
  await saraPage.getByRole("link", { name: en.invite.createAccount }).click();
  const signupAt = new Date();
  await saraPage.getByLabel(en.auth.signup.name).fill("Sara Al-Qahtani");
  await saraPage.getByLabel(en.auth.signup.email).fill(saraEmail);
  await saraPage.getByLabel(en.auth.signup.password).fill(PASSWORD);
  await saraPage.getByRole("button", { name: en.auth.signup.submitInvited }).click();
  await expect(saraPage).toHaveURL(/\/verify-email$/);
  const [, code] = await waitForMail(saraEmail, CODE, signupAt);
  await saraPage.getByLabel(en.auth.verify.code).fill(code!);
  await saraPage.getByRole("button", { name: en.auth.verify.submit }).click();
  await expect(saraPage).toHaveURL(new RegExp(`${invitePath}$`));
  await saraPage.getByRole("button", { name: en.invite.accept }).click();
  await expect(saraPage).toHaveURL(new RegExp(`/${owner.slug}$`));

  await saraPage.goto(`/${owner.slug}/me/leave`);
  await expect(saraPage.getByRole("heading", { level: 2, name: l.balances.title })).toBeVisible();
  await expectNoAxeViolations(saraPage);
  await saraPage.getByRole("button", { name: l.request.trigger }).click();
  const ask = saraPage.getByRole("dialog");
  await choose(ask, saraPage, l.request.type, "Annual leave");
  await ask.getByRole("textbox", { name: l.request.startDate, exact: true }).fill(monday);
  await ask.getByRole("textbox", { name: l.request.endDate, exact: true }).fill(monday);
  await expect(ask.getByText(/Available on the first day/)).toBeVisible();
  await ask.getByLabel(l.request.reason).fill("Family visit");
  await ask.getByRole("button", { name: l.request.send }).click();
  await expect(saraPage.getByRole("dialog")).toBeHidden();
  const myRequests = saraPage.getByRole("region", { name: l.requests.title });
  await expect(myRequests.getByRole("row", { name: /Annual leave/ })).toContainText(l.statuses.pending);
  await expectNoAxeViolations(saraPage);

  // The request reaches the owner (the fallback approver), who approves it.
  await page.goto(`/${owner.slug}/approvals`);
  await page
    .getByRole("main")
    .getByRole("link", { name: en.workflow.subjects.leave_request, exact: true })
    .first()
    .click();
  await expect(page.getByText("Family visit")).toBeVisible();
  await expectNoAxeViolations(page);
  await page.getByRole("button", { name: en.approvals.decide.approve }).click();
  // One day: the HR step is skipped, so the manager's approval completes the request.
  await expect(page.getByRole("button", { name: en.approvals.decide.approve })).toBeHidden();
  await expect(page.getByRole("main").getByText(en.workflow.statuses.approved, { exact: true })).toBeVisible();

  // The leave section: the request, the calendar and the setup pages.
  await page.goto(`/${owner.slug}/leave`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(l.title);
  await expect(page.getByRole("row", { name: /Sara/ })).toContainText(l.statuses.approved);
  await expectNoAxeViolations(page);
  await page.getByRole("row", { name: /Sara/ }).getByRole("link", { name: /View/ }).click();
  await expect(page.getByRole("heading", { level: 2, name: l.detail.title })).toBeVisible();
  await expectNoAxeViolations(page);
  await page.goto(`/${owner.slug}/leave/calendar?month=${monday.slice(0, 7)}`);
  await expect(page.getByRole("table")).toContainText("Sara");
  await expectNoAxeViolations(page);
  const leaveTabs = page.getByRole("navigation", { name: l.tabsLabel });
  for (const tab of ["types", "policies", "opening"] as const) {
    await leaveTabs.getByRole("link", { name: l.tabs[tab] }).click();
    await expect(leaveTabs.getByRole("link", { name: l.tabs[tab] })).toHaveAttribute("aria-current", "page");
    await expectNoAxeViolations(page);
  }
  await leaveTabs.getByRole("link", { name: l.tabs.policies }).click();
  await page.getByRole("link", { name: `${l.policies.open} Standard annual leave` }).click();
  await expect(page.getByRole("heading", { level: 3, name: l.policies.versions })).toBeVisible();
  await expectNoAxeViolations(page);

  // Approved leave that hasn't started: Sara asks to cancel it (D53).
  await saraPage.reload();
  await myRequests
    .getByRole("row", { name: /Annual leave/ })
    .getByRole("link", { name: /View/ })
    .click();
  await expect(saraPage.getByRole("heading", { level: 2, name: l.detail.title })).toBeVisible();
  await saraPage.getByRole("button", { name: l.cancel.trigger }).click();
  const cancel = saraPage.getByRole("dialog");
  await cancel.getByLabel(l.cancel.reason).fill("Plans changed");
  await expectNoAxeViolations(saraPage);
  await cancel.getByRole("button", { name: l.cancel.submit }).click();
  await expect(saraPage.getByRole("dialog")).toBeHidden();
  await expect(saraPage.getByRole("heading", { level: 2, name: l.detail.cancellations })).toBeVisible();
  await expect(saraPage.getByText("Plans changed")).toBeVisible();
  await expectNoAxeViolations(saraPage);

  // Portals (Phase 13): Sara's home, a request to HR (D66) and the announcements.
  const hr = en.hrRequests;
  await saraPage.goto(`/${owner.slug}`);
  await expect(saraPage.getByRole("heading", { level: 2, name: en.home.my.requestsTitle })).toBeVisible();
  await expectNoAxeViolations(saraPage);
  await saraPage.goto(`/${owner.slug}/me/requests`);
  await saraPage.getByRole("button", { name: hr.submit.button }).click();
  const hrAsk = saraPage.getByRole("dialog");
  await choose(hrAsk, saraPage, hr.submit.type, "General request");
  await hrAsk.getByLabel("Details").fill("Parking permit");
  await expectNoAxeViolations(saraPage);
  await hrAsk.getByRole("button", { name: hr.submit.send }).click();
  await expect(saraPage.getByRole("dialog")).toBeHidden();
  await expect(saraPage.getByRole("row", { name: /General request/ })).toContainText(hr.statuses.pending);
  await expectNoAxeViolations(saraPage);
  await saraPage.goto(`/${owner.slug}/announcements`);
  await expect(saraPage.getByRole("heading", { level: 1 })).toHaveText(en.announcements.title);
  await expectNoAxeViolations(saraPage);
  await saraContext.close();

  // HR's side: the request in the queue, the preset types, announcements and the team view.
  await page.goto(`/${owner.slug}/requests`);
  await expect(page.getByRole("row", { name: /Sara/ })).toContainText(hr.statuses.pending);
  await expectNoAxeViolations(page);
  await page.goto(`/${owner.slug}/requests/types`);
  await expect(page.getByRole("table")).toContainText("Salary certificate");
  await expectNoAxeViolations(page);
  await page.goto(`/${owner.slug}/announcements/manage`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(en.announcements.manage);
  await expectNoAxeViolations(page);
  await page.goto(`/${owner.slug}/team`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(en.team.title);
  await expectNoAxeViolations(page);

  // Advanced approvals and notifications (Phase 14): the flows with their presets, delegations
  // and the notification preferences.
  await page.goto(`/${owner.slug}/workflows`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(en.workflows.title);
  await expectNoAxeViolations(page);
  await page.goto(`/${owner.slug}/approvals/delegations`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(en.approvals.title);
  await expectNoAxeViolations(page);
  await page.goto(`/${owner.slug}/notifications/preferences`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(en.notifications.preferences.title);
  await expectNoAxeViolations(page);

  // Payroll (Phase 11): Sara's salary on the standard structure, then this month's run, which the
  // worker calculates. Submitting needs an approver other than the owner, who is alone here.
  const pr = en.payroll;
  await page.goto(`${sara}/pay`);
  await expect(page.getByRole("heading", { level: 2, name: pr.salary.title })).toBeVisible();
  await expectNoAxeViolations(page);
  await page.getByRole("button", { name: pr.salary.set }).click();
  const salary = page.getByRole("dialog", { name: pr.salary.setTitle });
  await choose(salary, page, pr.salary.structure, "Standard structure");
  await salary.getByRole("textbox", { name: pr.salary.amount, exact: true }).fill("10000");
  await salary.getByLabel(pr.salary.reason).fill("Contract");
  await salary.getByRole("button", { name: pr.salary.save }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(page.getByRole("cell", { name: "Housing allowance" })).toBeVisible();

  await page.goto(`/${owner.slug}/payroll`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(pr.title);
  await expectNoAxeViolations(page);
  await page.getByRole("button", { name: pr.runs.create }).click();
  await page.getByRole("dialog", { name: pr.runs.createTitle }).getByRole("button", { name: pr.runs.create }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await page
    .getByRole("row", { name: new RegExp(pr.runs.types.regular) })
    .getByRole("link")
    .click();
  await page.waitForURL(/\/payroll\/runs\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { level: 3, name: pr.run.checklist.title })).toBeVisible();
  await expectNoAxeViolations(page);
  await page.getByRole("button", { name: pr.runActions.calculate.button }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: pr.runActions.calculate.button }).click();
  // The worker calculates; the page refreshes itself until the register shows up.
  await expect(page.getByRole("button", { name: pr.runActions.submit.button })).toBeVisible({ timeout: 90_000 });
  await expect(page.getByRole("row", { name: /Sara/ })).toBeVisible();
  await expectNoAxeViolations(page);
  await page.getByRole("button", { name: pr.runActions.submit.button }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: pr.runActions.submit.button }).click();
  await expect(page.getByText(en.errors.workflow.noApprover).first()).toBeVisible();
  await page.keyboard.press("Escape");

  // End of service (Phase 12): the settlement pages, the company's preset rules and the liability,
  // which includes Sara, who is still employed.
  await page.goto(`/${owner.slug}/settlements`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(en.settlements.title);
  await expectNoAxeViolations(page);
  await page.goto(`/${owner.slug}/settlements/rules`);
  await expect(page.getByText("Saudi Labor Law").first()).toBeVisible();
  await expectNoAxeViolations(page);
  await page.goto(`/${owner.slug}/settlements/liability`);
  await expect(page.getByRole("table")).toContainText("E2E Trading Co");
  await expectNoAxeViolations(page);

  // The same pages, right to left, in the owner's session: signing in again would push the owner's
  // address past the sign-in limit (10 in 15 minutes) for the later tests.
  await setLocaleCookie(context, baseURL!, "ar");
  const arPage = page;
  await arPage.goto(`/${owner.slug}/leave`);
  await expect(arPage.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(arPage.getByRole("heading", { level: 1 })).toHaveText(ar.leave.title);
  await expect(arPage.getByRole("row", { name: /سارة/ })).toContainText(ar.leave.statuses.approved);
  await expectNoAxeViolations(arPage);
  await arPage.goto(`/${owner.slug}/leave/calendar?month=${monday.slice(0, 7)}`);
  await expect(arPage.getByRole("table")).toContainText("سارة");
  await expectNoAxeViolations(arPage);
  await arPage.goto(`/${owner.slug}/leave/types`);
  await expect(arPage.getByRole("table")).toContainText("إجازة سنوية");
  await expectNoAxeViolations(arPage);
  await arPage.goto(`/${owner.slug}/payroll`);
  await expect(arPage.getByRole("heading", { level: 1 })).toHaveText(ar.payroll.title);
  await expect(arPage.getByRole("table")).toContainText(ar.payroll.statuses.calculated);
  await expectNoAxeViolations(arPage);
  await arPage.goto(`/${owner.slug}/payroll/components`);
  await expect(arPage.getByRole("table")).toContainText("الراتب الأساسي");
  await expectNoAxeViolations(arPage);
  await arPage.goto(`/${owner.slug}/settlements/rules`);
  await expect(arPage.getByRole("heading", { level: 1 })).toHaveText(ar.settlements.title);
  await expect(arPage.getByText("نظام العمل السعودي").first()).toBeVisible();
  await expectNoAxeViolations(arPage);
  await arPage.goto(`/${owner.slug}/requests`);
  await expect(arPage.getByRole("heading", { level: 1 })).toHaveText(ar.hrRequests.title);
  await expect(arPage.getByRole("row", { name: /سارة/ })).toContainText(ar.hrRequests.statuses.pending);
  await expectNoAxeViolations(arPage);
  await arPage.goto(`/${owner.slug}/requests/types`);
  await expect(arPage.getByRole("table")).toContainText("شهادة راتب");
  await expectNoAxeViolations(arPage);
  await arPage.goto(`/${owner.slug}/workflows`);
  await expect(arPage.getByRole("heading", { level: 1 })).toHaveText(ar.workflows.title);
  await expectNoAxeViolations(arPage);
  await arPage.goto(`/${owner.slug}/notifications/preferences`);
  await expect(arPage.getByRole("heading", { level: 1 })).toHaveText(ar.notifications.preferences.title);
  await expectNoAxeViolations(arPage);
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
  // Wait for the refusal itself: Next's route announcer is an alert too, and typing the next
  // code before this answer arrives loses it when the form resets.
  await expect(p.getByText(en.errors.auth.invalidCode).first()).toBeVisible();

  // Use a fresh time step, so the code that turned 2FA on isn't reused.
  const step = (t: number) => Math.floor(t / 30_000);
  while (step(Date.now()) === step(enabledAt)) await p.waitForTimeout(1_000);
  await p.getByLabel(en.auth.twoFactor.totp.label).fill(totp(secret));
  await p.getByRole("button", { name: en.auth.twoFactor.submit }).click();
  await expect(p).toHaveURL(new RegExp(`/${owner.slug}$`));
  await device.close();
});
