import { getTranslations } from "next-intl/server";
import type { ShiftVersionView } from "@/server/dal/attendance/shifts";
import { getFormatter } from "@/server/format";
import { Minutes } from "../../attendance/parts";

/** A version's times and breaks, in words. */
export async function VersionTimes({ version }: { version: ShiftVersionView }) {
  const t = await getTranslations("shifts.version");
  const f = await getFormatter();
  return (
    <span className="flex flex-col gap-0.5">
      <bdi dir="ltr" className="tabular whitespace-nowrap">
        {version.segments.map((s) => `${s.start}–${s.end}`).join(" · ")}
      </bdi>
      {version.breaks.length > 0 ? (
        <span className="text-caption text-muted-foreground">
          {version.breaks
            .map((b) =>
              t(b.paid ? "breakPaid" : "breakUnpaid", {
                minutes: f.number(b.minutes),
                start: b.start ?? "",
                at: b.start ? "yes" : "no",
              }),
            )
            .join(" · ")}
        </span>
      ) : null}
      <span className="text-caption text-muted-foreground">
        {t("scheduled")} <Minutes value={version.scheduledMinutes} />
      </span>
    </span>
  );
}
