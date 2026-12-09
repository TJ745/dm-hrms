"use client";

import { Alert, AlertDescription } from "@dmhr/ui/components/alert";
import { Badge } from "@dmhr/ui/components/badge";
import { Button } from "@dmhr/ui/components/button";
import { Checkbox } from "@dmhr/ui/components/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@dmhr/ui/components/dialog";
import { Input } from "@dmhr/ui/components/input";
import { Label } from "@dmhr/ui/components/label";
import { CalendarPlusIcon, InfoIcon, Loader2Icon, PencilIcon, PlusIcon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { ConfirmAction } from "@/components/confirm-action";
import { FormError, type FormState, TextField } from "@/components/form";
import {
  deleteHolidayAction,
  proposeHolidayPresetAction,
  saveCalendarAction,
  saveHolidayAction,
  saveHolidayPresetAction,
} from "./actions";
import { CheckboxField, FormDialog, NameFields, SelectField, WorkWeekField } from "./org-ui";

export type CalendarDefaults = {
  id: string;
  nameAr: string;
  nameEn: string;
  workWeekOverride: number[] | null;
  isDefault: boolean;
};

/** A work calendar: its own working days or the company's, and whether it's the default. */
export function CalendarDialog({
  slug,
  companyId,
  companyWorkWeek,
  calendar,
}: {
  slug: string;
  companyId: string;
  companyWorkWeek: number[];
  calendar?: CalendarDefaults;
}) {
  const t = useTranslations("organization.calendar");
  const [own, setOwn] = useState(calendar?.workWeekOverride !== null && calendar?.workWeekOverride !== undefined);
  return (
    <FormDialog
      action={saveCalendarAction.bind(null, slug)}
      trigger={
        <>
          {calendar ? <PencilIcon aria-hidden /> : <PlusIcon aria-hidden />}
          {calendar ? t("edit") : t("add")}
        </>
      }
      triggerVariant={calendar ? "ghost" : "default"}
      triggerSize={calendar ? "sm" : "default"}
      title={calendar ? t("editTitle") : t("addTitle")}
      submit={t("save")}
      pending={t("saving")}
      done={t("saved")}
    >
      {(errors) => (
        <>
          <input type="hidden" name="companyId" value={companyId} />
          {calendar ? <input type="hidden" name="workCalendarId" value={calendar.id} /> : null}
          <NameFields errors={errors} defaults={calendar} />
          <div className="flex items-center gap-2">
            <Checkbox
              id="use-company-week"
              name="useCompanyWeek"
              checked={!own}
              onCheckedChange={(c) => setOwn(c !== true)}
            />
            <Label htmlFor="use-company-week" className="font-normal">
              {t("useCompanyWeek")}
            </Label>
          </div>
          {own ? (
            <WorkWeekField
              name="workWeekOverride"
              label={t("workWeek")}
              defaults={calendar?.workWeekOverride ?? companyWorkWeek}
              errors={errors("workWeekOverride")}
            />
          ) : null}
          <CheckboxField
            name="isDefault"
            label={t("isDefault")}
            hint={t("isDefaultHint")}
            defaultChecked={calendar?.isDefault}
          />
        </>
      )}
    </FormDialog>
  );
}

export type HolidayDefaults = {
  id: string;
  dateFrom: string;
  dateTo: string;
  nameAr: string;
  nameEn: string;
  kind: "public" | "company";
};

export function HolidayDialog({
  slug,
  calendarId,
  holiday,
}: {
  slug: string;
  calendarId: string;
  holiday?: HolidayDefaults;
}) {
  const t = useTranslations("organization.holiday");
  return (
    <FormDialog
      action={saveHolidayAction.bind(null, slug)}
      trigger={
        <>
          {holiday ? <PencilIcon aria-hidden /> : <PlusIcon aria-hidden />}
          {holiday ? t("edit") : t("add")}
        </>
      }
      triggerVariant={holiday ? "ghost" : "outline"}
      triggerSize="sm"
      title={holiday ? t("editTitle") : t("addTitle")}
      submit={t("save")}
      pending={t("saving")}
      done={t("saved")}
    >
      {(errors) => (
        <>
          <input type="hidden" name="workCalendarId" value={calendarId} />
          {holiday ? <input type="hidden" name="holidayId" value={holiday.id} /> : null}
          <NameFields errors={errors} defaults={holiday} />
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              name="dateFrom"
              type="date"
              dir="ltr"
              required
              label={t("from")}
              defaultValue={holiday?.dateFrom}
              errors={errors("dateFrom")}
            />
            <TextField
              name="dateTo"
              type="date"
              dir="ltr"
              required
              label={t("to")}
              defaultValue={holiday?.dateTo}
              errors={errors("dateTo")}
            />
          </div>
          <SelectField
            name="kind"
            label={t("kind")}
            options={[
              { value: "public", label: t("kinds.public") },
              { value: "company", label: t("kinds.company") },
            ]}
            defaultValue={holiday?.kind ?? "company"}
            errors={errors("kind")}
          />
        </>
      )}
    </FormDialog>
  );
}

export function DeleteHolidayButton({ slug, holidayId, name }: { slug: string; holidayId: string; name: string }) {
  const t = useTranslations("organization.holiday");
  return (
    <ConfirmAction
      action={() => deleteHolidayAction(slug, holidayId)}
      trigger={t("delete")}
      title={t("deleteTitle", { name })}
      body={t("deleteBody")}
      confirm={t("delete")}
      pending={t("deleting")}
      done={t("deleted")}
      destructive
      variant="ghost"
    />
  );
}

type Proposal = {
  presetCode: string;
  dateFrom: string;
  dateTo: string;
  nameAr: string;
  nameEn: string;
  estimated: boolean;
  imported: boolean;
  clashesWith: { nameAr: string; nameEn: string } | null;
};

/**
 * The Saudi holiday preset for a year (D43): proposed dates, Hijri-based ones marked as
 * estimates. HR confirms or changes each date before anything is saved.
 */
export function HolidayPresetDialog({ slug, calendarId, year }: { slug: string; calendarId: string; year: number }) {
  const t = useTranslations("organization.preset");
  const ar = useLocale() === "ar";
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<(Proposal & { include: boolean })[] | null>(null);
  const [state, setState] = useState<FormState>(null);
  const [pending, start] = useTransition();

  const load = () =>
    start(async () => {
      setState(null);
      const result = await proposeHolidayPresetAction(slug, { workCalendarId: calendarId, year });
      if (!result.ok) return setState(result);
      setRows(result.data.map((p) => ({ ...p, include: !p.imported && !p.clashesWith })));
    });

  const save = () =>
    start(async () => {
      const chosen = (rows ?? []).filter((r) => r.include);
      const result = await saveHolidayPresetAction(slug, {
        workCalendarId: calendarId,
        year,
        holidays: chosen.map(({ presetCode, dateFrom, dateTo, nameAr, nameEn }) => ({
          presetCode,
          dateFrom,
          dateTo,
          nameAr,
          nameEn,
        })),
      });
      if (!result.ok) return setState(result);
      toast.success(t("saved", { added: result.data.added }));
      setOpen(false);
    });

  const update = (i: number, patch: Partial<Proposal & { include: boolean }>) =>
    setRows((rs) => rs?.map((r, j) => (j === i ? { ...r, ...patch } : r)) ?? null);

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) load();
        else setRows(null);
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          <CalendarPlusIcon aria-hidden />
          {t("open", { year })}
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("title", { year })}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>
        <Alert variant="info">
          <InfoIcon aria-hidden />
          <AlertDescription>{t("estimateNote")}</AlertDescription>
        </Alert>
        <FormError state={state} />
        {rows === null ? (
          <p className="flex items-center gap-2" role="status">
            <Loader2Icon className="size-4 animate-spin" aria-hidden />
            {t("loading")}
          </p>
        ) : (
          <ul className="flex flex-col gap-3">
            {rows.map((r, i) => {
              const id = `preset-${i}`;
              const disabled = r.imported;
              return (
                <li key={`${r.presetCode}-${i}`} className="flex flex-col gap-2 rounded-md border px-3 py-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Checkbox
                      id={`${id}-include`}
                      checked={r.include}
                      disabled={disabled}
                      onCheckedChange={(c) => update(i, { include: c === true })}
                    />
                    <Label htmlFor={`${id}-include`}>{ar ? r.nameAr : r.nameEn}</Label>
                    {r.estimated ? <Badge variant="warning">{t("estimated")}</Badge> : null}
                    {r.imported ? <Badge variant="neutral">{t("imported")}</Badge> : null}
                    {r.clashesWith ? (
                      <Badge variant="danger">
                        {t("clashes", { name: ar ? r.clashesWith.nameAr : r.clashesWith.nameEn })}
                      </Badge>
                    ) : null}
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="flex flex-col gap-1">
                      <Label htmlFor={`${id}-from`} className="text-caption">
                        {t("from")}
                      </Label>
                      <Input
                        id={`${id}-from`}
                        type="date"
                        dir="ltr"
                        value={r.dateFrom}
                        disabled={disabled}
                        onChange={(e) => update(i, { dateFrom: e.target.value })}
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <Label htmlFor={`${id}-to`} className="text-caption">
                        {t("to")}
                      </Label>
                      <Input
                        id={`${id}-to`}
                        type="date"
                        dir="ltr"
                        value={r.dateTo}
                        disabled={disabled}
                        onChange={(e) => update(i, { dateTo: e.target.value })}
                      />
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        <DialogFooter>
          <Button onClick={save} disabled={pending || !rows?.some((r) => r.include)}>
            {pending && rows ? <Loader2Icon className="animate-spin" aria-hidden /> : null}
            {t("save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
