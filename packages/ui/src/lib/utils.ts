import { createCn } from "cn/config";

/**
 * Class merging for the design system's own font sizes (DESIGN_SYSTEM §3, `--text-*` in
 * globals.css). Without them, `text-table` looks like a text colour and would drop a
 * component's `text-primary-foreground`. Components import `cn` from here, not from "cn".
 */
export const cn = createCn({
  extend: {
    classGroups: { "font-size": [{ text: ["display", "h1", "h2", "h3", "body", "table", "caption"] }] },
  },
});
