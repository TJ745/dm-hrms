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
            {
              group: ["@/server/platform/*", "**/server/platform/*"],
              message: "The platform client bypasses RLS: only src/server/platform/** may use it (ARCHITECTURE §6.2).",
            },
          ],
        },
      ],
    },
  },
  {
    // ARCHITECTURE §6.2: the platform client (BYPASSRLS) is reachable only through
    // src/server/platform/**, which exposes narrow lookups to the DAL.
    files: ["src/server/**/*.{ts,tsx}"],
    ignores: ["src/server/platform/**", "src/server/dal/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@/server/platform/*", "**/server/platform/*", "./platform/*", "../platform/*"],
              message:
                "The platform client bypasses RLS: only DAL modules may call the narrow lookups in src/server/platform.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["src/server/dal/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@/server/platform/db", "../platform/db", "**/platform/db"],
              message: "Use the narrow lookups in src/server/platform/lookups; never the platform client itself.",
            },
          ],
        },
      ],
    },
  },
]);
