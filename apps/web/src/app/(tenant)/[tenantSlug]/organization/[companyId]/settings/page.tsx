import { Badge } from "@dmhr/ui/components/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@dmhr/ui/components/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import { SETTINGS_AREAS, SETTINGS_VERIFY, type SettingsArea } from "@dmhr/validation";
import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { can } from "@dmhr/permissions";
import { allows } from "@/server/context";
import { EmptyState } from "@/components/page-header";
import { enabledSettingsAreas, listSettingsVersions } from "@/server/dal/organization/settings";
import { appDb } from "@/server/db";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { deleteSettingsVersionAction } from "../../actions";
import { DeleteVersionButton } from "./delete-version";
import { SETTINGS_FIELDS } from "./settings-fields";
import { SettingsForm } from "./settings-form";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("organization.tabs"))("settings") };
}

/**
 * Company settings (MODULES B): one effective-dated document per area. An area shows only when
 * its module is in the plan; versions in effect are history and a change starts a new one.
 */
export default async function SettingsPage({
  params,
  searchParams,
}: PageProps<"/[tenantSlug]/organization/[companyId]/settings">) {
  const { tenantSlug, companyId } = await params;
  const { area: areaParam } = await searchParams;
  const ctx = await getTenantContext(tenantSlug);
  const t = await getTranslations("organization.settings");
  const areas = enabledSettingsAreas(ctx);
  if (areas.length === 0) return <EmptyState title={t("noAreas")} />;
  const area: SettingsArea =
    typeof areaParam === "string" &&
    (SETTINGS_AREAS as readonly string[]).includes(areaParam) &&
    areas.includes(areaParam as SettingsArea)
      ? (areaParam as SettingsArea)
      : areas[0]!;
  const { today, versions } = await pageRead(listSettingsVersions(appDb(), ctx, companyId, area));
  const current = versions.find((v) => v.current) ?? versions.at(-1);
  const base = `/${ctx.tenantSlug}/organization/${companyId}/settings`;
  const verify = SETTINGS_VERIFY[area];
  const manage = allows(ctx, "company.settings.manage") && can(ctx.access, "company.settings.manage", { companyId });

  return (
    <div className="flex flex-col gap-6">
      <nav aria-label={t("areasLabel")}>
        <ul className="flex flex-wrap gap-2">
          {areas.map((a) => (
            <li key={a}>
              <Link
                href={`${base}?area=${a}`}
                aria-current={a === area ? "page" : undefined}
                className={
                  a === area
                    ? "inline-flex h-9 items-center rounded-md bg-primary px-3 font-medium text-primary-foreground"
                    : "inline-flex h-9 items-center rounded-md border bg-card px-3 hover:bg-muted"
                }
              >
                {t(`areas.${a}`)}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <h2 className="text-h2 font-semibold">{t(`areas.${area}`)}</h2>
      {verify.length > 0 ? <p className="text-muted-foreground">{t("verifyNote")}</p> : null}

      <Card>
        <CardHeader>
          <CardTitle>
            <h3>{t("versionsTitle")}</h3>
          </CardTitle>
          <CardDescription>{t("versionsDescription")}</CardDescription>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("effectiveFrom")}</TableHead>
                <TableHead>{t("state")}</TableHead>
                <TableHead>{t("summary")}</TableHead>
                <TableHead>
                  <span className="sr-only">{t("actions")}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {versions.map((v) => (
                <TableRow key={v.id}>
                  <TableCell>
                    <bdi className="tabular">{v.effectiveFrom === "2000-01-01" ? t("fromStart") : v.effectiveFrom}</bdi>
                  </TableCell>
                  <TableCell>
                    {v.current ? (
                      <Badge variant="success">{t("current")}</Badge>
                    ) : v.future ? (
                      <Badge variant="info">{t("scheduled")}</Badge>
                    ) : (
                      <Badge variant="neutral">{t("past")}</Badge>
                    )}
                  </TableCell>
                  <TableCell className="max-w-xl text-caption text-muted-foreground">
                    {SETTINGS_FIELDS[area]
                      .map((spec) => `${t(`fields.${spec.key}`)}: ${display(t, spec.key, v.settings[spec.key])}`)
                      .join(" · ")}
                  </TableCell>
                  <TableCell className="text-end">
                    {manage && v.future ? (
                      <DeleteVersionButton
                        action={deleteSettingsVersionAction.bind(null, ctx.tenantSlug, v.id)}
                        date={v.effectiveFrom}
                      />
                    ) : null}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {manage ? (
        <Card>
          <CardHeader>
            <CardTitle>
              <h3>{t("newVersionTitle")}</h3>
            </CardTitle>
            <CardDescription>{t("newVersionDescription")}</CardDescription>
          </CardHeader>
          <CardContent>
            <SettingsForm
              key={`${area}-${versions.length}`}
              slug={ctx.tenantSlug}
              companyId={companyId}
              area={area}
              today={today}
              current={versions[0]?.settings ?? current?.settings ?? {}}
              verify={verify}
            />
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}

function display(t: Awaited<ReturnType<typeof getTranslations>>, key: string, value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "boolean") return value ? t("yes") : t("no");
  if (Array.isArray(value)) return value.map((v) => t(`options.${key}.${String(v)}`)).join(", ");
  if (typeof value === "string" && t.has(`options.${key}.${value}`)) return t(`options.${key}.${value}`);
  return String(value);
}
