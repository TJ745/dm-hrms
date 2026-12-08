import { describe, expect, it } from "vitest";
import { signTicket, TICKET_TTL_SECONDS, verifyTicket } from "../src/ticket";

const SECRET = "a".repeat(40);
const claims = {
  userId: "00000000-0000-7000-8000-000000000001",
  tenantId: "00000000-0000-7000-8000-000000000002",
  membershipId: "00000000-0000-7000-8000-000000000003",
  sessionId: "s1",
};

describe("realtime tickets", () => {
  it("round-trips the claims within the lifetime", () => {
    const now = Date.UTC(2026, 11, 8);
    expect(verifyTicket(SECRET, signTicket(SECRET, claims, now), now + 30_000)).toEqual(claims);
  });

  it("rejects expired, forged and malformed tickets", () => {
    const now = Date.UTC(2026, 11, 8);
    const t = signTicket(SECRET, claims, now);
    expect(verifyTicket(SECRET, t, now + (TICKET_TTL_SECONDS + 1) * 1000)).toBeNull();
    expect(verifyTicket("b".repeat(40), t, now)).toBeNull();
    const [body] = t.split(".");
    const tampered = Buffer.from(JSON.stringify({ ...claims, tenantId: "other", exp: 9e9 })).toString("base64url");
    expect(verifyTicket(SECRET, `${tampered}.${t.split(".")[1]}`, now)).toBeNull();
    expect(verifyTicket(SECRET, `${body}`, now)).toBeNull();
    expect(verifyTicket(SECRET, 42, now)).toBeNull();
  });
});
