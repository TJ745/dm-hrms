import { getTranslations } from "next-intl/server";
import { getFormatter } from "@/server/format";

/** "21 days a year; 30 from 5 years of service". */
export async function StepsText({ steps }: { steps: { afterYears: number; days: number }[] }) {
  const t = await getTranslations("leave.policies");
  const f = await getFormatter();
  const sorted = [...steps].sort((a, b) => a.afterYears - b.afterYears);
  return (
    <ul className="flex flex-col gap-0.5">
      {sorted.map((s) => (
        <li key={s.afterYears}>
          {s.afterYears === 0
            ? t("stepFirst", { days: f.number(s.days) })
            : t("stepAfter", { days: f.number(s.days), years: f.number(s.afterYears) })}
        </li>
      ))}
    </ul>
  );
}
