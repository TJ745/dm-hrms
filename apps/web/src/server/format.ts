import "server-only";
import { defaultLocale, isLocale, type Locale } from "@dmhr/i18n";
import { getLocale } from "next-intl/server";
import { cache } from "react";
import { getSession } from "./session";

export const DISPLAY_TIME_ZONE = "Asia/Riyadh";

export type Formatter = {
  locale: Locale;
  /** "15 Mar 2026, 08:00" (24-hour), plus the Umm al-Qura date when the user turned it on. */
  dateTime(value: Date): string;
  date(value: Date): string;
  /** "08:05" (24-hour), in the display time zone. */
  time(value: Date): string;
  /** "December 2026": a month view's heading. */
  month(value: Date): string;
  /** "Sun 14": a schedule grid's column head. */
  weekday(value: Date): string;
  number(value: number): string;
  /** An exact decimal amount ("1150.00") with two decimals and the currency: never via a float. */
  money(value: string, currency?: string): string;
  /** "in 18 hours", "2 days ago": for SLAs and ages (DESIGN_SYSTEM §6 approval timeline). */
  relative(value: Date, now: Date): string;
};

/**
 * Numbers and dates in the user's language and digit preference (DESIGN_SYSTEM §3.3):
 * Western digits unless the user chose Eastern Arabic, Gregorian calendar, 24-hour times.
 */
export const getFormatter = cache(async (): Promise<Formatter> => {
  const raw = await getLocale();
  const locale = isLocale(raw) ? raw : defaultLocale;
  const user = (await getSession())?.user;
  const digits = user?.digitPreference ?? "latn";
  // English dates read "15 Mar 2026" (day first), so English formats with the en-GB patterns.
  const lang = locale === "en" ? "en-GB" : locale;
  const tag = `${lang}-u-nu-${digits}-ca-gregory`;
  const base = { timeZone: DISPLAY_TIME_ZONE } as const;
  const dateFmt = new Intl.DateTimeFormat(tag, { ...base, day: "numeric", month: "short", year: "numeric" });
  const timeFmt = new Intl.DateTimeFormat(tag, { ...base, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const monthFmt = new Intl.DateTimeFormat(tag, { ...base, month: "long", year: "numeric" });
  const weekdayFmt = new Intl.DateTimeFormat(tag, { ...base, weekday: "short", day: "numeric" });
  const hijriFmt = user?.showHijri
    ? new Intl.DateTimeFormat(`${lang}-u-nu-${digits}-ca-islamic-umalqura`, {
        ...base,
        day: "numeric",
        month: "long",
        year: "numeric",
      })
    : null;
  const numberFmt = new Intl.NumberFormat(`${lang}-u-nu-${digits}`);
  const moneyFmts = new Map<string, Intl.NumberFormat>();
  const moneyFmt = (currency: string) => {
    let f = moneyFmts.get(currency);
    if (!f) {
      f = new Intl.NumberFormat(`${lang}-u-nu-${digits}`, { style: "currency", currency, minimumFractionDigits: 2 });
      moneyFmts.set(currency, f);
    }
    return f;
  };
  const relativeFmt = new Intl.RelativeTimeFormat(`${lang}-u-nu-${digits}`, { numeric: "auto" });
  const date = (d: Date) => (hijriFmt ? `${dateFmt.format(d)} · ${hijriFmt.format(d)}` : dateFmt.format(d));
  return {
    locale,
    date,
    dateTime: (d) => `${date(d)}${locale === "ar" ? "، " : ", "}${timeFmt.format(d)}`,
    time: (d) => timeFmt.format(d),
    month: (d) => monthFmt.format(d),
    weekday: (d) => weekdayFmt.format(d),
    number: (n) => numberFmt.format(n),
    // Intl formats a decimal string exactly (ECMA-402 StringNumericLiteral).
    money: (v, currency = "SAR") => moneyFmt(currency).format(v as Intl.StringNumericLiteral),
    relative: (d, now) => {
      const minutes = Math.round((d.getTime() - now.getTime()) / 60_000);
      if (Math.abs(minutes) < 60) return relativeFmt.format(minutes, "minute");
      const hours = Math.round(minutes / 60);
      if (Math.abs(hours) < 48) return relativeFmt.format(hours, "hour");
      return relativeFmt.format(Math.round(hours / 24), "day");
    },
  };
});
