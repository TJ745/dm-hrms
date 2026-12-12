import "@/server/dal/subjects";
import { Badge } from "@dmhr/ui/components/badge";
import { Button } from "@dmhr/ui/components/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import { WORKFLOW_SUBJECT_TYPES } from "@dmhr/workflows";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/page-header";
import { allows } from "@/server/context";
import { listDefinitions } from "@/server/dal/workflow-designer";
import { appDb } from "@/server/db";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { subjectLabel } from "../approvals/subject";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("workflows"))("title") };
}

/** Approval flows per request type (MODULES O designer, Phase 14). */
export default async function WorkflowsPage({ params }: PageProps<"/[tenantSlug]/workflows">) {
  const { tenantSlug } = await params;
  const ctx = await getTenantContext(tenantSlug);
  if (!allows(ctx, "workflow.definition.manage")) notFound();
  const rows = await pageRead(listDefinitions(appDb(), ctx));
  const t = await getTranslations("workflows");
  const tw = await getTranslations("workflow");
  const ar = (await getLocale()) === "ar";
  const slug = ctx.tenantSlug;
  return (
    <>
      <PageHeader title={t("title")} description={t("description")} />
      <div className="flex flex-col gap-6">
        {WORKFLOW_SUBJECT_TYPES.map((type) => {
          const defs = rows.filter((r) => r.subjectType === type);
          const label = subjectLabel(tw, type);
          return (
            <section key={type} aria-labelledby={`wf-${type}`} className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 id={`wf-${type}`} className="text-h3 font-semibold">
                  {label}
                </h2>
                <Button asChild variant="outline" size="sm">
                  <Link href={`/${slug}/workflows/new?subject=${type}`}>{t("add", { subject: label })}</Link>
                </Button>
              </div>
              {defs.length === 0 ? (
                <p className="text-muted-foreground">{t("preset")}</p>
              ) : (
                <div className="overflow-x-auto rounded-lg border bg-card">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{t("name")}</TableHead>
                        <TableHead>{t("company")}</TableHead>
                        <TableHead>{t("applies")}</TableHead>
                        <TableHead>{t("priority")}</TableHead>
                        <TableHead>{t("stepCount")}</TableHead>
                        <TableHead>{t("version")}</TableHead>
                        <TableHead>{t("status")}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {defs.map((d) => (
                        <TableRow key={d.id}>
                          <TableCell>
                            <Link
                              className="font-medium text-primary underline-offset-4 hover:underline"
                              href={`/${slug}/workflows/${d.id}`}
                            >
                              {ar ? d.nameAr : d.nameEn}
                            </Link>
                          </TableCell>
                          <TableCell>
                            {d.companyId ? ((ar ? d.companyNameAr : d.companyNameEn) ?? "—") : t("allCompanies")}
                          </TableCell>
                          <TableCell>{d.hasCondition ? t("whenRules") : t("always")}</TableCell>
                          <TableCell>{d.priority}</TableCell>
                          <TableCell>{d.stepCount}</TableCell>
                          <TableCell>{d.version}</TableCell>
                          <TableCell>
                            <Badge variant={d.active ? "success" : "neutral"}>
                              {d.active ? t("active") : t("inactive")}
                            </Badge>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </section>
          );
        })}
      </div>
    </>
  );
}
