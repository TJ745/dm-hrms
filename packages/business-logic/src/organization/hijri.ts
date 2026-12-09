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

const hijriOrdinal = (h: HijriDate) => h.year * 354.367 + (h.month - 1) * 29.5306 + h.day;

/**
 * The Gregorian date (YYYY-MM-DD) of an Umm al-Qura date, or null when that day doesn't exist
 * (the 30th of a 29-day month). Used where Hijri entry is allowed: identity and document expiry
 * dates (D25). Converges from an estimate, then checks the neighbouring days exactly.
 */
export function gregorianOfHijri(h: HijriDate): string | null {
  if (!Number.isInteger(h.year) || h.month < 1 || h.month > 12 || h.day < 1 || h.day > 30) return null;
  if (h.year < 1300 || h.year > 1600) return null;
  let guess = isoDay(new Date(Date.UTC(Math.round(h.year * 0.970224 + 621.5774), 0, 1)));
  for (let i = 0; i < 6; i++) {
    const step = Math.round(hijriOrdinal(h) - hijriOrdinal(hijriOf(guess)));
    if (step === 0) break;
    guess = addDays(guess, step);
  }
  for (const delta of [0, -1, 1, -2, 2, -3, 3]) {
    const iso = addDays(guess, delta);
    const got = hijriOf(iso);
    if (got.year === h.year && got.month === h.month && got.day === h.day) return iso;
  }
  return null;
}

/** "1447-09-12" → { year, month, day }, or null. */
export function parseHijri(value: string): HijriDate | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  return m ? { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) } : null;
}

export function formatHijri(h: HijriDate): string {
  return `${h.year}-${String(h.month).padStart(2, "0")}-${String(h.day).padStart(2, "0")}`;
}
