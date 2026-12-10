import { Badge } from "@dmhr/ui/components/badge";
import { Button } from "@dmhr/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@dmhr/ui/components/card";
import { localDate } from "@dmhr/business-logic";
import { SETUP_STEPS, type SetupStep } from "@dmhr/validation";
import { CheckIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/page-header";
import { type TenantContext, usable } from "@/server/context";
import { listOpenInvitations } from "@/server/dal/members";
import { getCalendar, listCalendars } from "@/server/dal/organization/calendars";
import { companyOptions } from "@/server/dal/organization/companies";
import { calendarOptions, scopeOptions } from "@/server/dal/organization/options";
import { canSetUp, setupStatus } from "@/server/dal/organization/setup";
import { listBranches } from "@/server/dal/organization/branches";
import { listDepartments } from "@/server/dal/organization/structure";
import { LEAVE_CONFIG_READERS, listLeaveTypes } from "@/server/dal/leave/types";
import { listRoles } from "@/server/dal/roles";
import { appDb } from "@/server/db";
import { getTenantContext } from "@/server/tenant-context";
import { InviteDialog } from "../members/invite-dialog";
import { scopeChoices } from "../members/scope-choices";
import { HolidayPresetDialog } from "../organization/calendar-controls";
import { CompanyForm } from "../organization/company-form";
import { treeOrder } from "../organization/[companyId]/departments/tree";
import { DismissChecklist, SetupBranchForm, SetupDepartmentForm } from "./setup-forms";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("setup"))("title") };
}

/**
 * Onboarding (D42): the company step is required; branches, departments, holidays and admins
 * can be skipped and finished later from the home-page checklist. The Saudi leave presets
 * (Phase 10, D54) are created with each company; their step lists them for review.
 */
export default async function SetupPage({ params, searchParams }: PageProps<"/[tenantSlug]/setup">) {
  const { tenantSlug } = await params;
  const { step: stepParam } = await searchParams;
  const ctx = await getTenantContext(tenantSlug);
  if (!canSetUp(ctx) || ctx.restricted) notFound();
  const status = await setupStatus(appDb(), ctx);
  const requested = (SETUP_STEPS as readonly string[]).includes(String(stepParam)) ? (stepParam as SetupStep) : null;
  const firstOpen = SETUP_STEPS.find((s) => !status.done[s]) ?? "admins";
  const step: SetupStep = status.needsCompany ? "company" : (requested ?? firstOpen);
  const t = await getTranslations("setup");
  const ar = (await getLocale()) === "ar";
  const name = (o: { nameAr: string; nameEn: string }) => (ar ? o.nameAr : o.nameEn);
  const slug = ctx.tenantSlug;
  const index = SETUP_STEPS.indexOf(step);
  const nextStep = SETUP_STEPS[index + 1];
  const nextHref = nextStep ? `/${slug}/setup?step=${nextStep}` : `/${slug}`;
  const company = status.needsCompany ? null : ((await companyOptions(appDb(), ctx)).find((c) => c.active) ?? null);

  return (
    <>
      <PageHeader
        title={t("title")}
        description={t("description")}
        actions={status.needsCompany ? null : <DismissChecklist slug={slug} dismissed={status.dismissed} />}
      />
      <nav aria-label={t("stepsLabel")}>
        <ol className="flex flex-wrap gap-2">
          {SETUP_STEPS.map((s, i) => {
            const current = s === step;
            const done = status.done[s];
            const label = (
              <>
                <span
                  aria-hidden
                  className={`flex size-6 items-center justify-center rounded-full border text-caption ${done ? "border-success bg-success-bg text-success" : current ? "border-primary bg-primary text-primary-foreground" : ""}`}
                >
                  {done ? <CheckIcon className="size-3.5" /> : i + 1}
                </span>
                <span>{t(`steps.${s}`)}</span>
                {done ? <span className="sr-only">{t("stepDone")}</span> : null}
              </>
            );
            return (
              <li key={s}>
                {status.needsCompany && s !== "company" ? (
                  <span className="flex items-center gap-2 rounded-md border px-3 py-1.5 text-muted-foreground">
                    {label}
                  </span>
                ) : (
                  <Link
                    href={`/${slug}/setup?step=${s}`}
                    aria-current={current ? "step" : undefined}
                    className={`flex items-center gap-2 rounded-md border px-3 py-1.5 ${current ? "border-primary font-medium" : "bg-card hover:bg-muted"}`}
                  >
                    {label}
                  </Link>
                )}
              </li>
            );
          })}
        </ol>
      </nav>

      <Card>
        <CardHeader>
          <CardTitle>
            <h2>{t(`steps.${step}`)}</h2>
          </CardTitle>
          <CardDescription>{t(`stepDescriptions.${step}`)}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-6">
          {step === "company" ? (
            status.needsCompany || !company ? (
              <CompanyForm slug={slug} next="setup" />
            ) : (
              <p>
                {t("companyDone", { name: name(company) })}{" "}
                <Link
                  className="text-primary underline-offset-4 hover:underline"
                  href={`/${slug}/organization/${company.id}`}
                >
                  {t("editCompany")}
                </Link>
              </p>
            )
          ) : null}
          {step === "branches" && company ? (
            <BranchesStep ctx={ctx} t={t} slug={slug} companyId={company.id} ar={ar} />
          ) : null}
          {step === "departments" && company ? (
            <DepartmentsStep ctx={ctx} t={t} slug={slug} companyId={company.id} ar={ar} />
          ) : null}
          {step === "leave" && company ? (
            <LeaveStep ctx={ctx} t={t} slug={slug} companyId={company.id} ar={ar} />
          ) : null}
          {step === "holidays" && company ? (
            <HolidaysStep ctx={ctx} t={t} slug={slug} companyId={company.id} ar={ar} />
          ) : null}
          {step === "admins" ? <AdminsStep ctx={ctx} t={t} slug={slug} ar={ar} /> : null}
          {status.needsCompany ? null : (
            <div className="flex flex-wrap gap-2 border-t pt-4">
              <Button asChild>
                <Link href={nextHref}>{nextStep ? (status.done[step] ? t("continue") : t("skip")) : t("finish")}</Link>
              </Button>
            </div>
          )}
        </CardContent>
      </Card>
    </>
  );
}

