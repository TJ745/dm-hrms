// Billing lifecycle with a fake clock (TESTING.md §11): trial → reminders → expiry → subscribe
// → renewals → dunning → suspension → recovery, plan changes with proration, the downgrade
// block, cancellation, platform actions and ZATCA clearance with a fake ZATCA API.
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { createClient, type DbClient, uuidv7, withTenant } from "@dmhr/database";
import type { Csid, SubmissionResult } from "@dmhr/zatca";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  BillingError,
  BillingService,
  encryptSecret,
  loadEntitlements,
  putSetting,
  TestPaymentProvider,
  trialPlanVersionId,
  type TestCard,
  ZatcaService,
} from "../src";

const need = (name: string) => {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set: run through \`pnpm test:integration\`.`);
  return v;
};

const DAY = 86_400_000;
const START = new Date("2027-03-01T06:00:00Z");
let now = START;
let employees = 12;

let app: DbClient;
let platform: DbClient;
let provider: TestPaymentProvider;
let billing: BillingService;
const key = randomBytes(32);
const actor = { userId: "" };

const plans: Record<string, string> = {};

async function makeTenant(opts: { admins?: number; profile?: boolean } = {}) {
  const tenantId = uuidv7();
  const userId = uuidv7();
  const tag = tenantId.slice(-12);
  await app.user.create({
    data: { id: userId, email: `owner-${tag}@example.com`, name: "Owner", emailVerified: true },
  });
  await withTenant(app, { tenantId, userId }, async (tx) => {
    await tx.tenant.create({
      data: {
        id: tenantId,
        slug: `bill-${tag}`,
        name: `Billing ${tag}`,
        status: "trialing",
        trialEndsAt: new Date(now.getTime() + 14 * DAY),
      },
    });
    await tx.subscription.create({ data: { tenantId, planVersionId: await trialPlanVersionId(tx) } });
    const owner = await tx.role.create({
      data: { tenantId, nameAr: "مالك", nameEn: "Owner", isOwnerRole: true },
      select: { id: true },
    });
    const admin = await tx.role.create({ data: { tenantId, nameAr: "مدير", nameEn: "Admin" }, select: { id: true } });
    await tx.rolePermission.create({ data: { tenantId, roleId: admin.id, permissionCode: "user.view" } });
    const m = await tx.tenantMembership.create({ data: { tenantId, userId }, select: { id: true } });
    await tx.membershipRole.create({ data: { tenantId, membershipId: m.id, roleId: owner.id, scopeType: "tenant" } });
    if (opts.profile !== false) {
      await tx.tenantBillingProfile.create({
        data: {
          tenantId,
          legalName: "Sahm Trading Co",
          vatNumber: "300000000000003",
          crNumber: "1010020000",
          street: "Prince Sultan Road",
          building: "5678",
          district: "Al Rawdah",
          city: "Jeddah",
          postalCode: "23431",
          billingEmail: `billing-${tag}@example.com`,
        },
      });
    }
    return m.id;
  });
  for (let i = 0; i < (opts.admins ?? 0); i++) {
    const uid = uuidv7();
    await app.user.create({
      data: { id: uid, email: `admin-${i}-${tag}@example.com`, name: "Admin", emailVerified: true },
    });
    await withTenant(app, { tenantId, userId }, async (tx) => {
      const role = await tx.role.findFirstOrThrow({ where: { nameEn: "Admin" }, select: { id: true } });
      const m = await tx.tenantMembership.create({ data: { tenantId, userId: uid }, select: { id: true } });
      await tx.membershipRole.create({ data: { tenantId, membershipId: m.id, roleId: role.id, scopeType: "tenant" } });
    });
  }
  const membership = await platform.tenantMembership.findFirstOrThrow({
    where: { tenantId, userId },
    select: { id: true },
  });
  return { tenantId, userId, membershipId: membership.id };
}

