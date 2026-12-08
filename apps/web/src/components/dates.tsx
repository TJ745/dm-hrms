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
