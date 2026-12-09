"use client";

import { Checkbox } from "@dmhr/ui/components/checkbox";
import { cn } from "@dmhr/ui/lib/utils";
import { CalendarPlusIcon } from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import type { ScheduleRow, ShiftLegend } from "@/server/dal/attendance/schedules";
import { AssignDialog, type AssignOptions } from "./shift-forms";

export type GridColumn = { date: string; label: string; today: boolean };

/**
 * The schedule grid (MODULES H "weekly and monthly views"): one row per employee, one cell per
 * date. Each cell says what the day is in text (a shift code, rest, holiday); colour only
 * reinforces. With `assign`, rows can be chosen and given a schedule together.
 */
export function ScheduleGrid({
  slug,
  columns,
  rows,
  legend,
  assign,
  linkRows = true,
}: {
  slug: string;
  columns: GridColumn[];
  rows: ScheduleRow[];
  legend: ShiftLegend[];
  assign?: { options: AssignOptions; today: string };
  linkRows?: boolean;
}) {
  const t = useTranslations("shifts.grid");
  const ar = useLocale() === "ar";
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const shiftOf = new Map(legend.map((s) => [s.id, s]));
  const all = rows.length > 0 && rows.every((r) => selected.has(r.employeeId));
  const toggle = (id: string, on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  return (
    <div className="flex flex-col gap-3">
      {assign ? (
        <div className="flex flex-wrap items-center gap-2">
          <AssignDialog
            slug={slug}
            options={assign.options}
            today={assign.today}
            employees={
              selected.size > 0
                ? { ids: [...selected], label: t("selectedEmployees", { count: selected.size }) }
                : undefined
            }
            trigger={
              <>
                <CalendarPlusIcon aria-hidden />
                {selected.size > 0 ? t("assignSelected", { count: selected.size }) : t("assign")}
              </>
            }
          />
          <p className="text-caption text-muted-foreground">{t("selectHint")}</p>
        </div>
      ) : null}
      {/* A wide grid scrolls sideways: the region takes focus so the keyboard can scroll it too. */}
      <div role="region" aria-label={t("caption")} tabIndex={0} className="overflow-x-auto rounded-lg border bg-card">
        <table className="w-full border-collapse text-sm">
          <caption className="sr-only">{t("caption")}</caption>
          <thead>
            <tr className="border-b">
              {assign ? (
                <th scope="col" className="w-10 px-2">
                  <Checkbox
                    aria-label={t("selectAll")}
                    checked={all}
                    onCheckedChange={(on) =>
                      setSelected(on === true ? new Set(rows.map((r) => r.employeeId)) : new Set())
                    }
                  />
                </th>
              ) : null}
              <th scope="col" className="sticky start-0 z-10 min-w-48 bg-card px-3 py-2 text-start font-medium">
                {t("employee")}
              </th>
              {columns.map((c) => (
                <th
                  key={c.date}
                  scope="col"
                  className={cn(
                    "min-w-14 px-1 py-2 text-center text-caption font-medium whitespace-nowrap",
                    c.today && "bg-primary/10",
                  )}
                >
                  <time dateTime={c.date}>{c.label}</time>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const name = ar ? r.nameAr : r.nameEn;
              return (
                <tr key={r.employeeId} className="border-b last:border-0">
                  {assign ? (
                    <td className="px-2">
                      <Checkbox
                        aria-label={t("select", { name })}
                        checked={selected.has(r.employeeId)}
                        onCheckedChange={(on) => toggle(r.employeeId, on === true)}
                      />
                    </td>
                  ) : null}
                  <th scope="row" className="sticky start-0 z-10 bg-card px-3 py-2 text-start font-normal">
                    {linkRows ? (
                      <Link
                        className="font-medium text-primary underline-offset-4 hover:underline"
                        href={`/${slug}/employees/${r.employeeId}/schedule`}
                      >
                        {name}
                      </Link>
                    ) : (
                      <span className="font-medium">{name}</span>
                    )}{" "}
                    <bdi className="text-caption text-muted-foreground tabular">({r.employeeNumber})</bdi>
                  </th>
                  {r.cells.map((c, i) => {
                    const shift = c.shiftId ? shiftOf.get(c.shiftId) : undefined;
                    const text =
                      c.kind === "shift"
                        ? (shift?.code ?? "?")
                        : c.kind === "rest"
                          ? t("cells.rest")
                          : c.kind === "holiday"
                            ? t("cells.holiday")
                            : c.kind === "unscheduled"
                              ? t("cells.unscheduled")
                              : "";
                    const title = [
                      shift ? `${ar ? shift.nameAr : shift.nameEn} ${shift.times}` : null,
                      c.override ? t("cells.override") : null,
                      c.seasonal ? t("cells.seasonal") : null,
                    ]
                      .filter(Boolean)
                      .join(" · ");
                    return (
                      <td
                        key={c.date}
                        title={title || undefined}
                        className={cn(
                          "px-1 py-2 text-center text-caption whitespace-nowrap",
                          c.kind === "shift" && "font-medium",
                          c.kind === "rest" && "text-muted-foreground",
                          c.kind === "holiday" && "bg-info-bg text-info",
                          c.kind === "unscheduled" && "bg-warning-bg text-warning",
                          c.kind === "not_employed" && "bg-muted",
                          // Cells with a colour of their own keep it today: text on the tint must stay legible.
                          columns[i]?.today && (c.kind === "shift" || c.kind === "rest") && "bg-primary/10",
                        )}
                      >
                        <bdi>{text}</bdi>
                        {c.override ? (
                          <>
                            <span aria-hidden>*</span>
                            <span className="sr-only"> {t("cells.override")}</span>
                          </>
                        ) : null}
                        {c.seasonal ? (
                          <>
                            <span aria-hidden>°</span>
                            <span className="sr-only"> {t("cells.seasonal")}</span>
                          </>
                        ) : null}
                        {c.kind === "not_employed" ? <span className="sr-only">{t("cells.notEmployed")}</span> : null}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <dl className="flex flex-wrap gap-x-5 gap-y-1 text-caption text-muted-foreground">
        {legend.map((s) => (
          <div key={s.id} className="flex gap-1">
            <dt className="font-medium text-foreground">
              <bdi>{s.code}</bdi>
            </dt>
            <dd>
              {ar ? s.nameAr : s.nameEn} <bdi dir="ltr">{s.times}</bdi>
            </dd>
          </div>
        ))}
        <div className="flex gap-1">
          <dt aria-hidden>*</dt>
          <dd>{t("cells.override")}</dd>
        </div>
        <div className="flex gap-1">
          <dt aria-hidden>°</dt>
          <dd>{t("cells.seasonal")}</dd>
        </div>
      </dl>
    </div>
  );
}