async function checkout(
  t: { tenantId: string; membershipId: string },
  card: TestCard,
  purpose:
    { purpose: "subscribe"; planVersionId: string; interval: "monthly" | "annual" } | { purpose: "update_method" },
) {
  const { redirectUrl } = await billing.startCheckout({
    tenantId: t.tenantId,
    membershipId: t.membershipId,
    customerEmail: "owner@example.com",
    locale: "en",
    returnUrl: "http://localhost:3000/x/billing",
    ...purpose,
  });
  const ref = new URL(redirectUrl).pathname.split("/").pop()!;
  const { body, headers } = provider.signedEvent(ref, card);
  return billing.handleWebhook(body, new Headers(headers));
}

const sub = (tenantId: string) => platform.subscription.findUniqueOrThrow({ where: { tenantId } });
const tenant = (tenantId: string) => platform.tenant.findUniqueOrThrow({ where: { id: tenantId } });
const docs = (tenantId: string) =>
  platform.invoice.findMany({
    where: { tenantId },
    orderBy: { number: "asc" },
    include: { lines: true, payments: true },
  });
const emails = async (tenantId: string, template: string) =>
  (await platform.outboxEvent.findMany({ where: { tenantId, type: "email.send" } })).filter(
    (e) => (e.payload as { template: string }).template === template,
  ).length;

beforeAll(async () => {
  app = createClient({ connectionString: need("DATABASE_URL_APP"), max: 3 });
  platform = createClient({ connectionString: need("DATABASE_URL_PLATFORM"), max: 3 });
  provider = new TestPaymentProvider({ secret: "w".repeat(40), appUrl: "http://localhost:3000", now: () => now });
  billing = new BillingService({
    db: platform,
    provider,
    appUrl: "http://localhost:3000",
    now: () => now,
    quantity: async () => employees,
  });
  await putSetting(
    platform,
    "seller",
    {
      nameAr: "شركة دي إم للبرمجيات",
      nameEn: "Dm Software Co",
      vatNumber: "399999999900003",
      crNumber: "1010010000",
      address: {
        street: "King Fahd Road",
        buildingNumber: "1234",
        district: "Al Olaya",
        city: "Riyadh",
        postalCode: "12211",
        country: "SA",
      },
    },
    null,
  );
  for (const v of await platform.planVersion.findMany({ include: { plan: true } })) plans[v.plan.code] = v.id;
  const u = uuidv7();
  await app.user.create({ data: { id: u, email: `staff-${u.slice(-8)}@example.com`, name: "Staff" } });
  actor.userId = u;
});

afterAll(async () => {
  await Promise.all([app?.$disconnect(), platform?.$disconnect()]);
});

