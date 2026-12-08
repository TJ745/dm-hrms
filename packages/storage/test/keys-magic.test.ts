import { describe, expect, it } from "vitest";
import { detectType, keyBelongsToTenant, matchesDeclared, objectKey } from "../src";

const T = "0193b1e2-7c4a-7d1e-9f00-1a2b3c4d5e6f";
const F = "0193b1e2-8000-7000-8000-000000000001";

describe("objectKey", () => {
  it("builds opaque tenant-scoped keys", () => {
    expect(objectKey(T, "payslips", F)).toBe(`t/${T}/payslips/${F}`);
  });
  it("rejects anything that isn't a UUID or a known area", () => {
    expect(() => objectKey("../../etc", "payslips", F)).toThrow();
    expect(() => objectKey(T, "payslips", "passwd")).toThrow();
    expect(() => objectKey(T, "secrets" as never, F)).toThrow();
  });
  it("checks tenant ownership of a key", () => {
    const other = "0193b1e2-7c4a-7d1e-9f00-ffffffffffff";
    expect(keyBelongsToTenant(objectKey(T, "documents", F), T)).toBe(true);
    expect(keyBelongsToTenant(objectKey(T, "documents", F), other)).toBe(false);
  });
});

describe("detectType", () => {
  const bytes = (...b: number[]) => new Uint8Array([...b, ...new Array(16).fill(0)]);
  it("recognizes the allowed formats", () => {
    expect(detectType(new TextEncoder().encode("%PDF-1.7 ..........."))).toBe("application/pdf");
    expect(detectType(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))).toBe("image/png");
    expect(detectType(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe("image/jpeg");
    expect(detectType(new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 "))).toBe("image/webp");
    expect(detectType(bytes(0x50, 0x4b, 0x03, 0x04))).toBe("application/zip");
  });
  it("refuses unknown content such as scripts or executables", () => {
    expect(detectType(new TextEncoder().encode("<script>alert(1)</script>"))).toBeNull();
    expect(detectType(bytes(0x4d, 0x5a))).toBeNull(); // MZ: Windows executable
  });
  it("catches a renamed file whose bytes don't match the declared type", () => {
    expect(matchesDeclared("application/pdf", detectType(bytes(0xff, 0xd8, 0xff)))).toBe(false);
    expect(
      matchesDeclared("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "application/zip"),
    ).toBe(true);
    expect(matchesDeclared("application/zip", "application/zip")).toBe(false);
  });
});
