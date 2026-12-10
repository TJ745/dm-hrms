import { Badge } from "@dmhr/ui/components/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import { uuid } from "@dmhr/validation";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { ConfirmAction } from "@/components/confirm-action";
import { Day } from "@/components/dates";
import { allows } from "@/server/context";
import { todayOf } from "@/server/dal/employees/access";
import { getLeavePolicy, policyTargetOptions } from "@/server/dal/leave/policies";
import { appDb } from "@/server/db";
import { getFormatter } from "@/server/format";
import { DomainError } from "@/server/result";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { deletePolicyVersionAction, endAssignmentAction } from "../../actions";
import { AddVersionDialog, AssignPolicyDialog, EditPolicyDialog } from "../../leave-forms";
import { leaveTabs } from "../../tabs";
import { StepsText } from "../steps-text";

function outOfReach(error: unknown): null {
  if (error instanceof DomainError && (error.code === "NOT_FOUND" || error.code === "FORBIDDEN")) return null;
  throw error;
}

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("leave"))("policies.title") };
}

/** One policy: its dated versions (never changed once in effect) and who it applies to. */
export default async function LeavePolicyPage({ params }: PageProps<"/[tenantSlug]/leave/policies/[policyId]">) {
  const { tenantSlug, policyId } = await params;
  if (!uuid.safeParse(policyId).success) notFound();
  const ctx = await getTenantContext(tenantSlug);
  if (!leaveTabs(ctx).policies) notFound();
  const db = appDb();
  const policy = await pageRead(getLeavePolicy(db, ctx, policyId));
  const canManage = allows(ctx, "leave.policy.manage");
  // Assigning needs leave.policy.manage at this policy's company; without it the button is left out.
  const targets = canManage ? await policyTargetOptions(db, ctx, policyId).catch(outOfReach) : null;
  const t = await getTranslations("leave.policies");
  const ar = (await getLocale()) === "ar";
  const f = await getFormatter();
  const slug = ctx.tenantSlug;
  const today = todayOf(ctx);
  const opt = (rows: { id: string; nameAr: string; nameEn: string }[]) =>
    rows.map((r) => ({ value: r.id, label: ar ? r.nameAr : r.nameEn }));
  const current = policy.versions.find((v) => v.inEffect) ?? policy.versions[0];
  return (
    <>
      <Link
        className="text-primary underline-offset-4 hover:underline"
        href={`/${slug}/leave/policies?companyId=${policy.companyId}`}
      >
        {t("back")}
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h2 className="text-h2 font-semibold">{ar ? policy.nameAr : policy.nameEn}</h2>
          <p className="flex flex-wrap items-center gap-2 text-muted-foreground">
            <bdi className="font-mono">{policy.code}</bdi>
            <span>{ar ? policy.leaveTypeNameAr : policy.leaveTypeNameEn}</span>
            <Badge variant={policy.active ? "success" : "neutral"}>{policy.active ? t("active") : t("inactive")}</Badge>
          </p>
        </div>
        {canManage ? <EditPolicyDialog slug={slug} policy={policy} /> : null}
      </div>

      <section aria-labelledby="versions-h" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id="versions-h" className="text-h3 font-semibold">
            {t("versions")}
          </h3>
          {canManage ? <AddVersionDialog slug={slug} policyId={policy.id} defaults={current} today={today} /> : null}
        </div>
        <div className="overflow-x-auto rounded-lg border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("effectiveFrom")}</TableHead>
                <TableHead>{t("accrualMethod")}</TableHead>
                <TableHead>{t("steps")}</TableHead>
                <TableHead>{t("carry")}</TableHead>
                <TableHead>{t("status")}</TableHead>
                {canManage ? (
                  <TableHead>
                    <span className="sr-only">{t("actions")}</span>
                  </TableHead>
                ) : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {policy.versions.map((v) => (
                <TableRow key={v.id} className="align-top">
                  <TableCell className="whitespace-nowrap">
                    <Day value={v.effectiveFrom} />
                  </TableCell>
                  <TableCell>{t(`accrualMethods.${v.accrualMethod}`)}</TableCell>
                  <TableCell>
                    <StepsText steps={v.steps} />
                  </TableCell>
                  <TableCell>
                    <ul className="flex flex-col gap-0.5">
                      <li>
                        {v.carryForwardCap === null
                          ? t("carryAll")
                          : t("carryCap", { days: f.number(v.carryForwardCap) })}
                      </li>
                      {v.carryExpiryMonths ? (
                        <li>{t("carryExpiry", { months: f.number(v.carryExpiryMonths) })}</li>
                      ) : null}
                      <li>{t(`excessActions.${v.excessAction}`)}</li>
                      {v.encashmentAllowed ? <li>{t("encashmentAllowed")}</li> : null}
                    </ul>
                  </TableCell>
                  <TableCell>
                    {v.inEffect ? (
                      <Badge variant="success">{t("inEffect")}</Badge>
                    ) : v.future ? (
                      <Badge variant="info">{t("future")}</Badge>
                    ) : (
                      <Badge variant="neutral">{t("past")}</Badge>
                    )}
                  </TableCell>
                  {canManage ? (
                    <TableCell className="text-end">
                      {v.future && policy.versions.length > 1 ? (
                        <ConfirmAction
                          action={deletePolicyVersionAction.bind(null, slug, v.id)}
                          trigger={t("withdrawVersion")}
                          title={t("withdrawVersionTitle")}
                          body={t("withdrawVersionBody")}
                          confirm={t("withdrawVersion")}
                          pending={t("saving")}
                          done={t("versionWithdrawn")}
                          destructive
                        />
                      ) : null}
                    </TableCell>
                  ) : null}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </section>

      <section aria-labelledby="assign-h" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id="assign-h" className="text-h3 font-semibold">
            {t("assignments")}
          </h3>
          {canManage && targets && policy.active ? (
            <AssignPolicyDialog
              slug={slug}
              policyId={policy.id}
              today={today}
              targets={{
                branch: opt(targets.branch),
                grade: opt(targets.grade),
                category: opt(targets.category),
                employee: opt(targets.employee),
              }}
            />
          ) : null}
        </div>
        <p className="text-muted-foreground">{t("assignmentsHint")}</p>
        {policy.assignments.length === 0 ? (
          <p className="text-muted-foreground">{t("noAssignments")}</p>
        ) : (
          <div className="overflow-x-auto rounded-lg border bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("targetType")}</TableHead>
                  <TableHead>{t("target")}</TableHead>
                  <TableHead>{t("priority")}</TableHead>
                  <TableHead>{t("effectiveFrom")}</TableHead>
                  <TableHead>{t("effectiveTo")}</TableHead>
                  {canManage ? (
                    <TableHead>
                      <span className="sr-only">{t("actions")}</span>
                    </TableHead>
                  ) : null}
                </TableRow>
              </TableHeader>
              <TableBody>
                {policy.assignments.map((a) => {
                  const ended = a.effectiveTo !== null && a.effectiveTo <= today;
                  return (
                    <TableRow key={a.id}>
                      <TableCell>{t(`targets.${a.targetType}`)}</TableCell>
                      <TableCell>{ar ? a.targetNameAr : a.targetNameEn}</TableCell>
                      <TableCell className="tabular">{f.number(a.priority)}</TableCell>
                      <TableCell className="whitespace-nowrap">
                        <Day value={a.effectiveFrom} />
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        {a.effectiveTo ? <Day value={a.effectiveTo} /> : t("openEnded")}
                      </TableCell>
                      {canManage ? (
                        <TableCell className="text-end">
                          {ended ? null : (
                            <ConfirmAction
                              action={endAssignmentAction.bind(null, slug, a.id)}
                              trigger={a.started ? t("endAssignment") : t("withdrawAssignment")}
                              title={a.started ? t("endAssignmentTitle") : t("withdrawAssignmentTitle")}
                              body={a.started ? t("endAssignmentBody") : t("withdrawAssignmentBody")}
                              confirm={a.started ? t("endAssignment") : t("withdrawAssignment")}
                              pending={t("saving")}
                              done={a.started ? t("assignmentEnded") : t("assignmentWithdrawn")}
                              destructive
                            />
                          )}
                        </TableCell>
                      ) : null}
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </section>
    </>
  );
}