describe("trial (D37)", () => {
  it("reminds 3 days and 1 day before the end, then suspends; the owner can still subscribe", async () => {
    now = START;
    employees = 12;
    const t = await makeTenant();
    now = new Date(START.getTime() + 11 * DAY);
    expect(await billing.tickTenant(t.tenantId)).toBe("trial_reminder");
    expect(await billing.tickTenant(t.tenantId)).toBeNull();
    now = new Date(START.getTime() + 13 * DAY + 3_600_000);
    expect(await billing.tickTenant(t.tenantId)).toBe("trial_reminder");
    expect(await emails(t.tenantId, "trial_ending")).toBe(4); // owner + billing contact, twice
    now = new Date(START.getTime() + 14 * DAY);
    expect(await billing.tickTenant(t.tenantId)).toBe("trial_expired");
    expect(await sub(t.tenantId)).toMatchObject({ status: "suspended", suspensionCause: "trial_expired" });
    expect(await tenant(t.tenantId)).toMatchObject({ status: "suspended" });
    expect(await emails(t.tenantId, "trial_ended")).toBe(2);

    // Subscribing ends the suspension and bills the first period.
    const result = await checkout(t, "success", {
      purpose: "subscribe",
      planVersionId: plans.professional!,
      interval: "monthly",
    });
    expect(result.duplicate).toBe(false);
    const s = await sub(t.tenantId);
    expect(s).toMatchObject({ status: "active", interval: "monthly", suspensionCause: null });
    expect(s.currentPeriodEnd?.toISOString()).toBe(new Date(now.getTime() + 31 * DAY).toISOString());
    const [first] = await docs(t.tenantId);
    expect(first).toMatchObject({
      kind: "invoice",
      status: "paid",
      reason: "subscription_start",
      zatcaStatus: "pending",
    });
    expect(first!.subtotal.toString()).toBe("300");
    expect(first!.vatAmount.toString()).toBe("45");
    expect(first!.total.toString()).toBe("345");
    expect(first!.lines[0]!.quantity.toString()).toBe("12");
    expect(first!.payments).toHaveLength(1);
    expect(first!.payments[0]).toMatchObject({ status: "succeeded", kind: "charge" });
    expect((first!.buyer as { vatNumber: string }).vatNumber).toBe("300000000000003");
    expect(await tenant(t.tenantId)).toMatchObject({ status: "active" });
  });

  it("handles a webhook delivered twice only once", async () => {
    now = START;
    const t = await makeTenant();
    const { redirectUrl } = await billing.startCheckout({
      tenantId: t.tenantId,
      membershipId: t.membershipId,
      customerEmail: "o@example.com",
      locale: "ar",
      returnUrl: "http://localhost:3000/x/billing",
      purpose: "subscribe",
      planVersionId: plans.essentials!,
      interval: "monthly",
    });
    const { body, headers } = provider.signedEvent(new URL(redirectUrl).pathname.split("/").pop()!, "success");
    expect((await billing.handleWebhook(body, new Headers(headers))).duplicate).toBe(false);
    expect((await billing.handleWebhook(body, new Headers(headers))).duplicate).toBe(true);
    expect(await docs(t.tenantId)).toHaveLength(1);
  });

  it("needs a billing profile, and a published plan", async () => {
    now = START;
    const t = await makeTenant({ profile: false });
    await expect(
      checkout(t, "success", { purpose: "subscribe", planVersionId: plans.professional!, interval: "monthly" }),
    ).rejects.toMatchObject({ code: "BILLING_PROFILE_REQUIRED" });
    await expect(
      checkout(t, "success", { purpose: "subscribe", planVersionId: uuidv7(), interval: "monthly" }),
    ).rejects.toMatchObject({ code: "PLAN_NOT_AVAILABLE" });
  });

  it("issues nothing while there are no employees (D38)", async () => {
    now = START;
    employees = 0;
    const t = await makeTenant();
    await checkout(t, "success", { purpose: "subscribe", planVersionId: plans.professional!, interval: "monthly" });
    expect(await sub(t.tenantId)).toMatchObject({ status: "active" });
    expect(await docs(t.tenantId)).toHaveLength(0);
    now = new Date(START.getTime() + 32 * DAY);
    expect(await billing.tickTenant(t.tenantId)).toBe("renewed_zero");
    expect(await docs(t.tenantId)).toHaveLength(0);
    employees = 12;
  });
});

