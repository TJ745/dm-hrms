import { defaultLocale, isLocale, LOCALE_COOKIE } from "@dmhr/i18n";
import { cookies } from "next/headers";
import { getRequestConfig } from "next-intl/server";
import { DISPLAY_TIME_ZONE } from "@/server/format";
import { getSession } from "@/server/session";

// Locale order (ARCHITECTURE §5.1): the signed-in user's saved preference → cookie → Arabic.
// The tenant default joins this chain with tenant settings (Phase 6).
export default getRequestConfig(async () => {
  const session = await getSession();
  const fromProfile = session?.user.locale;
  const fromCookie = (await cookies()).get(LOCALE_COOKIE)?.value;
  const locale = isLocale(fromProfile) ? fromProfile : isLocale(fromCookie) ? fromCookie : defaultLocale;

  return {
    locale,
    // Saudi Arabia has one time zone; per-branch zones arrive with branches (Phase 7).
    timeZone: DISPLAY_TIME_ZONE,
    messages: (await import(`@dmhr/i18n/messages/${locale}.json`)).default,
  };
});
