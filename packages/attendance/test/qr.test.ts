import { describe, expect, it } from "vitest";
import { createQrToken, parseQrToken, verifyQrToken } from "../src/qr";

const station = { id: "0193a1b2-0000-7000-8000-000000000001", secret: "s3cret-key-for-tests", rotationSeconds: 30 };
const at = (iso: string) => new Date(iso);

describe("kiosk QR tokens (CALCULATIONS §4.2)", () => {
  it("accepts a token in its own window and the next one only", () => {
    const shown = at("2026-12-09T08:00:10Z");
    const { token, window, expiresAt } = createQrToken(station, shown);
    expect(expiresAt.getTime() - Math.floor(shown.getTime() / 30_000) * 30_000).toBe(30_000);

    const same = verifyQrToken(token, station, at("2026-12-09T08:00:29Z"));
    expect(same).toMatchObject({ ok: true, window });
    expect(verifyQrToken(token, station, at("2026-12-09T08:00:45Z"))).toMatchObject({ ok: true });
    expect(verifyQrToken(token, station, at("2026-12-09T08:01:01Z"))).toEqual({ ok: false, reason: "expired" });
    // A token from the future (forged clock) is refused too.
    expect(verifyQrToken(token, station, at("2026-12-09T07:59:50Z"))).toEqual({ ok: false, reason: "expired" });
  });

  it("gives the window start used for the replay check", () => {
    const { token } = createQrToken(station, at("2026-12-09T08:00:10Z"));
    const result = verifyQrToken(token, station, at("2026-12-09T08:00:12Z"));
    expect(result.ok && result.windowStart.toISOString()).toBe("2026-12-09T08:00:00.000Z");
  });

  it("refuses a token signed with another secret or for another station", () => {
    const { token } = createQrToken({ ...station, secret: "other" }, at("2026-12-09T08:00:10Z"));
    expect(verifyQrToken(token, station, at("2026-12-09T08:00:11Z"))).toEqual({ ok: false, reason: "signature" });
    const other = { ...station, id: "0193a1b2-0000-7000-8000-000000000002" };
    const { token: theirs } = createQrToken(other, at("2026-12-09T08:00:10Z"));
    expect(verifyQrToken(theirs, station, at("2026-12-09T08:00:11Z"))).toEqual({ ok: false, reason: "malformed" });
  });

  it("refuses a tampered window and anything that isn't a token", () => {
    const { token, window } = createQrToken(station, at("2026-12-09T08:00:10Z"));
    const bumped = token.replace(`.${window}.`, `.${window + 1}.`);
    expect(verifyQrToken(bumped, station, at("2026-12-09T08:00:40Z"))).toEqual({ ok: false, reason: "signature" });
    for (const junk of ["", "dmq1", "dmq2.x.1.y", `dmq1.${station.id}.abc.${"a".repeat(22)}`, "x".repeat(500)]) {
      expect(parseQrToken(junk)).toBeNull();
      expect(verifyQrToken(junk, station, at("2026-12-09T08:00:11Z"))).toEqual({ ok: false, reason: "malformed" });
    }
  });
});
