import { describe, expect, it } from "vitest";
import { givenId, MoyasarPaymentProvider, toHalalas, WebhookSignatureError } from "../src";

const SECRET = "w".repeat(40);
const PAY = "11111111-2222-4333-8444-555555555555";
const CHECKOUT = "0193a5b0-0000-7000-8000-000000000001";

type Call = { method: string; path: string; body: unknown; auth: string | null };

/** A stand-in for Moyasar's API: routes by "METHOD /path" to a status and JSON body. */
function fakeMoyasar(routes: Record<string, (body: unknown) => [number, unknown]>) {
  const calls: Call[] = [];
  const fetchFn = (async (url: string | URL, init?: RequestInit) => {
    const path = new URL(url).pathname.replace(/^\/v1/, "");
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, path, body, auth: new Headers(init?.headers).get("authorization") });
    const route = routes[`${method} ${path}`];
    const [status, json] = route ? route(body) : [404, { type: "not_found", message: "no route" }];
    return new Response(JSON.stringify(json), { status });
  }) as typeof fetch;
  return { fetchFn, calls };
}

function provider(fetchFn: typeof fetch) {
  return new MoyasarPaymentProvider({
    secretKey: "sk_test_abc",
    publishableKey: "pk_test_abc",
    webhookSecret: SECRET,
    appUrl: "https://app.example.com",
    fetch: fetchFn,
    now: () => new Date("2027-01-01T00:00:00Z"),
  });
}

const verification = (status: string, extra: object = {}) => ({
  id: PAY,
  status,
  amount: 100,
  currency: "SAR",
  refunded: 0,
  metadata: { checkout: CHECKOUT },
  source: { type: "creditcard", token: "token_abc" },
  ...extra,
});
const token = { id: "token_abc", status: "active", brand: "mada", last_four: "1010", month: "09", year: "2029" };

function webhook(overrides: object = {}) {
  return JSON.stringify({
    id: "ev_1",
    type: "payment_paid",
    live: false,
    secret_token: SECRET,
    data: verification("paid"),
    ...overrides,
  });
}

describe("moyasar helpers", () => {
  it("converts amounts to halalas exactly and refuses loose input", () => {
    expect(toHalalas("1.00")).toBe(100);
    expect(toHalalas("1234.56")).toBe(123456);
    expect(() => toHalalas("1.5")).toThrow();
    expect(() => toHalalas("-1.00")).toThrow();
  });

  it("derives a stable UUID given_id from any idempotency key", () => {
    expect(givenId("0193A5B0-0000-7000-8000-000000000001")).toBe("0193a5b0-0000-7000-8000-000000000001");
    const a = givenId("invoice-42");
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(givenId("invoice-42")).toBe(a);
    expect(givenId("invoice-43")).not.toBe(a);
  });

  it("refuses keys of different modes", () => {
    const base = { webhookSecret: SECRET, appUrl: "https://x" };
    expect(
      () => new MoyasarPaymentProvider({ ...base, secretKey: "sk_live_a", publishableKey: "pk_test_a" }),
    ).toThrow();
    expect(() => new MoyasarPaymentProvider({ ...base, secretKey: "nope", publishableKey: "pk_test_a" })).toThrow();
    expect(new MoyasarPaymentProvider({ ...base, secretKey: "sk_live_a", publishableKey: "pk_live_a" }).testMode).toBe(
      false,
    );
  });
});

