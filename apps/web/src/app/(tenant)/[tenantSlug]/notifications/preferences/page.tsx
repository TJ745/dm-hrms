import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/page-header";
import { myPreferences } from "@/server/dal/notification-preferences";
import { appDb } from "@/server/db";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { PreferenceToggle } from "./preference-toggle";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("notifications.preferences"))("title") };
}

/**
 * Notification preferences (MODULES P; D71, D72): email and push per category, in this
 * workspace. In-app notifications always arrive; security emails can't be turned off.
 */
export default async function PreferencesPage({ params }: PageProps<"/[tenantSlug]/notifications/preferences">) {
  const { tenantSlug } = await params;
  const ctx = await getTenantContext(tenantSlug);
  const rows = await pageRead(myPreferences(appDb(), ctx));
  const t = await getTranslations("notifications.preferences");
  const slug = ctx.tenantSlug;
  return (
    <>
      <PageHeader
        title={t("title")}
        description={t("description")}
        actions={
          <Link className="text-primary underline-offset-4 hover:underline" href={`/${slug}/notifications`}>
            {t("back")}
          </Link>
        }
      />
      <div className="overflow-x-auto rounded-lg border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("category")}</TableHead>
              <TableHead className="text-center">{t("inApp")}</TableHead>
              <TableHead className="text-center">{t("email")}</TableHead>
              <TableHead className="text-center">{t("push")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.category}>
                <TableCell>
                  <span className="font-medium">{t(`categories.${r.category}.name`)}</span>
                  <p className="text-caption text-muted-foreground">{t(`categories.${r.category}.hint`)}</p>
                </TableCell>
                <TableCell className="text-center text-muted-foreground">{t("always")}</TableCell>
                {(["email", "push"] as const).map((channel) => (
                  <TableCell key={channel} className="text-center">
                    <PreferenceToggle
                      slug={slug}
                      category={r.category}
                      channel={channel}
                      enabled={r.channels[channel].enabled}
                      mandatory={r.channels[channel].mandatory}
                      label={t("toggle", {
                        channel: t(channel),
                        category: t(`categories.${r.category}.name`),
                      })}
                    />
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <p className="text-caption text-muted-foreground">{t("pushNote")}</p>
    </>
  );
}