describe("renewal and dunning (Q12)", () => {
  it("renews, then on a declined card retries on days 1, 3 and 5, suspends on day 7, and recovers", async () => {
    now = START;
    employees = 10;
    const t = await makeTenant();
    await checkout(t, "declineLater", { purpose: "subscribe", planVersionId: plans.essentials!, interval: "monthly" });
    // The first charge already fails: past due straight away.
    expect(await sub(t.tenantId)).toMatchObject({ status: "past_due" });
    expect(await emails(t.tenantId, "payment_failed")).toBe(2);
    await checkout(t, "success", { purpose: "update_method" });
    expect(await sub(t.tenantId)).toMatchObject({ status: "active", pastDueSince: null });

    // Renewal at the period end with a card that now declines.
    await checkout(t, "declineLater", { purpose: "update_method" });
    const periodEnd = (await sub(t.tenantId)).currentPeriodEnd!;
    now = periodEnd;
    expect(await billing.tickTenant(t.tenantId)).toBe("renewed");
    const failedAt = now;
    expect(await sub(t.tenantId)).toMatchObject({ status: "past_due" });
    expect(await tenant(t.tenantId)).toMatchObject({ status: "past_due" });

    now = new Date(failedAt.getTime() + 0.5 * DAY);
    expect(await billing.tickTenant(t.tenantId)).toBeNull();
    for (const day of [1, 3, 5]) {
      now = new Date(failedAt.getTime() + day * DAY);
      expect(await billing.tickTenant(t.tenantId)).toBe("dunning_retry");
    }
    expect((await sub(t.tenantId)).dunningRetries).toBe(3);
    now = new Date(failedAt.getTime() + 6 * DAY);
    expect(await billing.tickTenant(t.tenantId)).toBeNull();
    now = new Date(failedAt.getTime() + 7 * DAY);
    expect(await billing.tickTenant(t.tenantId)).toBe("suspended");
    expect(await sub(t.tenantId)).toMatchObject({ status: "suspended", suspensionCause: "payment_failed" });
    expect(await emails(t.tenantId, "subscription_suspended")).toBe(2);

    // The owner adds a working card: the open invoice is paid and access returns.
    await checkout(t, "success", { purpose: "update_method" });
    expect(await sub(t.tenantId)).toMatchObject({ status: "active", suspensionCause: null, dunningRetries: 0 });
    const all = await docs(t.tenantId);
    expect(all.every((d) => d.status === "paid")).toBe(true);
    const renewal = all.find((d) => d.reason === "renewal")!;
    expect(renewal.payments.filter((p) => p.status === "failed")).toHaveLength(4);
    expect(renewal.payments.filter((p) => p.status === "succeeded")).toHaveLength(1);
  });

  it("numbers documents without gaps", async () => {
    // Only documents numbered by @dmhr/billing: other suites sharing the database insert fixtures directly.
    const numbers = (
      await platform.invoice.findMany({
        where: { kind: "invoice", number: { startsWith: "INV-" } },
        select: { number: true },
      })
    )
      .map((d) => Number(d.number.slice(4)))
      .sort((a, b) => a - b);
    expect(numbers).toEqual(numbers.map((_, i) => i + 1));
  });
});

describe("plan changes (PRD §4)", () => {
  it("credits the unused part, refunds it, and charges the new plan for the rest of the period", async () => {
    now = START;
    employees = 12;
    const t = await makeTenant();
    await checkout(t, "success", { purpose: "subscribe", planVersionId: plans.essentials!, interval: "monthly" });
    const period = await sub(t.tenantId);
    // Exactly half-way through the 31-day period.
    now = new Date(period.currentPeriodStart!.getTime() + 15.5 * DAY);
    await billing.changePlan(t.tenantId, plans.professional!, "monthly", actor);
    const all = await docs(t.tenantId);
    const credit = all.find((d) => d.kind === "credit_note")!;
    const upgrade = all.find((d) => d.reason === "plan_change" && d.kind === "invoice")!;
    expect(credit.lines[0]!.unitPrice.toString()).toBe("7.5"); // 15.00 × 0.5
    expect(credit.subtotal.toString()).toBe("90");
    expect(credit).toMatchObject({ status: "paid", noteReason: expect.any(String) });
    expect(credit.originalInvoiceId).toBe(all.find((d) => d.reason === "subscription_start")!.id);
    expect(credit.payments[0]).toMatchObject({ kind: "refund", status: "succeeded" });
    expect(upgrade.lines[0]!.unitPrice.toString()).toBe("12.5"); // 25.00 × 0.5
    expect(upgrade.total.toString()).toBe("172.5");
    expect(upgrade.status).toBe("paid");
    expect(await sub(t.tenantId)).toMatchObject({ planVersionId: plans.professional, status: "active" });
    expect((await sub(t.tenantId)).currentPeriodEnd).toEqual(period.currentPeriodEnd);
  });

  it("blocks a downgrade the new plan's limits can't hold, listing what to reduce", async () => {
    now = START;
    const t = await makeTenant({ admins: 3 });
    await checkout(t, "success", { purpose: "subscribe", planVersionId: plans.professional!, interval: "monthly" });
    const error = await billing.changePlan(t.tenantId, plans.essentials!, "monthly", actor).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BillingError);
    expect(error).toMatchObject({
      code: "DOWNGRADE_BLOCKED",
      details: { blockers: [{ code: "admin_users", used: 4, limit: 3 }] },
    });
    // A super admin's limit override makes it fit.
    await billing.setLimitOverride(t.tenantId, "admin_users", 5, "Agreed with sales", actor);
    await billing.changePlan(t.tenantId, plans.essentials!, "monthly", actor);
    expect(await sub(t.tenantId)).toMatchObject({ planVersionId: plans.essentials });
  });

  it("starts a fresh annual period when switching from monthly", async () => {
    now = START;
    const t = await makeTenant();
    await checkout(t, "success", { purpose: "subscribe", planVersionId: plans.professional!, interval: "monthly" });
    now = new Date(START.getTime() + 10 * DAY);
    await billing.changePlan(t.tenantId, plans.professional!, "annual", actor);
    const s = await sub(t.tenantId);
    expect(s).toMatchObject({ interval: "annual" });
    expect(s.currentPeriodStart).toEqual(now);
    expect(s.currentPeriodEnd?.toISOString()).toBe("2028-03-11T06:00:00.000Z");
    const annual = (await docs(t.tenantId)).find((d) => d.interval === "annual")!;
    expect(annual.subtotal.toString()).toBe("3000"); // 12 × 250.00
  });
});

