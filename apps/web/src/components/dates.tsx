import { getFormatter } from "@/server/format";

/** A date (and time) in the user's language and digits, isolated for mixed-direction text (DESIGN_SYSTEM §3.3, §5). */
export async function DateTime({ value, withTime = true }: { value: Date; withTime?: boolean }) {
  const f = await getFormatter();
  return (
    <bdi>
      <time dateTime={value.toISOString()}>{withTime ? f.dateTime(value) : f.date(value)}</time>
    </bdi>
  );
}

/** A business date (YYYY-MM-DD, DATABASE §1) in the user's language and digits. */
export async function Day({ value }: { value: string | null | undefined }) {
  if (!value) return <span aria-hidden>—</span>;
  const f = await getFormatter();
  return (
    <bdi>
      <time dateTime={value}>{f.date(new Date(`${value}T00:00:00Z`))}</time>
    </bdi>
  );
}
