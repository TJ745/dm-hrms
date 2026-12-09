import { Badge } from "@dmhr/ui/components/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@dmhr/ui/components/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { uuid } from "@dmhr/validation";
import { DateTime } from "@/components/dates";
import { can } from "@dmhr/permissions";
import { allows } from "@/server/context";
import { employeeChoices } from "@/server/dal/employees/employees";
import { orgHeads } from "@/server/dal/employees/lifecycle";
import { getBranch } from "@/server/dal/organization/branches";
import { calendarOptions } from "@/server/dal/organization/options";
import { appDb } from "@/server/db";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { BranchDialog } from "../../../branch-dialog";
import { HeadDialog } from "../../../head-dialog";
import { ActiveToggle } from "../../../org-ui";
import { GeofenceDialog, PairKioskButton, QrStationDialog, UnpairKioskButton } from "./branch-controls";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("organization.branch"))("detailTitle") };
}

/** One branch (MODULES B): its details, geofences (branch.manage) and QR stations (kiosk.manage). */
export default async function BranchPage({
  params,
}: PageProps<"/[tenantSlug]/organization/[companyId]/branches/[branchId]">) {
  const { tenantSlug, companyId, branchId } = await params;
  if (!uuid.safeParse(branchId).success) notFound();
  const ctx = await getTenantContext(tenantSlug);
  const branch = await pageRead(getBranch(appDb(), ctx, branchId));
  if (branch.companyId !== companyId) notFound();
  const t = await getTranslations("organization");
  const ar = (await getLocale()) === "ar";
  const slug = ctx.tenantSlug;
  const target = { companyId: branch.companyId, branchId: branch.id };
  const manageBranch = allows(ctx, "branch.manage") && can(ctx.access, "branch.manage", target);
  const manageKiosks = allows(ctx, "kiosk.manage") && can(ctx.access, "kiosk.manage", target);
  const calendars = manageBranch ? await calendarOptions(appDb(), ctx, companyId) : [];
  const [heads, people] = await pageRead(
    Promise.all([
      orgHeads(appDb(), ctx, companyId),
      manageBranch ? employeeChoices(appDb(), ctx, ["branch.manage"]) : Promise.resolve([]),
    ]),
  );
  const manager = heads.branches[branch.id];
  const name = ar ? branch.nameAr : branch.nameEn;

  return (
    <div className="flex flex-col gap-6">
      <Link
        className="text-primary underline-offset-4 hover:underline"
        href={`/${slug}/organization/${companyId}/branches`}
      >
        {t("branch.back")}
      </Link>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-h2 font-semibold">{name}</h2>
          <bdi className="text-muted-foreground">{branch.code}</bdi>
          {branch.active ? null : <Badge variant="neutral">{t("inactive")}</Badge>}
        </div>
        {manageBranch ? (
          <div className="flex flex-wrap gap-2">
            <BranchDialog
              slug={slug}
              companyId={companyId}
              calendars={calendars.map((c) => ({ value: c.id, label: ar ? c.nameAr : c.nameEn }))}
              branch={{ ...branch, branchId: branch.id }}
            />
            <ActiveToggle slug={slug} kind="branch" id={branch.id} active={branch.active} name={name} />
          </div>
        ) : null}
      </div>
      <p className="text-muted-foreground">
        {t("branch.timezoneIs", { zone: branch.timezone ?? branch.companyTimezone })}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <p>
          {manager
            ? t("heads.branch.shown", { name: `${ar ? manager.nameAr : manager.nameEn} (${manager.number})` })
            : t("heads.branch.empty")}
        </p>
        {manageBranch && branch.active ? (
          <HeadDialog
            slug={slug}
            kind="branch"
            id={branch.id}
            name={name}
            currentId={manager?.id ?? null}
            choices={people
              .filter((p) => p.companyId === companyId)
              .map((p) => ({ value: p.id, label: `${ar ? p.nameAr : p.nameEn} (${p.number})` }))}
          />
        ) : null}
      </div>

      <Card>
        <CardHeader>
          <CardTitle>
            <h3>{t("geofence.title")}</h3>
          </CardTitle>
          <CardDescription>{t("geofence.cardDescription")}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {manageBranch ? (
            <div>
              <GeofenceDialog slug={slug} branchId={branch.id} />
            </div>
          ) : null}
          {branch.geofences.length === 0 ? (
            <p className="text-muted-foreground">{t("geofence.none")}</p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("geofence.name")}</TableHead>
                    <TableHead>{t("geofence.centre")}</TableHead>
                    <TableHead className="text-end">{t("geofence.radius")}</TableHead>
                    <TableHead className="text-end">{t("geofence.accuracy")}</TableHead>
                    <TableHead>{t("status")}</TableHead>
                    <TableHead>
                      <span className="sr-only">{t("actions")}</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {branch.geofences.map((g) => (
                    <TableRow key={g.id}>
                      <TableCell>{g.name}</TableCell>
                      <TableCell>
                        <bdi className="tabular">
                          {g.latitude}, {g.longitude}
                        </bdi>
                      </TableCell>
                      <TableCell className="text-end tabular">{t("geofence.metres", { m: g.radiusM })}</TableCell>
                      <TableCell className="text-end tabular">
                        {t("geofence.metres", { m: g.accuracyAllowanceM })}
                      </TableCell>
                      <TableCell>
                        <Badge variant={g.active ? "success" : "neutral"}>
                          {g.active ? t("isActive") : t("inactive")}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-end">
                        {manageBranch ? (
                          <div className="flex justify-end gap-1">
                            <GeofenceDialog slug={slug} branchId={branch.id} geofence={g} />
                            <ActiveToggle slug={slug} kind="geofence" id={g.id} active={g.active} name={g.name} />
                          </div>
                        ) : null}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>
            <h3>{t("kiosk.title")}</h3>
          </CardTitle>
          <CardDescription>{t("kiosk.cardDescription")}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {manageKiosks && branch.active ? (
            <div>
              <QrStationDialog slug={slug} branchId={branch.id} />
            </div>
          ) : null}
          {branch.qrStations.length === 0 ? (
            <p className="text-muted-foreground">{t("kiosk.none")}</p>
          ) : (
            <ul className="flex flex-col divide-y rounded-lg border">
              {branch.qrStations.map((q) => (
                <li key={q.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <span className="flex flex-col gap-0.5">
                    <span className="font-medium">{q.name}</span>
                    <span className="text-caption text-muted-foreground">
                      {t("kiosk.rotatesEvery", { seconds: q.rotationSeconds })}
                      {" · "}
                      {q.paired && q.pairedAt ? (
                        <>
                          {t("kiosk.pairedOn")} <DateTime value={q.pairedAt} />
                        </>
                      ) : (
                        t("kiosk.notPaired")
                      )}
                    </span>
                  </span>
                  <span className="flex flex-wrap items-center gap-1">
                    {q.active ? null : <Badge variant="neutral">{t("inactive")}</Badge>}
                    {manageKiosks ? (
                      <>
                        {q.active && branch.active ? (
                          <PairKioskButton slug={slug} stationId={q.id} paired={q.paired} />
                        ) : null}
                        {q.paired ? <UnpairKioskButton slug={slug} stationId={q.id} name={q.name} /> : null}
                        <QrStationDialog slug={slug} branchId={branch.id} station={q} />
                        <ActiveToggle slug={slug} kind="qrStation" id={q.id} active={q.active} name={q.name} />
                      </>
                    ) : null}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
