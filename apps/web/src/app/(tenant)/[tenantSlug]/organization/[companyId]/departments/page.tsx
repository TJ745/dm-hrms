import { Badge } from "@dmhr/ui/components/badge";
import { can } from "@dmhr/permissions";
import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import { EmptyState } from "@/components/page-header";
import { listDepartments } from "@/server/dal/organization/structure";
import { appDb } from "@/server/db";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { ActiveToggle } from "../../org-ui";
import { DepartmentDialog, TeamDialog } from "./department-controls";
import { subtreeOf, treeOrder } from "./tree";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("organization.tabs"))("departments") };
}

/** Departments and teams (MODULES C) as an indented tree, within the member's reach. */
export default async function DepartmentsPage({
  params,
}: PageProps<"/[tenantSlug]/organization/[companyId]/departments">) {
  const { tenantSlug, companyId } = await params;
  const ctx = await getTenantContext(tenantSlug);
  const departments = await pageRead(listDepartments(appDb(), ctx, companyId));
  const t = await getTranslations("organization");
  const ar = (await getLocale()) === "ar";
  const slug = ctx.tenantSlug;
  const name = (o: { nameAr: string; nameEn: string }) => (ar ? o.nameAr : o.nameEn);
  const ordered = treeOrder(departments);
  const active = ordered.filter((d) => d.active);
  const parentOptions = (exclude?: Set<string>) =>
    active
      .filter((d) => !exclude?.has(d.id))
      .map((d) => ({ value: d.id, label: `${"— ".repeat(d.depth)}${name(d)} (${d.code})` }));
  const companyWide = can(ctx.access, "org.structure.manage", { companyId });

  return (
    <section aria-labelledby="departments-h" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="departments-h" className="text-h2 font-semibold">
          {t("tabs.departments")}
        </h2>
        {companyWide ? <DepartmentDialog slug={slug} companyId={companyId} parents={parentOptions()} /> : null}
      </div>
      {ordered.length === 0 ? (
        <EmptyState title={t("department.emptyTitle")} body={t("department.emptyBody")} />
      ) : (
        <ul className="flex flex-col divide-y rounded-lg border bg-card">
          {ordered.map((d) => (
            <li
              key={d.id}
              className="flex flex-col gap-2 px-4 py-3"
              style={{ paddingInlineStart: `${1 + d.depth * 1.5}rem` }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{name(d)}</span>
                  <bdi className="text-caption text-muted-foreground">{d.code}</bdi>
                  {d.active ? null : <Badge variant="neutral">{t("inactive")}</Badge>}
                  {d.positionCount > 0 ? (
                    <Badge variant="info">{t("department.positions", { count: d.positionCount })}</Badge>
                  ) : null}
                </span>
                <span className="flex flex-wrap items-center gap-1">
                  {d.active ? (
                    <DepartmentDialog
                      slug={slug}
                      companyId={companyId}
                      parents={parentOptions()}
                      parentId={d.id}
                      triggerLabel={t("department.addSub")}
                    />
                  ) : null}
                  <DepartmentDialog
                    slug={slug}
                    companyId={companyId}
                    parents={parentOptions(subtreeOf(departments, d.id))}
                    department={{ ...d, departmentId: d.id }}
                  />
                  {d.active ? <TeamDialog slug={slug} departmentId={d.id} /> : null}
                  <ActiveToggle slug={slug} kind="department" id={d.id} active={d.active} name={name(d)} />
                </span>
              </div>
              {d.teams.length > 0 ? (
                <ul className="flex flex-col gap-1 ps-4" aria-label={t("team.listLabel", { name: name(d) })}>
                  {d.teams.map((team) => (
                    <li
                      key={team.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted/50 px-3 py-1.5"
                    >
                      <span className="flex items-center gap-2">
                        <span>{name(team)}</span>
                        {team.active ? null : <Badge variant="neutral">{t("inactive")}</Badge>}
                      </span>
                      <span className="flex items-center gap-1">
                        <TeamDialog slug={slug} departmentId={d.id} team={team} />
                        <ActiveToggle slug={slug} kind="team" id={team.id} active={team.active} name={name(team)} />
                      </span>
                    </li>
                  ))}
                </ul>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
