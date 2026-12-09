import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@dmhr/ui/components/card";
import { SETUP_STEPS } from "@dmhr/validation";
import { CheckIcon, CircleIcon } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/page-header";
import { unreadCount } from "@/server/dal/notifications";
import { canSetUp, setupStatus } from "@/server/dal/organization/setup";
import { countMyOpenTasks } from "@/server/dal/workflow";
import { appDb } from "@/server/db";
import { getFormatter } from "@/server/format";
import { getSession } from "@/server/session";
import { getTenantContext } from "@/server/tenant-context";
import { DismissChecklist } from "./setup/setup-forms";

/**
 * Home. Dashboards per role arrive with the modules that feed them (Phase 13). Owners land in
 * the setup wizard until the workspace has a company, then see the setup checklist (D42).
 */
export default async function TenantHome({ params }: PageProps<"/[tenantSlug]">) {
  const { tenantSlug } = await params;
  const ctx = await getTenantContext(tenantSlug);
  const session = (await getSession())!;
  const setup = canSetUp(ctx) && !ctx.restricted ? await setupStatus(appDb(), ctx) : null;
  if (setup?.needsCompany) redirect(`/${ctx.tenantSlug}/setup`);
  const showChecklist = setup && !setup.dismissed && SETUP_STEPS.some((s) => !setup.done[s]);
  const t = await getTranslations("home");
  const ts = await getTranslations("setup");
  const f = await getFormatter();
  const [tasks, unread] = await Promise.all([
    ctx.restricted ? Promise.resolve(0) : countMyOpenTasks(appDb(), ctx),
    unreadCount(appDb(), ctx),
  ]);
  const base = `/${ctx.tenantSlug}`;
  return (
    <>
      <PageHeader
        title={t("greeting", { name: session.user.name })}
        description={t("description", { workspace: ctx.tenantName })}
      />
      {showChecklist ? (
        <Card>
          <CardHeader>
            <CardTitle>
              <h2>{ts("checklistTitle")}</h2>
            </CardTitle>
            <CardDescription>{ts("checklistDescription")}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <ul className="flex flex-col gap-2">
              {SETUP_STEPS.map((s) => (
                <li key={s} className="flex items-center gap-2">
                  {setup.done[s] ? (
                    <CheckIcon className="size-4 text-success" aria-hidden />
                  ) : (
                    <CircleIcon className="size-4 text-muted-foreground" aria-hidden />
                  )}
                  <Link className="text-primary underline-offset-4 hover:underline" href={`${base}/setup?step=${s}`}>
                    {ts(`steps.${s}`)}
                  </Link>
                  <span className="sr-only">{setup.done[s] ? ts("stepDone") : ts("stepOpen")}</span>
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap gap-2">
              <Link className="text-primary underline-offset-4 hover:underline" href={`${base}/setup`}>
                {ts("resume")}
              </Link>
              <DismissChecklist slug={ctx.tenantSlug} dismissed={false} />
            </div>
          </CardContent>
        </Card>
      ) : null}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle>
              <h2>{t("approvalsTitle")}</h2>
            </CardTitle>
            <CardDescription>
              {tasks > 0 ? t("approvalsWaiting", { count: tasks }) : t("approvalsNone")}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <p className="text-display font-semibold tabular">{f.number(tasks)}</p>
            <Link className="text-primary underline-offset-4 hover:underline" href={`${base}/approvals`}>
              {t("openApprovals")}
            </Link>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>
              <h2>{t("notificationsTitle")}</h2>
            </CardTitle>
            <CardDescription>
              {unread > 0 ? t("notificationsUnread", { count: unread }) : t("notificationsNone")}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <p className="text-display font-semibold tabular">{f.number(unread)}</p>
            <Link className="text-primary underline-offset-4 hover:underline" href={`${base}/notifications`}>
              {t("openNotifications")}
            </Link>
          </CardContent>
        </Card>
      </div>
    </>
  );
}
