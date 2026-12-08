import { describe, expect, it } from "vitest";
import {
  InvalidTransitionError,
  canAdd,
  computeInvoice,
  downgradeBlockers,
  dueTrialReminder,
  effectiveFeatures,
  effectiveLimits,
  limitState,
  money,
  nextDunningAction,
  periodBoundary,
  periodContaining,
  planChange,
  remainingFraction,
  transition,
  type SubscriptionState,
} from "../src";

const d = (iso: string) => new Date(iso);
const DESC = { en: "Plan", ar: "الخطة" };

describe("money", () => {
  it("rejects floats in strings and more than 4 places", () => {
    expect(() => money("1e3")).toThrow();
    expect(() => money("1.23456")).toThrow();
    expect(money("0.1").plus("0.2").toFixed()).toBe("0.3");
  });
});

describe("computeInvoice", () => {
  it("rounds each line half-up and computes VAT once on the subtotal", () => {
    const inv = computeInvoice([
      { description: DESC, quantity: 3, unitPrice: "10.005" },
      { description: DESC, quantity: 1, unitPrice: "0.03" },
    ]);
    expect(inv.lines[0]).toMatchObject({ amount: "30.02", vatAmount: "4.50", totalWithVat: "34.52" });
    expect(inv.lines[1]).toMatchObject({ amount: "0.03", vatAmount: "0.00" });
    expect(inv).toMatchObject({ subtotal: "30.05", vatAmount: "4.51", total: "34.56", vatRate: "15.00" });
  });

  it("gives zero totals for zero employees (D38)", () => {
    const inv = computeInvoice([{ description: DESC, quantity: 0, unitPrice: "25" }]);
    expect(inv.total).toBe("0.00");
  });

  it("rejects negative amounts", () => {
    expect(() => computeInvoice([{ description: DESC, quantity: -1, unitPrice: "1" }])).toThrow();
  });
});

describe("billing periods", () => {
  it("keeps the anchor day across short months", () => {
    const anchor = d("2027-01-31T09:00:00Z");
    expect(periodBoundary(anchor, "monthly", 1).toISOString()).toBe("2027-02-28T09:00:00.000Z");
    expect(periodBoundary(anchor, "monthly", 2).toISOString()).toBe("2027-03-31T09:00:00.000Z");
    expect(periodBoundary(d("2028-02-29T00:00:00Z"), "annual", 1).toISOString()).toBe("2029-02-28T00:00:00.000Z");
  });

  it("finds the period containing a date, end exclusive", () => {
    const anchor = d("2027-01-31T09:00:00Z");
    const p = periodContaining(anchor, "monthly", d("2027-02-28T09:00:00Z"));
    expect(p.start.toISOString()).toBe("2027-02-28T09:00:00.000Z");
    expect(p.end.toISOString()).toBe("2027-03-31T09:00:00.000Z");
    const first = periodContaining(anchor, "monthly", anchor);
    expect(first.start).toEqual(anchor);
    expect(() => periodContaining(anchor, "monthly", d("2027-01-01T00:00:00Z"))).toThrow();
  });

  it("measures the remaining fraction exactly", () => {
    const p = { start: d("2027-04-01T00:00:00Z"), end: d("2027-05-01T00:00:00Z") };
    expect(remainingFraction(p, d("2027-04-16T00:00:00Z")).toFixed()).toBe("0.5");
    expect(remainingFraction(p, d("2027-06-01T00:00:00Z")).toFixed()).toBe("0");
  });
});

describe("planChange", () => {
  const period = { start: d("2027-04-01T00:00:00Z"), end: d("2027-05-01T00:00:00Z") };
  const at = d("2027-04-16T00:00:00Z");

  it("credits the unused part and charges the new plan for the rest of the period, per employee", () => {
    const change = planChange({
      billed: { period, quantity: 10, unitPrice: "20" },
      next: { planVersionId: "b", interval: "monthly", unitPrice: "30" },
      period,
      quantity: 12,
      at,
      newPeriodEnd: (s) => s,
      intervalChanges: false,
    });
    expect(change).toMatchObject({
      credit: { quantity: 10, unitPrice: "10.00" },
      charge: { quantity: 12, unitPrice: "15.00" },
      remaining: "0.5",
    });
    expect(change.period).toEqual({ start: at, end: period.end });
  });

  it("rounds the prorated unit price half-up to halalas", () => {
    const change = planChange({
      billed: { period, quantity: 3, unitPrice: "25" },
      next: { planVersionId: "b", interval: "monthly", unitPrice: "35" },
      period,
      quantity: 3,
      at: d("2027-04-21T00:00:00Z"), // 10 of 30 days left
      newPeriodEnd: (s) => s,
      intervalChanges: false,
    });
    expect(change.credit).toEqual({ quantity: 3, unitPrice: "8.33" });
    expect(change.charge).toEqual({ quantity: 3, unitPrice: "11.67" });
  });

  it("starts a fresh period at full price when the interval changes", () => {
    const change = planChange({
      billed: { period, quantity: 10, unitPrice: "20" },
      next: { planVersionId: "b", interval: "annual", unitPrice: "220" },
      period,
      quantity: 10,
      at,
      newPeriodEnd: (s) => periodBoundary(s, "annual", 1),
      intervalChanges: true,
    });
    expect(change).toMatchObject({
      credit: { quantity: 10, unitPrice: "10.00" },
      charge: { quantity: 10, unitPrice: "220.00" },
    });
    expect(change.period.end.toISOString()).toBe("2028-04-16T00:00:00.000Z");
  });

  it("credits nothing when nothing was billed (SAR 0 periods, D38)", () => {
    const change = planChange({
      billed: null,
      next: { planVersionId: "b", interval: "monthly", unitPrice: "30" },
      period,
      quantity: 0,
      at,
      newPeriodEnd: (s) => s,
      intervalChanges: false,
    });
    expect(change.credit).toBeNull();
    expect(change.charge).toEqual({ quantity: 0, unitPrice: "15.00" });
  });
});