describe("cancellation and platform actions", () => {
  it("cancels at the period end with a 90-day retention, and can be withdrawn before", async () => {
    now = START;
    const t = await makeTenant();
    await checkout(t, "success", { purpose: "subscribe", planVersionId: plans.essentials!, interval: "monthly" });
    await billing.setCancelAtPeriodEnd(t.tenantId, true, actor);
    await billing.setCancelAtPeriodEnd(t.tenantId, false, actor);
    await billing.setCancelAtPeriodEnd(t.tenantId, true, actor);
    now = (await sub(t.tenantId)).currentPeriodEnd!;
    expect(await billing.tickTenant(t.tenantId)).toBe("cancelled");
    const tt = await tenant(t.tenantId);
    expect(tt.status).toBe("cancelled");
    expect(tt.purgeAfter?.getTime()).toBe(now.getTime() + 90 * DAY);
    expect(await docs(t.tenantId)).toHaveLength(1); // no renewal invoice
  });

  it("a platform suspension isn't lifted by paying; a super admin reactivates", async () => {
    now = START;
    const t = await makeTenant();
    await checkout(t, "success", { purpose: "subscribe", planVersionId: plans.essentials!, interval: "monthly" });
    await billing.suspend(t.tenantId, "Abuse report", actor);
    expect(await tenant(t.tenantId)).toMatchObject({ status: "suspended", suspendedReason: "Abuse report" });
    await checkout(t, "success", { purpose: "update_method" });
    expect(await sub(t.tenantId)).toMatchObject({ status: "suspended", suspensionCause: "platform" });
    await billing.reactivate(t.tenantId, "Resolved", actor);
    expect(await sub(t.tenantId)).toMatchObject({ status: "active" });
    const log = await platform.platformAuditLog.findMany({
      where: { targetTenantId: t.tenantId },
      orderBy: { occurredAt: "asc" },
    });
    expect(log.map((l) => l.action)).toEqual(
      expect.arrayContaining(["subscription.platform_suspend", "subscription.platform_reactivate"]),
    );
  });

  it("extends an expired trial", async () => {
    now = START;
    const t = await makeTenant();
    now = new Date(START.getTime() + 15 * DAY);
    await billing.tickTenant(t.tenantId);
    expect(await sub(t.tenantId)).toMatchObject({ status: "suspended" });
    const ends = await billing.extendTrial(t.tenantId, 7, "Pilot", actor);
    expect(ends.getTime()).toBe(now.getTime() + 7 * DAY);
    expect(await sub(t.tenantId)).toMatchObject({ status: "trialing", trialRemindersSent: [] });
  });

  it("feature overrides change the tenant's entitlements", async () => {
    now = START;
    const t = await makeTenant();
    await checkout(t, "success", { purpose: "subscribe", planVersionId: plans.essentials!, interval: "monthly" });
    const read = () =>
      withTenant(app, { tenantId: t.tenantId, userId: t.userId }, (tx) => loadEntitlements(tx, t.tenantId));
    expect((await read())!.features.has("payroll")).toBe(false);
    await billing.setFeatureOverride(t.tenantId, "payroll", true, "Pilot", actor);
    await billing.setFeatureOverride(t.tenantId, "leave", false, "Not wanted", actor);
    const e = (await read())!;
    expect(e.features.has("payroll")).toBe(true);
    expect(e.features.has("leave")).toBe(false);
    expect(e.planCode).toBe("essentials");
    expect(e.limits.admin_users).toBe(3);
    await billing.setFeatureOverride(t.tenantId, "payroll", null, "End of pilot", actor);
    expect((await read())!.features.has("payroll")).toBe(false);
  });

  it("takes daily usage snapshots, counting admin users (D39)", async () => {
    now = START;
    const t = await makeTenant({ admins: 2 });
    await billing.snapshotUsage();
    const snap = await platform.usageSnapshot.findFirstOrThrow({ where: { tenantId: t.tenantId } });
    expect(snap).toMatchObject({ adminUsers: 3, activeEmployees: 0 });
  });
});

