import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  decryptSecret,
  encryptSecret,
  parseEncryptionKey,
  qrFromXml,
  TEST_SIGNATURE_HEADER,
  TestPaymentProvider,
  WebhookSignatureError,
} from "../src";

describe("secret encryption", () => {
  const key = parseEncryptionKey(randomBytes(32).toString("base64"));

  it("round-trips and is bound to its context", () => {
    const sealed = encryptSecret(key, "private key", "zatca_egs:1:key");
    expect(sealed).not.toContain("private key");
    expect(decryptSecret(key, sealed, "zatca_egs:1:key")).toBe("private key");
    expect(() => decryptSecret(key, sealed, "zatca_egs:2:key")).toThrow();
    expect(() =>
      decryptSecret(parseEncryptionKey(randomBytes(32).toString("base64")), sealed, "zatca_egs:1:key"),
    ).toThrow();
  });

  it("detects tampering", () => {
    const sealed = encryptSecret(key, "secret", "c");
    const parts = sealed.split(".");
    parts[3] = Buffer.from("x" + Buffer.from(parts[3]!, "base64url").toString("latin1")).toString("base64url");
    expect(() => decryptSecret(key, parts.join("."), "c")).toThrow();
  });

  it("rejects a key of the wrong size", () => {
    expect(() => parseEncryptionKey(randomBytes(16).toString("base64"))).toThrow(/32 bytes/);
  });
});

describe("test payment provider", () => {
  let clock = new Date("2027-04-01T00:00:00Z");
  const provider = new TestPaymentProvider({
    secret: "s".repeat(40),
    appUrl: "http://localhost:3000",
    now: () => clock,
  });

  it("signs webhooks and verifies them", async () => {
    const checkout = await provider.createCheckout({
      reference: "r",
      customerEmail: "a@example.com",
      returnUrl: "http://localhost:3000/acme/billing",
      locale: "en",
    });
    expect(checkout.redirectUrl).toMatch(/^http:\/\/localhost:3000\/test-gateway\/tc_/);
    const { body, headers } = provider.signedEvent(checkout.providerRef, "success");
    const event = await provider.parseWebhook(body, new Headers(headers));
    expect(event).toMatchObject({ type: "checkout.completed", checkoutRef: checkout.providerRef });
  });

  it("refuses a forged, altered or stale webhook", async () => {
    const { body, headers } = provider.signedEvent("tc_x", "success");
    await expect(provider.parseWebhook(body.replace("1111", "2222"), new Headers(headers))).rejects.toThrow(
      WebhookSignatureError,
    );
    await expect(provider.parseWebhook(body, new Headers())).rejects.toThrow(WebhookSignatureError);
    const other = new TestPaymentProvider({ secret: "t".repeat(40), appUrl: "http://x", now: () => clock });
    await expect(other.parseWebhook(body, new Headers(headers))).rejects.toThrow(WebhookSignatureError);
    clock = new Date(clock.getTime() + 10 * 60_000);
    await expect(provider.parseWebhook(body, new Headers(headers))).rejects.toThrow(/tolerance/);
    expect(headers[TEST_SIGNATURE_HEADER]).toMatch(/^t=\d+,v1=[0-9a-f]{64}$/);
  });

  it("charges by card: the success card pays, the decline card fails, deterministically", async () => {
    const ok = await provider.charge({
      cardRef: "tm_ok_1",
      amount: "10.00",
      currency: "SAR",
      description: "x",
      idempotencyKey: "k1",
    });
    const fail = await provider.charge({
      cardRef: "tm_fail_1",
      amount: "10.00",
      currency: "SAR",
      description: "x",
      idempotencyKey: "k2",
    });
    expect(ok).toEqual({ providerRef: "tch_k1", status: "succeeded", failureReason: null });
    expect(fail.status).toBe("failed");
    const { body } = provider.signedEvent("tc_y", "refused");
    expect(JSON.parse(body)).toMatchObject({ type: "checkout.failed" });
  });
});

describe("qrFromXml", () => {
  it("reads the QR ZATCA stamped into a cleared invoice", () => {
    const xml = `<cac:AdditionalDocumentReference><cbc:ID>QR</cbc:ID><cac:Attachment><cbc:EmbeddedDocumentBinaryObject mimeCode="text/plain">AQ1EbSBIUg==</cbc:EmbeddedDocumentBinaryObject></cac:Attachment></cac:AdditionalDocumentReference>`;
    expect(qrFromXml(xml)).toBe("AQ1EbSBIUg==");
    expect(qrFromXml("<x/>")).toBeNull();
  });
});
