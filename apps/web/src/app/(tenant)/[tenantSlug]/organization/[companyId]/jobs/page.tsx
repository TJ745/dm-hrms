import { Badge } from "@dmhr/ui/components/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@dmhr/ui/components/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import { can } from "@dmhr/permissions";
import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import type * as React from "react";
import { listDepartments, listJobs } from "@/server/dal/organization/structure";
import { allows } from "@/server/context";
import { appDb } from "@/server/db";
import { getFormatter } from "@/server/format";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { ActiveToggle } from "../../org-ui";
import { pathOf, treeOrder } from "../departments/tree";
import { GradeDialog, PositionDialog, SimpleOrgDialog } from "./job-controls";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("organization.tabs"))("jobs") };
}

/**
 * Jobs (MODULES C): designations, grades and categories belong to the company; positions sit
 * in departments, so department-scoped members manage those in their departments only.
 */
export default async function JobsPage({ params }: PageProps<"/[tenantSlug]/organization/[companyId]/jobs">) {
  const { tenantSlug, companyId } = await params;
  const ctx = await getTenantContext(tenantSlug);
  const jobs = await pageRead(listJobs(appDb(), ctx, companyId));
  const departments = await listDepartments(appDb(), ctx, companyId);
  const t = await getTranslations("organization");
  const ar = (await getLocale()) === "ar";
  const f = await getFormatter();
  const slug = ctx.tenantSlug;
  const name = (o: { nameAr: string; nameEn: string }) => (ar ? o.nameAr : o.nameEn);
  // D48: company-wide view shows the catalogue; controls need the manage permission there.
  const mayManage = allows(ctx, "org.structure.manage");
  const companyView = can(ctx.access, "org.structure.view", { companyId });
  const companyWide = mayManage && can(ctx.access, "org.structure.manage", { companyId });
  const manages = (departmentId: string) =>
    mayManage &&
    can(ctx.access, "org.structure.manage", { companyId, departmentPath: pathOf(departments, departmentId) });
  const label = (o: { nameAr: string; nameEn: string; code: string }) => `${name(o)} (${o.code})`;
  const deptOptions = treeOrder(departments)
    .filter((d) => d.active)
    .map((d) => ({ value: d.id, label: `${"— ".repeat(d.depth)}${label(d)}` }));
  const designationOptions = jobs.designations.filter((d) => d.active).map((d) => ({ value: d.id, label: label(d) }));
  const gradeOptions = jobs.grades.filter((g) => g.active).map((g) => ({ value: g.id, label: label(g) }));
  const byId = <T extends { id: string }>(rows: T[]) => new Map(rows.map((r) => [r.id, r]));
  const deptById = byId(departments);
  const titleById = byId(jobs.designations);
  const gradeById = byId(jobs.grades);
  const status = (active: boolean) => (
    <Badge variant={active ? "success" : "neutral"}>{active ? t("isActive") : t("inactive")}</Badge>
  );

  return (
    <div className="flex flex-col gap-6">
      <h2 className="text-h2 font-semibold">{t("tabs.jobs")}</h2>

      <Section
        title={t("position.title")}
        description={t("position.cardDescription")}
        action={
          mayManage && deptOptions.length > 0 && designationOptions.length > 0 ? (
            <PositionDialog
              slug={slug}
              companyId={companyId}
              departments={deptOptions}
              designations={designationOptions}
              grades={gradeOptions}
            />
          ) : null
        }
        empty={jobs.positions.length === 0 ? t("position.none") : null}
      >
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("fields.code")}</TableHead>
              <TableHead>{t("position.name")}</TableHead>
              <TableHead>{t("position.department")}</TableHead>
              <TableHead>{t("position.designation")}</TableHead>
              <TableHead>{t("position.grade")}</TableHead>
              <TableHead className="text-end">{t("position.headcount")}</TableHead>
              <TableHead>{t("status")}</TableHead>
              <TableHead>
                <span className="sr-only">{t("actions")}</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {jobs.positions.map((p) => {
              const dept = deptById.get(p.departmentId);
              const title = titleById.get(p.designationId);
              const grade = p.gradeId ? gradeById.get(p.gradeId) : null;
              return (
                <TableRow key={p.id}>
                  <TableCell>
                    <bdi>{p.code}</bdi>
                  </TableCell>
                  <TableCell>{name(p)}</TableCell>
                  <TableCell>{dept ? name(dept) : "—"}</TableCell>
                  <TableCell>{title ? name(title) : "—"}</TableCell>
                  <TableCell>{grade ? name(grade) : "—"}</TableCell>
                  <TableCell className="text-end tabular">{f.number(p.headcount)}</TableCell>
                  <TableCell>{status(p.active)}</TableCell>
                  <TableCell className="text-end">
                    {manages(p.departmentId) ? (
                      <div className="flex justify-end gap-1">
                        <PositionDialog
                          slug={slug}
                          companyId={companyId}
                          departments={deptOptions}
                          designations={designationOptions}
                          grades={gradeOptions}
                          position={p}
                        />
                        <ActiveToggle slug={slug} kind="position" id={p.id} active={p.active} name={name(p)} />
                      </div>
                    ) : null}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </Section>

      <Section
        title={t("designation.title")}
        description={t("designation.cardDescription")}
        action={companyWide ? <SimpleOrgDialog slug={slug} companyId={companyId} kind="designation" /> : null}
        empty={jobs.designations.length === 0 ? t("designation.none") : null}
      >
        <CodeNameTable
          rows={jobs.designations}
          name={name}
          status={status}
          labels={{ code: t("fields.code"), name: t("designation.name"), status: t("status"), actions: t("actions") }}
          actions={(d) =>
            companyWide ? (
              <>
                <SimpleOrgDialog slug={slug} companyId={companyId} kind="designation" item={d} />
                <ActiveToggle slug={slug} kind="designation" id={d.id} active={d.active} name={name(d)} />
              </>
            ) : null
          }
        />
      </Section>

      {companyView ? (
        <>
          <Section
            title={t("grade.title")}
            description={t("grade.cardDescription")}
            action={companyWide ? <GradeDialog slug={slug} companyId={companyId} /> : null}
            empty={jobs.grades.length === 0 ? t("grade.none") : null}
          >
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("fields.code")}</TableHead>
                  <TableHead>{t("grade.name")}</TableHead>
                  <TableHead className="text-end">{t("grade.rank")}</TableHead>
                  <TableHead>{t("grade.band")}</TableHead>
                  <TableHead>{t("status")}</TableHead>
                  <TableHead>
                    <span className="sr-only">{t("actions")}</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {jobs.grades.map((g) => (
                  <TableRow key={g.id}>
                    <TableCell>
                      <bdi>{g.code}</bdi>
                    </TableCell>
                    <TableCell>{name(g)}</TableCell>
                    <TableCell className="text-end tabular">{f.number(g.rank)}</TableCell>
                    <TableCell>
                      {g.salaryMin || g.salaryMax ? (
                        <bdi className="tabular">
                          {g.salaryMin ? f.money(g.salaryMin, g.currency) : "…"}
                          {" – "}
                          {g.salaryMax ? f.money(g.salaryMax, g.currency) : "…"}
                        </bdi>
                      ) : (
                        t("grade.noBand")
                      )}
                    </TableCell>
                    <TableCell>{status(g.active)}</TableCell>
                    <TableCell className="text-end">
                      {companyWide ? (
                        <div className="flex justify-end gap-1">
                          <GradeDialog slug={slug} companyId={companyId} grade={g} />
                          <ActiveToggle slug={slug} kind="grade" id={g.id} active={g.active} name={name(g)} />
                        </div>
                      ) : null}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Section>

          <Section
            title={t("category.title")}
            description={t("category.cardDescription")}
            action={companyWide ? <SimpleOrgDialog slug={slug} companyId={companyId} kind="category" /> : null}
            empty={jobs.categories.length === 0 ? t("category.none") : null}
          >
            <CodeNameTable
              rows={jobs.categories}
              name={name}
              status={status}
              labels={{ code: t("fields.code"), name: t("category.name"), status: t("status"), actions: t("actions") }}
              actions={(c) =>
                companyWide ? (
                  <>
                    <SimpleOrgDialog slug={slug} companyId={companyId} kind="category" item={c} />
                    <ActiveToggle slug={slug} kind="category" id={c.id} active={c.active} name={name(c)} />
                  </>
                ) : null
              }
            />
          </Section>
        </>
      ) : null}
    </div>
  );
}

function Section({
  title,
  description,
  action,
  empty,
  children,
}: {
  title: string;
  description: string;
  action: React.ReactNode;
  empty: string | null;
  children: React.ReactNode;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h3>{title}</h3>
        </CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {action ? <div>{action}</div> : null}
        {empty ? <p className="text-muted-foreground">{empty}</p> : <div className="overflow-x-auto">{children}</div>}
      </CardContent>
    </Card>
  );
}

type CodeNamed = { id: string; code: string; nameAr: string; nameEn: string; active: boolean };

function CodeNameTable({
  rows,
  name,
  status,
  labels,
  actions,
}: {
  rows: CodeNamed[];
  name: (o: CodeNamed) => string;
  status: (active: boolean) => React.ReactNode;
  labels: { code: string; name: string; status: string; actions: string };
  actions: (row: CodeNamed) => React.ReactNode;
}) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{labels.code}</TableHead>
          <TableHead>{labels.name}</TableHead>
          <TableHead>{labels.status}</TableHead>
          <TableHead>
            <span className="sr-only">{labels.actions}</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r) => (
          <TableRow key={r.id}>
            <TableCell>
              <bdi>{r.code}</bdi>
            </TableCell>
            <TableCell>{name(r)}</TableCell>
            <TableCell>{status(r.active)}</TableCell>
            <TableCell className="text-end">
              <div className="flex justify-end gap-1">{actions(r)}</div>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
