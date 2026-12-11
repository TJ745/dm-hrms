import "server-only";
import { Button } from "@dmhr/ui/components/button";
import { Input } from "@dmhr/ui/components/input";
import { Label } from "@dmhr/ui/components/label";
import { getTranslations } from "next-intl/server";

/** Picks the month (a plain GET form, so it works without JavaScript). */
export async function PeriodPicker({
  action,
  period,
  hidden,
}: {
  action: string;
  period: string;
  hidden: Record<string, string>;
}) {
  const t = await getTranslations("payroll.fields");
  return (
    <form action={action} method="get" className="flex items-end gap-2">
      {Object.entries(hidden).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <div className="flex flex-col gap-1">
        <Label htmlFor="period-picker">{t("period")}</Label>
        <Input id="period-picker" type="month" name="period" defaultValue={period} dir="ltr" className="w-44" />
      </div>
      <Button type="submit" variant="outline">
        {t("show")}
      </Button>
    </form>
  );
}
