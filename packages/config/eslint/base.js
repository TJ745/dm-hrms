import js from "@eslint/js";
import tseslint from "typescript-eslint";
import { defineConfig, globalIgnores } from "eslint/config";
import { ignores, sharedRules } from "./shared.js";

/** Preset for libraries and Node apps (packages/*, worker, realtime). */
export default defineConfig([
  globalIgnores(ignores),
  js.configs.recommended,
  ...tseslint.configs.recommended,
  ...sharedRules,
]);
