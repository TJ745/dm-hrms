import { getLocale, getTranslations } from "next-intl/server";

/** Working days, named in the user's language, in week order from Sunday. */
export async function WeekDays({ days }: { days: number[] }) {
  const t = await getTranslations("organization.weekdays");
  const separator = (await getLocale()) === "ar" ? "، " : ", ";
  return (
    <>
      {[...days]
        .sort((a, b) => a - b)
        .map((d) => t(String(d)))
        .join(separator)}
    </>
  );
}
