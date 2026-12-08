"use server";

import { isLocale, LOCALE_COOKIE } from "@dmhr/i18n";
import { cookies } from "next/headers";
import { setMyLocale } from "@/server/dal/account";
import { appDb } from "@/server/db";
import { getSession } from "@/server/session";

/**
 * Switches the UI language. Server Actions are public endpoints, so the input is validated.
 * Signed in, the choice is saved to the profile too, because the profile wins (ARCHITECTURE §5.1).
 */
export async function setLocale(formData: FormData): Promise<void> {
  const locale = formData.get("locale");
  if (!isLocale(locale)) return;
  (await cookies()).set(LOCALE_COOKIE, locale, {
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
    sameSite: "lax",
    httpOnly: true,
  });
  const session = await getSession();
  if (session) await setMyLocale(appDb(), session.user.id, locale);
}
