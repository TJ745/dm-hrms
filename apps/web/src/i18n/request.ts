import { defaultLocale, isLocale, LOCALE_COOKIE } from "@dmhr/i18n";
import { cookies } from "next/headers";
import { getRequestConfig } from "next-intl/server";

// Locale order (ARCHITECTURE §5.1): user profile (Phase 5) → cookie → tenant default → Arabic.
export default getRequestConfig(async () => {
  const fromCookie = (await cookies()).get(LOCALE_COOKIE)?.value;
  const locale = isLocale(fromCookie) ? fromCookie : defaultLocale;

  return {
    locale,
    messages: (await import(`@dmhr/i18n/messages/${locale}.json`)).default,
  };
});
