import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import { defineConfig, globalIgnores } from "eslint/config";
import { ignores, sharedRules } from "./shared.js";

// Physical-direction Tailwind classes break the Arabic (RTL) layout (DESIGN_SYSTEM §5).
const physical =
  "/(^|[\s:])-?(ml|mr|pl|pr|left|right|scroll-ml|scroll-mr|scroll-pl|scroll-pr)-|(^|[\s:])(text-left|text-right|float-left|float-right|clear-left|clear-right)($|\s)|(^|[\s:])(rounded-(l|r|tl|tr|bl|br)|border-(l|r))($|\s|-)/";
const logicalMessage =
  "Use logical classes (ms-/me-/ps-/pe-/start-/end-/text-start/rounded-s/border-s) so the layout mirrors in Arabic (DESIGN_SYSTEM §5).";

/** Preset for the Next.js app. */
export default defineConfig([
  globalIgnores(ignores),
  ...nextVitals,
  ...nextTs,
  ...sharedRules,
  {
    files: ["**/*.tsx"],
    rules: {
      "no-restricted-syntax": [
        "error",
        { selector: `Literal[value=${physical}]`, message: logicalMessage },
        { selector: `TemplateElement[value.raw=${physical}]`, message: logicalMessage },
      ],
    },
  },
  {
    // ARCHITECTURE §4.1: only DAL modules may import the database package.
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/server/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@dmhr/database", "@dmhr/database/*"],
              message: "Only DAL modules in src/server may import @dmhr/database.",
            },
          ],
        },
      ],
    },
  },
]);
