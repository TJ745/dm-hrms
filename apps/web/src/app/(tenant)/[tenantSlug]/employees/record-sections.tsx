import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@dmhr/ui/components/card";
import { getLocale, getTranslations } from "next-intl/server";
import type * as React from "react";
import { Day } from "@/components/dates";
import type { EmployeeDetail } from "@/server/dal/employees/employees";

type Named = { nameAr: string; nameEn: string } | null;

/** A label and value pair list; an empty value shows a dash. */
export function Details({ rows }: { rows: [label: string, value: React.ReactNode][] }) {
  return (
    <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
      {rows.map(([label, value]) => (
        <div key={label} className="flex flex-col gap-0.5">
          <dt className="text-caption text-muted-foreground">{label}</dt>
          <dd>{value ?? "—"}</dd>
        </div>
      ))}
    </dl>
  );
}

/** A titled card with optional actions in its header. */
export function Section({
  title,
  description,
  actions,
  children,
}: {
  title: string;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <CardTitle>
            <h2 className="text-h3 font-semibold">{title}</h2>
          </CardTitle>
          {description ? <CardDescription>{description}</CardDescription> : null}
        </div>
        {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

/** Where the employee works today and the dates of their current period. */
export async function WorkSummary({ employee, actions }: { employee: EmployeeDetail; actions?: React.ReactNode }) {
  const t = await getTranslations("employees");
  const ar = (await getLocale()) === "ar";
  const n = (v: Named) => (v ? (ar ? v.nameAr : v.nameEn) : null);
  const p = employee.place;
  const period = employee.period;
  const rows: [string, React.ReactNode][] = [
    [t("fields.company"), n(p?.company ?? null)],
    [t("fields.branch"), n(p?.branch ?? null)],
    [t("fields.department"), n(p?.department ?? null)],
    [t("fields.team"), n(p?.team ?? null)],
    [t("fields.designation"), n(p?.designation ?? null)],
    [t("fields.position"), n(p?.position ?? null)],
    [
      t("fields.manager"),
      p?.manager ? (
        <>
          {ar ? p.manager.nameAr : p.manager.nameEn} (<bdi className="tabular">{p.manager.number}</bdi>)
        </>
      ) : null,
    ],
  ];
  if (employee.level !== "limited") {
    rows.push(
      [t("fields.grade"), n(p?.grade ?? null)],
      [t("fields.category"), n(p?.category ?? null)],
      [t("fields.employmentType"), p ? t(`employmentTypes.${p.employmentType}`) : null],
      [t("fields.workCalendar"), n(p?.workCalendar ?? null) ?? t("fields.calendarDefault")],
    );
  }
  if (employee.workEmail) rows.push([t("fields.workEmail"), <bdi key="e">{employee.workEmail}</bdi>]);
  if (period) {
    rows.push([t("fields.hireDate"), <Day key="h" value={period.hireDate} />]);
    if (period.probationEndDate)
      rows.push([t("fields.probationEndDate"), <Day key="p" value={period.probationEndDate} />]);
    if (period.noticeGivenOn) rows.push([t("fields.noticeGivenOn"), <Day key="n" value={period.noticeGivenOn} />]);
    if (period.lastWorkingDay) rows.push([t("fields.lastWorkingDay"), <Day key="l" value={period.lastWorkingDay} />]);
    if (period.exitDate) rows.push([t("fields.exitDate"), <Day key="x" value={period.exitDate} />]);
    if (period.exitType) rows.push([t("fields.exitType"), t(`exitTypes.${period.exitType}`)]);
    if (period.exitReason) rows.push([t("fields.exitReason"), period.exitReason]);
  }
  return (
    <Section
      title={t("record.work")}
      description={
        p ? (
          <>
            {t("record.workSince")} <Day value={p.effectiveFrom} />
          </>
        ) : undefined
      }
      actions={actions}
    >
      {p ? <Details rows={rows} /> : <p className="text-muted-foreground">{t("record.noPlace")}</p>}
    </Section>
  );
}

/** Personal details: shown to HR with the profile in scope, and to the employee themself. */
export async function PersonalDetails({ employee, actions }: { employee: EmployeeDetail; actions?: React.ReactNode }) {
  const t = await getTranslations("employees");
  const locale = await getLocale();
  const profile = employee.profile;
  if (!profile) return null;
  const country = new Intl.DisplayNames([locale], { type: "region" });
  const a = profile.address;
  const address = [a.building, a.street, a.district, a.city, a.postalCode]
    .filter(Boolean)
    .join(locale === "ar" ? "، " : ", ");
  const other = locale === "ar" ? employee.nameEn : employee.nameAr;
  return (
    <Section title={t("record.personal")} actions={actions}>
      <Details
        rows={[
          [
            t(locale === "ar" ? "fields.nameEn" : "fields.nameAr"),
            <bdi key="o" lang={locale === "ar" ? "en" : "ar"}>
              {other}
            </bdi>,
          ],
          [t("fields.gender"), t(`genders.${profile.gender}`)],
          [t("fields.birthDate"), profile.birthDate ? <Day value={profile.birthDate} /> : null],
          [t("fields.maritalStatus"), profile.maritalStatus ? t(`maritalStatuses.${profile.maritalStatus}`) : null],
          [t("fields.nationality"), country.of(profile.nationality) ?? profile.nationality],
          [t("fields.mobile"), profile.mobile ? <bdi className="tabular">{profile.mobile}</bdi> : null],
          [t("fields.personalEmail"), profile.personalEmail ? <bdi>{profile.personalEmail}</bdi> : null],
          [t("fields.siRegisteredOn"), profile.siRegisteredOn ? <Day value={profile.siRegisteredOn} /> : null],
          [t("fields.address"), address || null],
        ]}
      />
    </Section>
  );
}
