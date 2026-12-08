import { cn } from "@dmhr/ui/lib/utils";
import { describe, expect, it } from "vitest";

// The design system's font sizes (DESIGN_SYSTEM §3) are font sizes, not colours: a small
// primary button keeps its white text (WCAG contrast, caught by axe on the billing page).
describe("cn", () => {
  it("keeps a text colour next to a design-system font size", () => {
    expect(cn("bg-primary text-primary-foreground", "text-table")).toBe(
      "bg-primary text-primary-foreground text-table",
    );
    for (const size of ["display", "h1", "h2", "h3", "body", "table", "caption"]) {
      expect(cn("text-foreground", `text-${size}`)).toBe(`text-foreground text-${size}`);
    }
  });

  it("still lets a later font size or colour win", () => {
    expect(cn("text-body", "text-table")).toBe("text-table");
    expect(cn("text-foreground", "text-primary")).toBe("text-primary");
  });
});