describe("ZATCA clearance (D35), with a fake ZATCA API", () => {
  const fixtures = path.resolve(import.meta.dirname, "fixtures");
  const certBody = readFileSync(path.join(fixtures, "egs-test-cert.pem"), "utf8").replace(/-----[^-]+-----|\s/g, "");
  const token = Buffer.from(certBody).toString("base64");
  const csid: Csid = { requestId: "1", binarySecurityToken: token, secret: "s" };
  const submitted: string[] = [];
  let mode: "clear" | "reject" | "down" = "clear";

  // Documents numbered by @dmhr/billing, leaving out other suites' fixtures.
  const billingNumbered = { OR: [{ number: { startsWith: "INV-" } }, { number: { startsWith: "CRN-" } }] };

  // Clearance takes the oldest pending document on the platform. Fixtures that other suites
  // inserted straight into a shared test database aren't real documents: set them aside.
  beforeAll(async () => {
    await platform.$executeRaw`UPDATE invoice SET zatca_status = 'rejected'
      WHERE zatca_status = 'pending' AND number NOT LIKE 'INV-%' AND number NOT LIKE 'CRN-%'`;
  });

  const fake = {
    complianceCsid: async () => csid,
    complianceCheck: async () =>
      ({
        httpStatus: 200,
        validation: { status: "PASS", infoMessages: [], warningMessages: [], errorMessages: [] },
        clearanceStatus: null,
        reportingStatus: null,
        clearedInvoice: null,
      }) as SubmissionResult,
    productionCsid: async () => csid,
    clear: async (_c: Csid, doc: { hash: string; uuid: string; xml: string }): Promise<SubmissionResult> => {
      if (mode === "down") throw new Error("connect ETIMEDOUT");
      submitted.push(doc.xml);
      if (mode === "reject") {
        return {
          httpStatus: 400,
          validation: {
            status: "ERROR",
            infoMessages: [],
            warningMessages: [],
            errorMessages: [{ type: "ERROR", code: "BR-KSA-x", category: "KSA", message: "bad", status: "ERROR" }],
          },
          clearanceStatus: "NOT_CLEARED",
          reportingStatus: null,
          clearedInvoice: null,
        };
      }
      return {
        httpStatus: 200,
        validation: { status: "PASS", infoMessages: [], warningMessages: [], errorMessages: [] },
        clearanceStatus: "CLEARED",
        reportingStatus: null,
        clearedInvoice: Buffer.from(doc.xml).toString("base64"),
      };
    },
  };

  it("onboards, then signs in counter order, chains hashes, resubmits after an outage, and freezes once cleared", async () => {
    const zatca = new ZatcaService({ db: platform, encryptionKey: key, now: () => now, client: () => fake });
    const { egsId } = await zatca.onboard({
      environment: "developer_portal",
      otp: "123345",
      actorUserId: actor.userId,
    });
    // Sign with the fixture key that matches the fixture certificate.
    await platform.zatcaEgs.update({
      where: { id: egsId },
      data: {
        privateKeyEnc: encryptSecret(
          key,
          readFileSync(path.join(fixtures, "egs-test-key.pem"), "utf8"),
          `zatca_egs:${egsId}:key`,
        ),
      },
    });
    const stored = await platform.zatcaEgs.findUniqueOrThrow({ where: { id: egsId } });
    expect(stored.status).toBe("active");
    expect(stored.privateKeyEnc).not.toContain("PRIVATE KEY");

    mode = "down";
    const outage = await zatca.processNext();
    expect(outage.kind).toBe("retry_later");
    const firstSigned = await platform.invoice.findFirstOrThrow({ where: { zatcaIcv: 1, ...billingNumbered } });
    mode = "clear";
    const again = await zatca.processNext();
    expect(again).toMatchObject({ kind: "cleared", number: firstSigned.number });
    expect(submitted[0]).toBe(firstSigned.zatcaXml); // same document resubmitted unchanged

    let outcome = await zatca.processNext();
    while (outcome.kind === "cleared") outcome = await zatca.processNext();
    expect(outcome.kind).toBe("idle");

    const cleared = await platform.invoice.findMany({
      where: { zatcaStatus: "cleared", ...billingNumbered },
      orderBy: { zatcaIcv: "asc" },
    });
    expect(cleared.length).toBeGreaterThan(3);
    for (const [i, inv] of cleared.entries()) {
      expect(Number(inv.zatcaIcv)).toBe(i + 1);
      if (i > 0) expect(inv.zatcaPreviousHash).toBe(cleared[i - 1]!.zatcaHash);
      expect(inv.zatcaXml).toContain(`<cbc:ID>${inv.number}</cbc:ID>`);
      expect(inv.zatcaQr).toBeTruthy();
    }
    const creditNote = cleared.find((c) => c.kind === "credit_note")!;
    expect(creditNote.zatcaXml).toContain('<cbc:InvoiceTypeCode name="0100000">381</cbc:InvoiceTypeCode>');
    await expect(platform.invoice.update({ where: { id: cleared[0]!.id }, data: { zatcaHash: "x" } })).rejects.toThrow(
      /cleared by ZATCA/,
    );
    const events = await platform.outboxEvent.count({ where: { type: "billing.document_cleared" } });
    expect(events).toBe(cleared.length);
  });

  it("records a rejection with ZATCA's errors; a retry re-signs with the next counter", async () => {
    const zatca = new ZatcaService({ db: platform, encryptionKey: key, now: () => now, client: () => fake });
    now = START;
    const t = await makeTenant();
    await checkout(t, "success", { purpose: "subscribe", planVersionId: plans.essentials!, interval: "monthly" });
    mode = "reject";
    expect((await zatca.processNext()).kind).toBe("rejected");
    const rejected = await platform.invoice.findFirstOrThrow({ where: { tenantId: t.tenantId } });
    expect(rejected.zatcaStatus).toBe("rejected");
    expect(rejected.zatcaMessages).toMatchObject({ errors: [{ code: "BR-KSA-x" }] });
    const icv = Number(rejected.zatcaIcv);
    mode = "clear";
    await zatca.retry(rejected.id, actor.userId);
    expect((await zatca.processNext()).kind).toBe("cleared");
    const after = await platform.invoice.findUniqueOrThrow({ where: { id: rejected.id } });
    expect(Number(after.zatcaIcv)).toBe(icv + 1);
    expect(after.zatcaPreviousHash).toBe(rejected.zatcaHash);
  });
});
