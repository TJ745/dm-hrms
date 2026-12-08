"use server";

import { isLocale, LOCALE_COOKIE } from "@dmhr/i18n";
import { cookies } from "next/headers";

/** Switches the UI language. Server Actions are public endpoints, so the input is validated. */
export async function setLocale(formData: FormData): Promise<void> {
  const locale = formData.get("locale");
  if (!isLocale(locale)) return;
  (await cookies()).set(LOCALE_COOKIE, locale, {
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
    sameSite: "lax",
    httpOnly: true,
  });
}
