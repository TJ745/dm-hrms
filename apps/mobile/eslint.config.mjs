import base from "@dmhr/config/eslint/base";
import { defineConfig, globalIgnores } from "eslint/config";

export default defineConfig([globalIgnores([".expo/**", "dist-check/**", "metro.config.js"]), ...base]);
