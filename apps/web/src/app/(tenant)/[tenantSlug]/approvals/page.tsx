import "@/server/dal/subjects";
import { Badge } from "@dmhr/ui/components/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@dmhr/ui/components/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { DateTime } from "@/components/dates";
import { EmptyState, PageHeader } from "@/components/page-header";
import { listMyOpenTasks, listMyRequests } from "@/server/dal/workflow";
import { appDb } from "@/server/db";
import { getFormatter } from "@/server/format";
import { allows } from "@/server/context";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { BULK_APPROVABLE_SUBJECTS } from "@dmhr/validation";
import { decideTaskAction } from "./actions";
import { BulkApprove } from "./bulk-approve";
import { DecisionForm } from "./decision-form";
import { STATUS_VARIANT } from "./status";
import { subjectLabel } from "./subject";
import { ApprovalTabs } from "./tabs";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("approvals"))("title") };
}

/** Approvals inbox and the member's own requests (MODULES O, DESIGN_SYSTEM §8). */
export default async function ApprovalsPage({ params, searchParams }: PageProps<"/[tenantSlug]/approvals">) {
  const { tenantSlug } = await params;
  const tab = (await searchParams).tab === "requests" ? "requests" : "inbox";
  const ctx = await getTenantContext(tenantSlug);
  const t = await getTranslations("approvals");
  const tw = await getTranslations("workflow");
  const f = await getFormatter();
  const base = `/${ctx.tenantSlug}/approvals`;
  const now = ctx.now();

  const tabs = (
    <ApprovalTabs
      slug={ctx.tenantSlug}
      current={tab}
      delegations={allows(ctx, "self.delegation.manage") || allows(ctx, "workflow.admin")}
    />
  );

  if (tab === "requests") {
    const requests = await pageRead(listMyRequests(appDb(), ctx));
    return (
      <>
        <PageHeader title={t("title")} description={t("description")} />
        {tabs}
        {requests.length === 0 ? (
          <EmptyState title={t("noRequests")} />
        ) : (
          <div className="overflow-x-auto rounded-lg border bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("request")}</TableHead>
                  <TableHead>{t("status")}</TableHead>
                  <TableHead>{t("submitted")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {requests.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell>
                      <Link
                        className="font-medium text-primary underline-offset-4 hover:underline"
                        href={`${base}/${r.id}`}
                      >
                        {subjectLabel(tw, r.subjectType)}
                      </Link>
                    </TableCell>
                    <TableCell>
                      <Badge variant={STATUS_VARIANT[r.status] ?? "neutral"}>{tw(`statuses.${r.status}`)}</Badge>
                    </TableCell>
                    <TableCell>
                      <DateTime value={r.createdAt} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </>
    );
  }

  const tasks = await pageRead(listMyOpenTasks(appDb(), ctx));
  const bulk = tasks.filter((x) => (BULK_APPROVABLE_SUBJECTS as readonly string[]).includes(x.subjectType));
  return (
    <>
      <PageHeader title={t("title")} description={t("description")} />
      {tabs}
      {bulk.length > 1 ? (
        <BulkApprove
          slug={ctx.tenantSlug}
          tasks={bulk.map((x) => ({
            taskId: x.taskId,
            label: `${subjectLabel(tw, x.subjectType)} · ${x.requesterName}`,
          }))}
        />
      ) : null}
      {tasks.length === 0 ? (
        <EmptyState title={t("allCaughtUp")} />
      ) : (
        <ul className="grid gap-4 xl:grid-cols-2">
          {tasks.map((task) => {
            const overdue = task.dueAt && task.dueAt < now;
            return (
              <li key={task.taskId}>
                <Card>
                  <CardHeader>
                    <CardTitle>
                      <h2>
                        <Link
                          className="text-primary underline-offset-4 hover:underline"
                          href={`${base}/${task.instanceId}`}
                        >
                          {subjectLabel(tw, task.subjectType)}
                        </Link>
                      </h2>
                    </CardTitle>
                    <CardDescription>
                      {t("from", { name: task.requesterName })} ·{" "}
                      {t("received", { when: f.relative(task.createdAt, now) })}
                    </CardDescription>
                    {task.onBehalfOfName || task.escalationLevel > 0 ? (
                      <div className="flex flex-wrap gap-2">
                        {task.onBehalfOfName ? (
                          <Badge variant="info">{t("onBehalfOf", { name: task.onBehalfOfName })}</Badge>
                        ) : null}
                        {task.escalationLevel > 0 ? <Badge variant="warning">{t("escalated")}</Badge> : null}
                      </div>
                    ) : null}
                  </CardHeader>
                  <CardContent className="flex flex-col gap-3">
                    {task.dueAt ? (
                      <p className={overdue ? "font-medium text-danger" : "text-muted-foreground"}>
                        {overdue
                          ? t("overdue", { when: f.relative(task.dueAt, now) })
                          : t("due", { when: f.relative(task.dueAt, now) })}
                      </p>
                    ) : null}
                    <DecisionForm action={decideTaskAction.bind(null, ctx.tenantSlug)} taskId={task.taskId} compact />
                  </CardContent>
                </Card>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
