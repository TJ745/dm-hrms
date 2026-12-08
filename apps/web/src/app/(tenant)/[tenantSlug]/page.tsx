import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@dmhr/ui/components/card";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/page-header";
import { unreadCount } from "@/server/dal/notifications";
import { countMyOpenTasks } from "@/server/dal/workflow";
import { appDb } from "@/server/db";
import { getFormatter } from "@/server/format";
import { getSession } from "@/server/session";
import { getTenantContext } from "@/server/tenant-context";

/** Home. Dashboards per role arrive with the modules that feed them (Phase 13). */
export default async function TenantHome({ params }: PageProps<"/[tenantSlug]">) {
  const { tenantSlug } = await params;
  const ctx = await getTenantContext(tenantSlug);
  const session = (await getSession())!;
  const t = await getTranslations("home");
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
