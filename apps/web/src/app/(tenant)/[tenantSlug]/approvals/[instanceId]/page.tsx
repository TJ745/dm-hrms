import "@/server/dal/subjects";
import { Badge } from "@dmhr/ui/components/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@dmhr/ui/components/card";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { uuid } from "@dmhr/validation";
import { DateTime } from "@/components/dates";
import { PageHeader } from "@/components/page-header";
import { SubjectDetails } from "@/components/subject-details";
import { allows } from "@/server/context";
import { listMembers } from "@/server/dal/members";
import { getInstance } from "@/server/dal/workflow";
import { appDb } from "@/server/db";
import { getFormatter } from "@/server/format";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { cancelInstanceAction, decideTaskAction, reassignTaskAction, resubmitInstanceAction } from "../actions";
import { DecisionForm } from "../decision-form";
import { STATUS_VARIANT } from "../status";
import { subjectLabel } from "../subject";
import { AttachmentButtons } from "./attachment-buttons";
import { InstanceControls, ReassignForm } from "./instance-controls";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("approvals"))("detailTitle") };
}

/** One request's approval history (DESIGN_SYSTEM §6 approval timeline). */
export default async function InstancePage({ params }: PageProps<"/[tenantSlug]/approvals/[instanceId]">) {
  const { tenantSlug, instanceId } = await params;
  if (!uuid.safeParse(instanceId).success) notFound();
  const ctx = await getTenantContext(tenantSlug);
  const inst = await pageRead(getInstance(appDb(), ctx, instanceId));
  const t = await getTranslations("approvals");
  const tw = await getTranslations("workflow");
  const f = await getFormatter();
  const now = ctx.now();
  const slug = ctx.tenantSlug;
  const isAdmin = allows(ctx, "workflow.admin");
  const members =
    isAdmin && inst.openTasks.length > 0 && allows(ctx, "user.view")
      ? (await listMembers(appDb(), ctx))
          .filter((m) => m.status === "active")
          .map((m) => ({ id: m.membershipId, name: m.name }))
      : [];

  return (
    <>
      <Link className="text-primary underline-offset-4 hover:underline" href={`/${slug}/approvals`}>
        {t("back")}
      </Link>
      <PageHeader
        title={subjectLabel(tw, inst.subjectType)}
        description={t("requestedBy", { name: inst.requesterName })}
        actions={<Badge variant={STATUS_VARIANT[inst.status] ?? "neutral"}>{tw(`statuses.${inst.status}`)}</Badge>}
      />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Card>
          <CardHeader>
            <CardTitle>
              <h2>{t("timeline")}</h2>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <ol className="flex flex-col gap-4 border-s ps-4">
              {inst.timeline.map((a) => (
                <li key={a.id} className="relative flex flex-col gap-0.5">
                  <span aria-hidden className="absolute -start-[21px] top-1.5 size-2.5 rounded-full bg-primary" />
                  <span className="font-medium">
                    {tw(`actions.${a.action}`, { name: a.actorName ?? tw("system") })}
                    {a.onBehalfOfName ? ` ${tw("onBehalfOf", { name: a.onBehalfOfName })}` : ""}
                  </span>
                  <span className="text-caption text-muted-foreground">
                    <DateTime value={a.at} />
                  </span>
                  {a.comment ? (
                    <p className="mt-1 rounded-md bg-muted px-3 py-2 whitespace-pre-line">{a.comment}</p>
                  ) : null}
                </li>
              ))}
              {inst.openTasks.map((task) => (
                <li key={task.taskId} className="relative flex flex-col gap-0.5">
                  <span
                    aria-hidden
                    className="absolute -start-[21px] top-1.5 size-2.5 rounded-full border-2 border-warning bg-card"
                  />
                  <span className="font-medium">{t("waitingFor", { name: task.assigneeName })}</span>
                  {task.dueAt ? (
                    <span
                      className={
                        task.dueAt < now ? "text-caption font-medium text-danger" : "text-caption text-muted-foreground"
                      }
                    >
                      {task.dueAt < now
                        ? t("overdue", { when: f.relative(task.dueAt, now) })
                        : t("due", { when: f.relative(task.dueAt, now) })}
                    </span>
                  ) : null}
                </li>
              ))}
            </ol>
          </CardContent>
        </Card>

        <div className="flex flex-col gap-6">
          <Card>
            <CardHeader>
              <CardTitle>
                <h2>{t("details")}</h2>
              </CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2">
                <SubjectDetails details={inst.details} />
                <dt className="text-muted-foreground">{t("submitted")}</dt>
                <dd>
                  <DateTime value={inst.createdAt} />
                </dd>
                {inst.stepCount > 0 ? (
                  <>
                    <dt className="text-muted-foreground">{t("step")}</dt>
                    <dd className="tabular">
                      {t("stepOf", {
                        current: f.number(Math.min(inst.currentStep + 1, inst.stepCount)),
                        total: f.number(inst.stepCount),
                      })}
                    </dd>
                  </>
                ) : null}
                {inst.hasAttachment ? (
                  <>
                    <dt className="text-muted-foreground">{t("attachment.label")}</dt>
                    <dd>
                      <AttachmentButtons slug={slug} instanceId={inst.id} />
                    </dd>
                  </>
                ) : null}
                {inst.completedAt ? (
                  <>
                    <dt className="text-muted-foreground">{t("completed")}</dt>
                    <dd>
                      <DateTime value={inst.completedAt} />
                    </dd>
                  </>
                ) : null}
              </dl>
            </CardContent>
          </Card>

          {inst.myOpenTaskId ? (
            <Card>
              <CardHeader>
                <CardTitle>
                  <h2>{t("yourDecision")}</h2>
                </CardTitle>
              </CardHeader>
              <CardContent>
                <DecisionForm action={decideTaskAction.bind(null, slug)} taskId={inst.myOpenTaskId} />
              </CardContent>
            </Card>
          ) : null}

          {inst.isRequester && (inst.status === "pending" || inst.status === "changes_requested") ? (
            <InstanceControls
              instanceId={inst.id}
              canCancel={inst.status === "pending" || inst.status === "changes_requested"}
              canResubmit={inst.status === "changes_requested"}
              cancel={cancelInstanceAction.bind(null, slug)}
              resubmit={resubmitInstanceAction.bind(null, slug)}
            />
          ) : null}

          {isAdmin && members.length > 0
            ? inst.openTasks.map((task) => (
                <ReassignForm
                  key={task.taskId}
                  action={reassignTaskAction.bind(null, slug)}
                  taskId={task.taskId}
                  assigneeName={task.assigneeName}
                  members={members.filter((m) => m.id !== task.assigneeMembershipId)}
                />
              ))
            : null}
        </div>
      </div>
    </>
  );
}
