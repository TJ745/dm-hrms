import { Badge } from "@dmhr/ui/components/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@dmhr/ui/components/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { DateTime } from "@/components/dates";
import { PageHeader } from "@/components/page-header";
import { settings } from "@/server/dal/platform/console";
import { getPlatformContext, platformRead } from "@/server/dal/platform/context";
import { getFormatter } from "@/server/format";
import { MaintenanceForm, SellerForm, ZatcaOnboardForm } from "./settings-forms";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("platform.settings"))("title") };
}

/** Seller details, ZATCA e-invoicing units and the maintenance banner (D35, D40). */
export default async function SettingsPage() {
  const ctx = await getPlatformContext();
  const s = await platformRead(() => settings(ctx));
  const t = await getTranslations("platform.settings");
  const f = await getFormatter();
  return (
    <>
      <PageHeader title={t("title")} description={t("description")} />
      <Card>
        <CardHeader>
          <CardTitle>{t("seller.title")}</CardTitle>
          <CardDescription>{t("seller.description")}</CardDescription>
        </CardHeader>
        <CardContent>
          <SellerForm seller={s.seller} />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>{t("zatca.title")}</CardTitle>
          <CardDescription>{t("zatca.description")}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-6">
          {s.egs.length > 0 ? (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("zatca.unit")}</TableHead>
                  <TableHead>{t("zatca.environment")}</TableHead>
                  <TableHead>{t("zatca.status")}</TableHead>
                  <TableHead>{t("zatca.counter")}</TableHead>
                  <TableHead>{t("zatca.activated")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {s.egs.map((e) => (
                  <TableRow key={e.id}>
                    <TableCell>
                      <bdi className="font-mono text-caption">{e.commonName}</bdi>
                    </TableCell>
                    <TableCell>{t(`zatca.environments.${e.environment}`)}</TableCell>
                    <TableCell>
                      <Badge variant={e.status === "active" ? "success" : "neutral"}>
                        {t(`zatca.statuses.${e.status}`)}
                      </Badge>
                    </TableCell>
                    <TableCell className="tabular">{f.number(e.icv)}</TableCell>
                    <TableCell>{e.activatedAt ? <DateTime value={e.activatedAt} /> : "—"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          ) : (
            <p className="text-muted-foreground">{t("zatca.none")}</p>
          )}
          <div className="max-w-md">
            <ZatcaOnboardForm />
          </div>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>{t("maintenance.title")}</CardTitle>
          <CardDescription>{t("maintenance.description")}</CardDescription>
        </CardHeader>
        <CardContent className="max-w-xl">
          <MaintenanceForm value={s.maintenance} />
        </CardContent>
      </Card>
    </>
  );
}
