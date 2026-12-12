/** Supported UI languages. Arabic is the default (PRD §3, ARCHITECTURE §5.1). */
export const locales = ["ar", "en"] as const;
export type Locale = (typeof locales)[number];
export const defaultLocale: Locale = "ar";

export const directions: Record<Locale, "rtl" | "ltr"> = { ar: "rtl", en: "ltr" };

export function isLocale(value: unknown): value is Locale {
  return typeof value === "string" && (locales as readonly string[]).includes(value);
}

/** Cookie that remembers a signed-out user's language choice (profile preference wins once signed in). */
export const LOCALE_COOKIE = "dmhr_locale";

export { formatMessage, lookupMessage, type MessageTree } from "./format";
