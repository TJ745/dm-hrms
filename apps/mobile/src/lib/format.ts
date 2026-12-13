import { currentLocale } from "./i18n";

/**
 * Dates and numbers in the user's language: Gregorian calendar and Latin digits by default
 * (DESIGN_SYSTEM §3.3), Riyadh time for clock times (ARCHITECTURE §5.3).
 */
const TZ = "Asia/Riyadh";
const tag = () => (currentLocale() === "ar" ? "ar-u-nu-latn-ca-gregory" : "en-GB-u-ca-gregory");

export function formatDate(value: string | Date | null | undefined): string {
  if (!value) return "—";
  const d = typeof value === "string" ? new Date(value.length === 10 ? `${value}T00:00:00Z` : value) : value;
  return new Intl.DateTimeFormat(tag(), {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: typeof value === "string" && value.length === 10 ? "UTC" : TZ,
  }).format(d);
}

export function formatTime(value: string | Date | null | undefined): string {
  if (!value) return "—";
  return new Intl.DateTimeFormat(tag(), { hour: "2-digit", minute: "2-digit", timeZone: TZ }).format(new Date(value));
}

export function formatNumber(value: number | string, digits = 0): string {
  return new Intl.NumberFormat(tag(), { minimumFractionDigits: digits, maximumFractionDigits: 2 }).format(
    Number(value),
  );
}

/** SAR amounts as the payslip shows them. */
export function formatMoney(value: number | string): string {
  return `${formatNumber(value, 2)} ${currentLocale() === "ar" ? "ر.س" : "SAR"}`;
}

/** Today in Riyadh as YYYY-MM-DD. */
export function todayIso(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date());
}

export function addDaysIso(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** The name in the user's language from an `…Ar` / `…En` pair. */
export function localName(ar: string | null | undefined, en: string | null | undefined): string {
  return (currentLocale() === "ar" ? ar || en : en || ar) ?? "";
}
