import { addDays, gregorianDatesOf } from "./hijri";

/**
 * Saudi public-holiday preset (CALCULATIONS §10 #23, D43). Proposed per Gregorian year and
 * always reviewed by HR before saving:
 * - Eid al-Fitr: 4 days from the day after 29 Ramadan (VERIFY);
 * - Eid al-Adha: 4 days from the Day of Arafah, 9 Dhu al-Hijjah (VERIFY);
 * - Founding Day (22 February) and National Day (23 September), 1 day each.
 * Hijri dates come from the Umm al-Qura calendar and are estimates until announced. A Hijri
 * year is about 11 days shorter, so one Gregorian year can hold the same Eid twice.
 */
export type PresetHoliday = {
  presetCode: "sa.eid_al_fitr" | "sa.eid_al_adha" | "sa.founding_day" | "sa.national_day";
  dateFrom: string;
  dateTo: string;
  nameAr: string;
  nameEn: string;
  /** Hijri-based: the date is an estimate until it's announced. */
  estimated: boolean;
};

export const EID_DAYS = 4;

const RAMADAN = 9;
const DHU_AL_HIJJAH = 12;

export function saudiHolidayPreset(year: number): PresetHoliday[] {
  const holidays: PresetHoliday[] = [];
  // The day after 29 Ramadan may itself fall on 1 January of `year`, so look one day back.
  for (const ramadan29 of [...gregorianDatesOf(year - 1, RAMADAN, 29), ...gregorianDatesOf(year, RAMADAN, 29)]) {
    const dateFrom = addDays(ramadan29, 1);
    if (!dateFrom.startsWith(`${year}-`)) continue;
    holidays.push({
      presetCode: "sa.eid_al_fitr",
      dateFrom,
      dateTo: addDays(dateFrom, EID_DAYS - 1),
      nameAr: "عيد الفطر",
      nameEn: "Eid al-Fitr",
      estimated: true,
    });
  }
  for (const arafah of gregorianDatesOf(year, DHU_AL_HIJJAH, 9)) {
    holidays.push({
      presetCode: "sa.eid_al_adha",
      dateFrom: arafah,
      dateTo: addDays(arafah, EID_DAYS - 1),
      nameAr: "عيد الأضحى",
      nameEn: "Eid al-Adha",
      estimated: true,
    });
  }
  holidays.push(
    {
      presetCode: "sa.founding_day",
      dateFrom: `${year}-02-22`,
      dateTo: `${year}-02-22`,
      nameAr: "يوم التأسيس",
      nameEn: "Founding Day",
      estimated: false,
    },
    {
      presetCode: "sa.national_day",
      dateFrom: `${year}-09-23`,
      dateTo: `${year}-09-23`,
      nameAr: "اليوم الوطني",
      nameEn: "National Day",
      estimated: false,
    },
  );
  return holidays.sort((a, b) => a.dateFrom.localeCompare(b.dateFrom));
}
