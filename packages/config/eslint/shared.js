// Rules shared by every preset. Plugins are registered by the preset that includes this file.

/** Files allowed to read process.env (ARCHITECTURE §4.1: only each app's env.ts). */
const envReaders = [
  "**/env.ts",
  "**/instrumentation.ts",
  "**/*.config.{ts,mts,js,mjs}",
  "**/scripts/**",
  "**/spikes/**",
  "**/test/**",
  "**/e2e/**",
  "**/*.test.ts",
];

export const sharedRules = [
  {
    rules: {
      "@typescript-eslint/consistent-type-imports": ["error", { fixStyle: "inline-type-imports" }],
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      eqeqeq: ["error", "smart"],
    },
  },
  {
    files: ["**/*.{ts,tsx}"],
    ignores: envReaders,
    rules: {
      "no-restricted-properties": [
        "error",
        {
          object: "process",
          property: "env",
          message: "Read environment variables only in env.ts, which validates them with Zod.",
        },
      ],
    },
  },
];

export const ignores = ["**/dist/**", "**/.next/**", "**/coverage/**", "**/.turbo/**", "**/next-env.d.ts"];
