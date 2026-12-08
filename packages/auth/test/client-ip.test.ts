import { describe, expect, it } from "vitest";
import { clientIp, CLIENT_IP_HEADER, resolveClientIp } from "../src/auth";

const h = (init: Record<string, string>) => new Headers(init);

describe("resolveClientIp", () => {
  it("takes the address the outermost trusted proxy saw, not what the client wrote", () => {
    // Client forged "1.1.1.1"; our one proxy appended the real peer.
    expect(resolveClientIp(h({ "x-forwarded-for": "1.1.1.1, 203.0.113.9" }), 1)).toBe("203.0.113.9");
    // CDN then load balancer: the client is two entries from the right.
    expect(resolveClientIp(h({ "x-forwarded-for": "1.1.1.1, 203.0.113.9, 10.0.0.2" }), 2)).toBe("203.0.113.9");
  });

  it("never reads past the start of the chain", () => {
    expect(resolveClientIp(h({ "x-forwarded-for": "203.0.113.9" }), 3)).toBe("203.0.113.9");
    expect(resolveClientIp(h({ "x-forwarded-for": "203.0.113.9" }), 0)).toBe("203.0.113.9");
  });

  it("falls back to X-Real-IP, then to nothing", () => {
    expect(resolveClientIp(h({ "x-real-ip": "203.0.113.4" }), 1)).toBe("203.0.113.4");
    expect(resolveClientIp(h({ "x-forwarded-for": " , " }), 1)).toBeNull();
    expect(resolveClientIp(h({}), 1)).toBeNull();
    expect(resolveClientIp(h({ "x-forwarded-for": "x".repeat(65) }), 1)).toBeNull();
  });
});

describe("clientIp", () => {
  it("reads only the header the host app resolved", () => {
    expect(clientIp(h({ [CLIENT_IP_HEADER]: "203.0.113.9", "x-forwarded-for": "1.1.1.1" }))).toBe("203.0.113.9");
    expect(clientIp(h({ "x-forwarded-for": "1.1.1.1" }))).toBeNull();
    expect(clientIp(undefined)).toBeNull();
  });
});
