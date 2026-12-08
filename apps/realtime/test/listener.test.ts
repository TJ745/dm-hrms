import { describe, expect, it } from "vitest";
import { directUrl } from "../src/listener";

describe("directUrl", () => {
  it("drops Neon's pooler suffix and nothing else", () => {
    expect(directUrl("postgresql://u:p@ep-cool-1-pooler.eu-central-1.aws.neon.tech/db?sslmode=require")).toBe(
      "postgresql://u:p@ep-cool-1.eu-central-1.aws.neon.tech/db?sslmode=require",
    );
    expect(directUrl("postgresql://u:p@localhost:5432/db")).toBe("postgresql://u:p@localhost:5432/db");
  });
});
