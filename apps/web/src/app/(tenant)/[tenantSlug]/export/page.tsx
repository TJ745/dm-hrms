import { Button } from "@dmhr/ui/components/button";
import { Card, CardAction, CardDescription, CardHeader, CardTitle } from "@dmhr/ui/components/card";
import { DownloadIcon } from "lucide-react";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { EmptyState, PageHeader } from "@/components/page-header";
import { EXPORT_MAX_ROWS, exportableDatasets } from "@/server/dal/export";
import { getFormatter } from "@/server/format";
import { getTenantContext, pageRead } from "@/server/tenant-context";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("export"))("title") };
}

/** Download workspace data as Excel (MODULES A). Open to cancelled workspaces for 90 days (Q12). */
export default async function ExportPage({ params }: PageProps<"/[tenantSlug]/export">) {
  const { tenantSlug } = await params;
  const ctx = await getTenantContext(tenantSlug);
  const datasets = await pageRead(Promise.resolve().then(() => exportableDatasets(ctx)));
  const t = await getTranslations("export");
  const f = await getFormatter();
  return (
    <>
      <PageHeader title={t("title")} description={t("description", { max: f.number(EXPORT_MAX_ROWS) })} />
      {datasets.length === 0 ? (
        <EmptyState title={t("empty")} />
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {datasets.map((code) => (
            <Card key={code} size="sm">
              <CardHeader>
                <CardTitle>{t(`datasets.${code}.title`)}</CardTitle>
                <CardDescription>{t(`datasets.${code}.body`)}</CardDescription>
                <CardAction>
                  <Button asChild variant="outline" size="sm">
                    <a href={`/${ctx.tenantSlug}/export/${code}`} download>
                      <DownloadIcon aria-hidden />
                      {t("download")}
                    </a>
                  </Button>
                </CardAction>
              </CardHeader>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