describe("moyasar checkout and webhooks", () => {
  it("sends the payer to our card page with the checkout as the reference", async () => {
    const { fetchFn } = fakeMoyasar({});
    const r = await provider(fetchFn).createCheckout({
      reference: CHECKOUT,
      customerEmail: "a@example.com",
      returnUrl: "https://app.example.com/acme/settings/billing",
      locale: "ar",
    });
    expect(r.providerRef).toBe(CHECKOUT);
    expect(r.redirectUrl).toMatch(`https://app.example.com/pay/moyasar/${CHECKOUT}?return=`);
  });

  it("re-reads a paid verification, saves the token and voids the 1.00 SAR", async () => {
    const { fetchFn, calls } = fakeMoyasar({
      [`GET /payments/${PAY}`]: () => [200, verification("paid")],
      "GET /tokens/token_abc": () => [200, token],
      [`POST /payments/${PAY}/void`]: () => [200, verification("voided")],
    });
    const event = await provider(fetchFn).parseWebhook(webhook(), new Headers());
    expect(event).toEqual({
      id: `moyasar:payment:${PAY}`,
      type: "checkout.completed",
      checkoutRef: CHECKOUT,
      card: { ref: "token_abc", brand: "mada", last4: "1010", expMonth: 9, expYear: 2029 },
    });
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      `GET /payments/${PAY}`,
      "GET /tokens/token_abc",
      `POST /payments/${PAY}/void`,
    ]);
    expect(calls[0]!.auth).toBe(`Basic ${Buffer.from("sk_test_abc:").toString("base64")}`);
  });

  it("refunds when the verification can no longer be voided, and doesn't void twice", async () => {
    const { fetchFn, calls } = fakeMoyasar({
      [`GET /payments/${PAY}`]: () => [200, verification("paid")],
      "GET /tokens/token_abc": () => [200, token],
      [`POST /payments/${PAY}/void`]: () => [400, { type: "invalid_request_error", message: "cannot void" }],
      [`POST /payments/${PAY}/refund`]: (b) => [
        200,
        { ...verification("refunded"), refunded: (b as { amount: number }).amount },
      ],
    });
    await provider(fetchFn).parseWebhook(webhook(), new Headers());
    expect(calls.at(-1)).toMatchObject({ method: "POST", path: `/payments/${PAY}/refund`, body: { amount: 100 } });

    const again = fakeMoyasar({
      [`GET /payments/${PAY}`]: () => [200, verification("voided")],
      "GET /tokens/token_abc": () => [200, token],
    });
    const event = await provider(again.fetchFn).verifyCheckoutPayment(PAY, CHECKOUT);
    expect(event.type).toBe("checkout.completed");
    expect(again.calls).toHaveLength(2);
  });

  it("refuses a wrong secret, the other mode or a malformed body", async () => {
    const p = provider(fakeMoyasar({}).fetchFn);
    await expect(p.parseWebhook(webhook({ secret_token: "x".repeat(40) }), new Headers())).rejects.toThrow(
      WebhookSignatureError,
    );
    await expect(p.parseWebhook(webhook({ secret_token: undefined }), new Headers())).rejects.toThrow(
      WebhookSignatureError,
    );
    await expect(p.parseWebhook(webhook({ live: true }), new Headers())).rejects.toThrow(/mode/);
    await expect(p.parseWebhook("not json", new Headers())).rejects.toThrow(WebhookSignatureError);
  });

  it("trusts Moyasar's API, not the webhook body", async () => {
    const forged = fakeMoyasar({
      [`GET /payments/${PAY}`]: () => [200, verification("paid", { amount: 100, metadata: { checkout: "other" } })],
    });
    await expect(provider(forged.fetchFn).parseWebhook(webhook(), new Headers())).rejects.toThrow(/another checkout/);
    const big = fakeMoyasar({ [`GET /payments/${PAY}`]: () => [200, verification("paid", { amount: 5000 })] });
    await expect(provider(big.fetchFn).parseWebhook(webhook(), new Headers())).rejects.toThrow(/verification/);
    const unpaid = fakeMoyasar({ [`GET /payments/${PAY}`]: () => [200, verification("initiated")] });
    expect((await provider(unpaid.fetchFn).parseWebhook(webhook(), new Headers())).type).toBe("ignored");
  });

  it("acknowledges events that aren't about a checkout without calling Moyasar", async () => {
    const { fetchFn, calls } = fakeMoyasar({});
    const p = provider(fetchFn);
    const failed = await p.parseWebhook(webhook({ type: "payment_failed" }), new Headers());
    const renewal = await p.parseWebhook(webhook({ data: { ...verification("paid"), metadata: {} } }), new Headers());
    expect([failed.type, renewal.type]).toEqual(["ignored", "ignored"]);
    expect(calls).toHaveLength(0);
  });

  it("fails the checkout when the token isn't active", async () => {
    const { fetchFn } = fakeMoyasar({
      [`GET /payments/${PAY}`]: () => [200, verification("paid")],
      "GET /tokens/token_abc": () => [200, { ...token, status: "inactive" }],
      [`POST /payments/${PAY}/void`]: () => [200, verification("voided")],
    });
    expect(await provider(fetchFn).verifyCheckoutPayment(PAY, CHECKOUT)).toMatchObject({
      type: "checkout.failed",
      reason: "token_inactive",
    });
  });
});

