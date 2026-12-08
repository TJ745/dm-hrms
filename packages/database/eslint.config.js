import base from "@dmhr/config/eslint/base";
import { defineConfig, globalIgnores } from "eslint/config";

export default defineConfig([globalIgnores(["src/generated/**", "spikes/generated/**"]), ...base]);