describe("subscription state machine", () => {
  const s = (status: SubscriptionState["status"], suspension: SubscriptionState["suspension"] = null) => ({
    status,
    suspension,
  });

  it("runs the trial → paid → dunning → recovery lifecycle", () => {
    let state = transition(s("trialing"), { type: "subscribe" });
    expect(state).toEqual(s("active"));
    state = transition(state, { type: "payment_failed" });
    expect(state).toEqual(s("past_due"));
    state = transition(state, { type: "grace_expired" });
    expect(state).toEqual(s("suspended", "payment_failed"));
    state = transition(state, { type: "payment_succeeded" });
    expect(state).toEqual(s("active"));
  });

  it("suspends an expired trial and lets the owner subscribe (D37)", () => {
    const state = transition(s("trialing"), { type: "trial_expired" });
    expect(state).toEqual(s("suspended", "trial_expired"));
    expect(transition(state, { type: "subscribe" })).toEqual(s("active"));
    expect(transition(state, { type: "trial_extended" })).toEqual(s("trialing"));
  });

  it("never lifts a platform suspension through billing", () => {
    const state = transition(s("active"), { type: "platform_suspend" });
    expect(() => transition(state, { type: "payment_succeeded" })).toThrow(InvalidTransitionError);
    expect(() => transition(state, { type: "subscribe" })).toThrow(InvalidTransitionError);
    expect(transition(state, { type: "platform_reactivate", to: "active" })).toEqual(s("active"));
  });

  it("rejects transitions out of cancelled", () => {
    const state = transition(s("active"), { type: "period_ended_cancelled" });
    for (const type of ["subscribe", "payment_succeeded", "trial_expired", "grace_expired"] as const) {
      expect(() => transition(state, { type })).toThrow(InvalidTransitionError);
    }
  });
});

describe("dunning", () => {
  const failed = d("2027-04-01T00:00:00Z");
  it("retries on days 1, 3 and 5 and suspends on day 7", () => {
    expect(nextDunningAction(failed, 0, d("2027-04-01T12:00:00Z"))).toEqual({
      kind: "wait",
      until: d("2027-04-02T00:00:00Z"),
    });
    expect(nextDunningAction(failed, 0, d("2027-04-02T00:00:00Z"))).toEqual({ kind: "retry", attempt: 1 });
    expect(nextDunningAction(failed, 1, d("2027-04-03T00:00:00Z")).kind).toBe("wait");
    expect(nextDunningAction(failed, 1, d("2027-04-04T00:00:00Z"))).toEqual({ kind: "retry", attempt: 2 });
    expect(nextDunningAction(failed, 2, d("2027-04-06T00:00:00Z"))).toEqual({ kind: "retry", attempt: 3 });
    expect(nextDunningAction(failed, 3, d("2027-04-07T00:00:00Z"))).toEqual({
      kind: "wait",
      until: d("2027-04-08T00:00:00Z"),
    });
    expect(nextDunningAction(failed, 1, d("2027-04-08T00:00:00Z"))).toEqual({ kind: "suspend" });
  });

  it("sends trial reminders 3 and 1 days before the end, once each", () => {
    const end = d("2027-04-15T00:00:00Z");
    expect(dueTrialReminder(end, [], d("2027-04-11T23:00:00Z"))).toBeNull();
    expect(dueTrialReminder(end, [], d("2027-04-12T00:00:00Z"))).toEqual({ send: 3, markSent: [3] });
    expect(dueTrialReminder(end, [3], d("2027-04-13T00:00:00Z"))).toBeNull();
    expect(dueTrialReminder(end, [3], d("2027-04-14T01:00:00Z"))).toEqual({ send: 1, markSent: [1] });
    expect(dueTrialReminder(end, [], d("2027-04-14T01:00:00Z"))).toEqual({ send: 1, markSent: [3, 1] });
    expect(dueTrialReminder(end, [], end)).toBeNull();
  });
});

describe("entitlements", () => {
  it("applies overrides on top of the plan", () => {
    const features = effectiveFeatures(
      ["payroll", "leave"],
      [
        { code: "payroll", value: false },
        { code: "loans", value: true },
      ],
    );
    expect([...features].sort()).toEqual(["leave", "loans"]);
    const limits = effectiveLimits(
      [
        { code: "admin_users", value: 5 },
        { code: "companies", value: 1 },
      ],
      [{ code: "admin_users", value: null }],
    );
    expect(limits).toMatchObject({ admin_users: null, companies: 1, branches: null });
  });

  it("warns at 80% and blocks at the limit", () => {
    expect(limitState(3, 5)).toBe("ok");
    expect(limitState(4, 5)).toBe("warning");
    expect(limitState(5, 5)).toBe("reached");
    expect(limitState(500, null)).toBe("ok");
    expect(canAdd(4, 5)).toBe(true);
    expect(canAdd(5, 5)).toBe(false);
    expect(canAdd(9, null, 3)).toBe(true);
  });

  it("lists what blocks a downgrade", () => {
    const limits = effectiveLimits(
      [
        { code: "admin_users", value: 3 },
        { code: "companies", value: 1 },
      ],
      [],
    );
    expect(downgradeBlockers({ admin_users: 5, companies: 1 }, limits)).toEqual([
      { code: "admin_users", used: 5, limit: 3 },
    ]);
  });
});
