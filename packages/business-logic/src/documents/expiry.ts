import { addDays } from "../organization/hijri";

/** Document expiry (MODULES F): valid, expiring (within the first reminder window) or expired. */
export type ExpiryStatus = "valid" | "expiring" | "expired";

export function expiryStatus(expiryDate: string, today: string, offsets: readonly number[]): ExpiryStatus {
  if (today > expiryDate) return "expired";
  const window = Math.max(0, ...offsets);
  return addDays(expiryDate, -window) <= today ? "expiring" : "valid";
}

/**
 * The reminders due today for one document: every offset (days before expiry, plus 0 for the
 * expiry day) whose date has arrived and that hasn't been sent. Only the most urgent is sent;
 * the others are recorded as handled, so a document added late doesn't send a burst, and each
 * offset is handled exactly once (MODULES F, AC2).
 */
export function dueReminders(
  expiryDate: string,
  today: string,
  offsets: readonly number[],
  alreadySent: ReadonlySet<number>,
): { send: number | null; record: number[] } {
  const all = [...new Set([...offsets, 0])].sort((a, b) => b - a);
  const record = all.filter((o) => !alreadySent.has(o) && addDays(expiryDate, -o) <= today);
  return { send: record.length > 0 ? Math.min(...record) : null, record };
}

/** The Saudi preset document categories (MODULES F), copied into each tenant. */
export const DOCUMENT_CATEGORY_PRESETS = [
  { code: "national_id", nameAr: "الهوية الوطنية", nameEn: "National ID", tracksExpiry: true, sensitivity: "identity" },
  { code: "iqama", nameAr: "الإقامة", nameEn: "Iqama", tracksExpiry: true, sensitivity: "identity" },
  { code: "passport", nameAr: "جواز السفر", nameEn: "Passport", tracksExpiry: true, sensitivity: "identity" },
  { code: "visa", nameAr: "التأشيرة", nameEn: "Visa", tracksExpiry: true, sensitivity: "identity" },
  {
    code: "contract",
    nameAr: "عقد العمل",
    nameEn: "Employment contract",
    tracksExpiry: true,
    sensitivity: "confidential",
  },
  { code: "certificate", nameAr: "الشهادات", nameEn: "Certificates", tracksExpiry: false, sensitivity: "normal" },
  {
    code: "driving_licence",
    nameAr: "رخصة القيادة",
    nameEn: "Driving licence",
    tracksExpiry: true,
    sensitivity: "normal",
  },
  {
    code: "medical_insurance",
    nameAr: "بطاقة التأمين الطبي",
    nameEn: "Medical insurance card",
    tracksExpiry: true,
    sensitivity: "normal",
  },
] as const;

/** Preset reminder offsets: 60, 30 and 7 days before expiry (plus the expiry day itself). */
export const DEFAULT_REMINDER_OFFSETS = [60, 30, 7] as const;