describe("moyasar charges and refunds", () => {
  const request = {
    cardRef: "token_abc",
    amount: "115.00",
    currency: "SAR" as const,
    description: "Dm HR INV-1",
    idempotencyKey: "0193a5b0-0000-7000-8000-0000000000aa",
  };

  it("charges the token with a given_id and maps paid and failed", async () => {
    const paid = fakeMoyasar({
      "POST /payments": (b) => [201, { id: (b as { given_id: string }).given_id, status: "paid" }],
    });
    expect(await provider(paid.fetchFn).charge(request)).toEqual({
      providerRef: request.idempotencyKey,
      status: "succeeded",
      failureReason: null,
    });
    expect(paid.calls[0]!.body).toMatchObject({
      given_id: request.idempotencyKey,
      amount: 11500,
      currency: "SAR",
      source: { type: "token", token: "token_abc" },
    });
    const declined = fakeMoyasar({
      "POST /payments": () => [201, { id: PAY, status: "failed", source: { message: "INSUFFICIENT_FUNDS" } }],
    });
    expect(await provider(declined.fetchFn).charge(request)).toMatchObject({
      status: "failed",
      failureReason: "INSUFFICIENT_FUNDS",
    });
    const threeDs = fakeMoyasar({ "POST /payments": () => [201, { id: PAY, status: "initiated" }] });
    expect((await provider(threeDs.fetchFn).charge(request)).failureReason).toBe("3ds_required");
  });

  it("reads the earlier result back on a retried given_id, and rethrows outages", async () => {
    const retry = fakeMoyasar({
      "POST /payments": () => [400, { type: "used_given_id", message: "used" }],
      [`GET /payments/${request.idempotencyKey}`]: () => [200, { id: request.idempotencyKey, status: "paid" }],
    });
    expect((await provider(retry.fetchFn).charge(request)).status).toBe("succeeded");
    const down = fakeMoyasar({ "POST /payments": () => [503, { type: "unavailable", message: "down" }] });
    await expect(provider(down.fetchFn).charge(request)).rejects.toThrow(/503/);
    const refused = fakeMoyasar({ "POST /payments": () => [400, { type: "invalid_token", message: "bad" }] });
    expect(await provider(refused.fetchFn).charge(request)).toMatchObject({
      status: "failed",
      failureReason: "invalid_token",
    });
  });

  it("refunds once: a retry finds the refund already made", async () => {
    let refunded = 0;
    const { fetchFn, calls } = fakeMoyasar({
      [`GET /payments/${PAY}`]: () => [
        200,
        { id: PAY, status: refunded ? "refunded" : "paid", amount: 11500, refunded },
      ],
      [`POST /payments/${PAY}/refund`]: (b) => {
        refunded = (b as { amount: number }).amount;
        return [200, { id: PAY, status: "refunded", amount: 11500, refunded }];
      },
    });
    const p = provider(fetchFn);
    const req = { chargeRef: PAY, amount: "115.00", idempotencyKey: "k" };
    expect((await p.refund(req)).status).toBe("succeeded");
    expect((await p.refund(req)).status).toBe("succeeded");
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(1);
  });
});
