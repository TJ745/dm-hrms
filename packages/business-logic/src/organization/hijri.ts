/**
 * Hijri dates from the Umm al-Qura calendar built into the JavaScript runtime (ICU). Used only
 * for *estimates* (D43): official Saudi dates are confirmed by sighting each year, so every
 * date produced here is reviewed by HR before it is saved.
 */
const UMM_AL_QURA = new Intl.DateTimeFormat("en-u-ca-islamic-umalqura-nu-latn", {
  timeZone: "UTC",
  year: "numeric",
  month: "numeric",
  day: "numeric",
});

export type HijriDate = { year: number; month: number; day: number };

const DAY_MS = 86_400_000;

/** A business date (YYYY-MM-DD) as a UTC midnight. */
export function utcDay(iso: string): Date {
  return new Date(`${iso}T00:00:00Z`);
}

export function isoDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function addDays(iso: string, days: number): string {
  return isoDay(new Date(utcDay(iso).getTime() + days * DAY_MS));
}

export function hijriOf(iso: string): HijriDate {
  const parts = Object.fromEntries(
    UMM_AL_QURA.formatToParts(utcDay(iso))
      .filter((p) => p.type === "year" || p.type === "month" || p.type === "day")
      .map((p) => [p.type, Number(p.value)]),
  );
  return { year: parts.year!, month: parts.month!, day: parts.day! };
}

/** Every Gregorian date in `year` whose Umm al-Qura date is the given month and day. */
export function gregorianDatesOf(year: number, hijriMonth: number, hijriDay: number): string[] {
  const out: string[] = [];
  const end = Date.UTC(year + 1, 0, 1);
  for (let t = Date.UTC(year, 0, 1); t < end; t += DAY_MS) {
    const iso = isoDay(new Date(t));
    const h = hijriOf(iso);
    if (h.month === hijriMonth && h.day === hijriDay) out.push(iso);
  }
  return out;
}
