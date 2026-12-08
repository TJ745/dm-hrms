import { describe, expect, it } from "vitest";
import { isUuid, uuidv7 } from "../src/index";

describe("uuidv7", () => {
  it("is a valid version-7, variant-1 UUID", () => {
    const id = uuidv7();
    expect(isUuid(id)).toBe(true);
    expect(id[14]).toBe("7");
    expect("89ab").toContain(id[19]);
  });

  it("sorts by creation time", () => {
    const a = uuidv7(1_765_000_000_000);
    const b = uuidv7(1_765_000_000_001);
    expect(a < b).toBe(true);
    expect(a.replace(/-/g, "").slice(0, 12)).toBe((1_765_000_000_000).toString(16).padStart(12, "0"));
  });
});