type StepProps = {
  ctx: TenantContext;
  t: Awaited<ReturnType<typeof getTranslations<"setup">>>;
  slug: string;
  ar: boolean;
};

async function BranchesStep({ ctx, t, slug, companyId, ar }: StepProps & { companyId: string }) {
  const branches = await listBranches(appDb(), ctx, companyId);
  const calendars = await calendarOptions(appDb(), ctx, companyId);
  return (
    <>
      {branches.length > 0 ? (
        <ul className="flex flex-wrap gap-2" aria-label={t("added")}>
          {branches.map((b) => (
            <li key={b.id}>
              <Badge variant="success">{ar ? b.nameAr : b.nameEn}</Badge>
            </li>
          ))}
        </ul>
      ) : null}
      <SetupBranchForm
        slug={slug}
        companyId={companyId}
        calendars={calendars.map((c) => ({ value: c.id, label: ar ? c.nameAr : c.nameEn }))}
      />
    </>
  );
}

async function DepartmentsStep({ ctx, t, slug, companyId, ar }: StepProps & { companyId: string }) {
  const departments = treeOrder(await listDepartments(appDb(), ctx, companyId)).filter((d) => d.active);
  const label = (d: { nameAr: string; nameEn: string; code: string; depth: number }) =>
    `${"— ".repeat(d.depth)}${ar ? d.nameAr : d.nameEn} (${d.code})`;
  return (
    <>
      {departments.length > 0 ? (
        <ul className="flex flex-col gap-1" aria-label={t("added")}>
          {departments.map((d) => (
            <li key={d.id}>{label(d)}</li>
          ))}
        </ul>
      ) : null}
      <SetupDepartmentForm
        slug={slug}
        companyId={companyId}
        parents={departments.map((d) => ({ value: d.id, label: label(d) }))}
      />
    </>
  );
}

async function LeaveStep({ ctx, t, slug, companyId, ar }: StepProps & { companyId: string }) {
  const readable = LEAVE_CONFIG_READERS.some((c) => usable(ctx, c));
  const types = readable ? await listLeaveTypes(appDb(), ctx, { companyId }) : [];
  return (
    <>
      {types.length > 0 ? (
        <ul className="flex flex-wrap gap-2" aria-label={t("leaveTypes")}>
          {types.map((lt) => (
            <li key={lt.id}>
              <Badge variant={lt.active ? "success" : "neutral"}>
                {ar ? lt.nameAr : lt.nameEn}
                {lt.active ? null : ` · ${t("leaveInactive")}`}
              </Badge>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground">{t("leaveNone")}</p>
      )}
      <p className="text-muted-foreground">{t("leaveHint")}</p>
      {usable(ctx, "leave.type.manage") ? (
        <p>
          <Link
            className="text-primary underline-offset-4 hover:underline"
            href={`/${slug}/leave/types?companyId=${companyId}`}
          >
            {t("reviewLeave")}
          </Link>
        </p>
      ) : null}
    </>
  );
}

async function HolidaysStep({ ctx, t, slug, companyId, ar }: StepProps & { companyId: string }) {
  const { calendars } = await listCalendars(appDb(), ctx, companyId);
  const cal = calendars.find((c) => c.isDefault) ?? calendars[0];
  if (!cal) return null;
  const year = Number(localDate(ctx.now(), "Asia/Riyadh").slice(0, 4));
  const { holidays } = await getCalendar(appDb(), ctx, cal.id, year);
  return (
    <>
      <p>{t("holidaysFor", { calendar: ar ? cal.nameAr : cal.nameEn, year })}</p>
      {holidays.length > 0 ? (
        <ul className="flex flex-col gap-1">
          {holidays.map((h) => (
            <li key={h.id}>
              {ar ? h.nameAr : h.nameEn} · <bdi className="tabular">{h.dateFrom}</bdi>
              {h.dateTo !== h.dateFrom ? (
                <>
                  {" – "}
                  <bdi className="tabular">{h.dateTo}</bdi>
                </>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      <div>
        <HolidayPresetDialog slug={slug} calendarId={cal.id} year={year} />
      </div>
    </>
  );
}

async function AdminsStep({ ctx, t, slug, ar }: StepProps) {
  const roles = await listRoles(appDb(), ctx);
  const places = await scopeOptions(appDb(), ctx);
  const invitations = await listOpenInvitations(appDb(), ctx);
  const tm = await getTranslations("members");
  return (
    <>
      {invitations.length > 0 ? (
        <ul className="flex flex-col gap-1" aria-label={t("invited")}>
          {invitations.map((i) => (
            <li key={i.id}>
              <bdi>{i.email}</bdi>
            </li>
          ))}
        </ul>
      ) : null}
      <div>
        <InviteDialog
          slug={slug}
          roles={roles
            .filter((r) => !r.isOwnerRole || ctx.isOwner)
            .map((r) => ({ id: r.id, name: ar ? r.nameAr : r.nameEn, sensitiveOptIn: r.sensitiveOptIn }))}
          scopes={scopeChoices(places, ar, tm("scopes.tenant"))}
        />
      </div>
    </>
  );
}
