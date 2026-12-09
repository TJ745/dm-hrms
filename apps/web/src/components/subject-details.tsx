import { getTranslations } from "next-intl/server";
import { Day } from "./dates";

/** What a workflow request is about (from its subject's `describe`): labels and keys are i18n keys. */
export async function SubjectDetails({
  details,
}: {
  details: { label: string; value: string | null; kind: "text" | "date" | "key" }[];
}) {
  if (details.length === 0) return null;
  const t = await getTranslations();
  return (
    <>
      {details.map((d) => (
        <div key={d.label} className="contents">
          <dt className="text-muted-foreground">{t(d.label)}</dt>
          <dd className="whitespace-pre-line">
            {d.value === null ? (
              "—"
            ) : d.kind === "date" ? (
              <Day value={d.value} />
            ) : d.kind === "key" ? (
              t(d.value)
            ) : (
              d.value
            )}
          </dd>
        </div>
      ))}
    </>
  );
}
